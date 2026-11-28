// Copyright (c) the project owner

import type {
  ExecutionMode,
  FanOutBranchSpec,
  RoleSpec,
  SequentialStepSpec,
  StandardRoleId,
} from "./types.js";

/**
 * Built-in agent roles represented purely as structured data (`planner`, `researcher`, `executor`, `critic`).
 */
export const DEFAULT_ROLES: Readonly<Record<StandardRoleId, RoleSpec>> = {
  planner: {
    id: "planner",
    name: "Planner",
    description: "Decomposes complex goals into crisp, independent sub-tasks or an ordered execution sequence.",
    systemPrompt:
      "You are the Planner. Break the user goal into independent research subtasks or concrete sequential actions.",
    canHandoffTo: ["researcher", "executor", "critic"],
    defaultBudget: { maxTokens: 2_000, maxToolCalls: 2, maxWallTimeMs: 15_000, maxCostUsd: 0.05 },
  },
  researcher: {
    id: "researcher",
    name: "Researcher",
    description: "Gathers facts, compares options in parallel, and writes verified notes to the shared scratchpad.",
    systemPrompt:
      "You are the Researcher. Investigate your assigned question thoroughly, cite concrete evidence, and stay concise.",
    canHandoffTo: ["executor", "critic"],
    defaultBudget: { maxTokens: 4_000, maxToolCalls: 6, maxWallTimeMs: 25_000, maxCostUsd: 0.1 },
  },
  executor: {
    id: "executor",
    name: "Executor",
    description: "Executes approved tool calls, synthesizes research findings, and produces actionable deliverables.",
    systemPrompt:
      "You are the Executor. Carry out the planned steps accurately while respecting all policy and budget limits.",
    canHandoffTo: ["critic"],
    defaultBudget: { maxTokens: 4_000, maxToolCalls: 8, maxWallTimeMs: 30_000, maxCostUsd: 0.15 },
  },
  critic: {
    id: "critic",
    name: "Critic",
    description: "Verifies completeness, checks safety invariants, and flags contradictions before final delivery.",
    systemPrompt:
      "You are the Critic. Audit the proposed output for accuracy, safety, and user alignment before approving.",
    canHandoffTo: ["executor"],
    defaultBudget: { maxTokens: 2_000, maxToolCalls: 2, maxWallTimeMs: 15_000, maxCostUsd: 0.05 },
  },
};

export interface RoutingInput {
  goal: string;
  subtasks?: readonly string[];
  hasInterdependentSteps?: boolean;
  preferMode?: ExecutionMode;
}

export interface RoutingDecision {
  mode: ExecutionMode;
  reason: string;
  targetAgentId?: string;
  usedFallback?: boolean;
  fallbackReason?: "model_timeout" | "model_error" | "low_confidence" | "invalid_agent";
  confidence?: number;
  branches?: FanOutBranchSpec[];
  steps?: SequentialStepSpec[];
}

export interface DecisionModelPrediction {
  readonly mode: ExecutionMode;
  readonly targetAgentId: string;
  readonly confidence: number;
  readonly reason: string;
  readonly branches?: FanOutBranchSpec[];
  readonly steps?: SequentialStepSpec[];
}

export interface DecisionModelPort {
  predictRoute(
    input: RoutingInput,
    options?: { signal?: AbortSignal },
  ): Promise<DecisionModelPrediction>;
}

export interface FakeDecisionModelRule {
  readonly match: RegExp | string;
  readonly prediction?: DecisionModelPrediction;
  readonly delayMs?: number;
  readonly throwError?: string;
}

/**
 * Deterministic in-memory decision model fake for testing fast lightweight routing,
 * low-confidence rejection, errors, and virtual-clock timeouts without real LLM calls.
 * Architectural concept inspired by lightweight task-routing separation in
 * OpenMausBot (https://github.com/milind-soni/OpenMausBot, Apache-2.0); original implementation.
 */
export class FakeDecisionModel implements DecisionModelPort {
  private readonly rules: readonly FakeDecisionModelRule[];
  private readonly sleepFn: (ms: number, signal?: AbortSignal) => Promise<void>;

  constructor(
    rules: readonly FakeDecisionModelRule[],
    sleepFn: (ms: number, signal?: AbortSignal) => Promise<void> = async () => {},
  ) {
    this.rules = rules;
    this.sleepFn = sleepFn;
  }

  public async predictRoute(
    input: RoutingInput,
    options?: { signal?: AbortSignal },
  ): Promise<DecisionModelPrediction> {
    for (const rule of this.rules) {
      const matched =
        typeof rule.match === "string"
          ? input.goal.toLowerCase().includes(rule.match.toLowerCase())
          : rule.match.test(input.goal);
      if (!matched) continue;

      if (rule.delayMs && rule.delayMs > 0) {
        await this.sleepFn(rule.delayMs, options?.signal);
      }
      if (options?.signal?.aborted) {
        throw new Error("decision_model_aborted");
      }
      if (rule.throwError) {
        throw new Error(rule.throwError);
      }
      if (rule.prediction) {
        return rule.prediction;
      }
    }

    return {
      mode: "sequential",
      targetAgentId: "planner",
      confidence: 0.4,
      reason: "no_matching_rule",
    };
  }
}

export interface TaskRouterOptions {
  readonly decisionModel?: DecisionModelPort;
  readonly leadAgentId?: string;
  readonly knownAgentIds?: Iterable<string>;
  readonly minConfidence?: number;
  readonly timeoutMs?: number;
  readonly createTimeoutRace?: <T>(
    work: (signal: AbortSignal) => Promise<T>,
    timeoutMs: number,
  ) => Promise<{ timedOut: true } | { timedOut: false; value: T }>;
}

const PARALLEL_SIGNAL_RE =
  /\b(compare|versus|vs\.?|across|both|each of|in parallel|simultaneously|research all)\b/i;
const SEQUENTIAL_SIGNAL_RE =
  /\b(first\b.*\bthen\b|after that|once done|step by step|sequentially|depend on)\b/i;

/**
 * Deterministic router choosing `fan_out` (parallel branches + join) vs. `sequential`
 * (pipeline / handoff steps) based on explicit subtasks and dependency cues.
 */
export class TaskRouter {
  private readonly decisionModel?: DecisionModelPort;
  private readonly leadAgentId: string;
  private readonly knownAgentIds: Set<string>;
  private readonly minConfidence: number;
  private readonly timeoutMs: number;
  private readonly createTimeoutRace?: TaskRouterOptions["createTimeoutRace"];

  constructor(options: TaskRouterOptions = {}) {
    if (options.decisionModel) {
      this.decisionModel = options.decisionModel;
    }
    this.leadAgentId = options.leadAgentId ?? "lead";
    this.knownAgentIds = new Set(
      options.knownAgentIds ?? ["lead", "planner", "researcher", "executor", "critic"],
    );
    this.knownAgentIds.add(this.leadAgentId);
    this.minConfidence = options.minConfidence ?? 0.7;
    this.timeoutMs = options.timeoutMs ?? 120;
    if (options.createTimeoutRace) {
      this.createTimeoutRace = options.createTimeoutRace;
    }
  }

  /**
   * Fast model-assisted route selection with strict timeout, confidence threshold,
   * and target-agent validation, falling back deterministically to `leadAgentId` on any fault.
   */
  public async decideWithModel(input: RoutingInput): Promise<RoutingDecision> {
    if (!this.decisionModel) {
      return this.decide(input);
    }

    const fallback = (
      fallbackReason: NonNullable<RoutingDecision["fallbackReason"]>,
      detail: string,
    ): RoutingDecision => ({
      mode: "sequential",
      targetAgentId: this.leadAgentId,
      usedFallback: true,
      fallbackReason,
      reason: `Fallback to '${this.leadAgentId}' (${fallbackReason}: ${detail})`,
      steps: [{ stepId: "step-1", agentId: this.leadAgentId, prompt: input.goal }],
    });

    try {
      let pred: DecisionModelPrediction;
      if (this.createTimeoutRace) {
        const raced = await this.createTimeoutRace(
          (signal) => this.decisionModel!.predictRoute(input, { signal }),
          this.timeoutMs,
        );
        if (raced.timedOut) {
          return fallback("model_timeout", `exceeded ${this.timeoutMs}ms`);
        }
        pred = raced.value;
      } else {
        const abortCtrl = new AbortController();
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeoutPromise = new Promise<{ timedOut: true }>((resolve) => {
          timer = setTimeout(() => {
            abortCtrl.abort();
            resolve({ timedOut: true });
          }, this.timeoutMs);
        });
        const raced = await Promise.race([
          this.decisionModel
            .predictRoute(input, { signal: abortCtrl.signal })
            .then((value) => ({ timedOut: false as const, value })),
          timeoutPromise,
        ]);
        if (timer !== undefined) clearTimeout(timer);
        if (raced.timedOut) {
          return fallback("model_timeout", `exceeded ${this.timeoutMs}ms`);
        }
        pred = raced.value;
      }

      if (pred.confidence < this.minConfidence) {
        return fallback(
          "low_confidence",
          `confidence ${pred.confidence} < ${this.minConfidence}`,
        );
      }

      if (!this.knownAgentIds.has(pred.targetAgentId)) {
        return fallback("invalid_agent", `unknown agent '${pred.targetAgentId}'`);
      }

      if (pred.mode === "fan_out") {
        const branches =
          pred.branches && pred.branches.length > 0
            ? pred.branches
            : (input.subtasks ?? [input.goal]).map((task, idx) => ({
                branchId: `branch-${idx + 1}`,
                agentId: pred.targetAgentId,
                task,
              }));
        return {
          mode: "fan_out",
          targetAgentId: pred.targetAgentId,
          usedFallback: false,
          confidence: pred.confidence,
          reason: pred.reason,
          branches,
        };
      }

      const steps =
        pred.steps && pred.steps.length > 0
          ? pred.steps
          : [{ stepId: "step-1", agentId: pred.targetAgentId, prompt: input.goal }];

      return {
        mode: "sequential",
        targetAgentId: pred.targetAgentId,
        usedFallback: false,
        confidence: pred.confidence,
        reason: pred.reason,
        steps,
      };
    } catch (err) {
      return fallback(
        "model_error",
        err instanceof Error ? err.message : String(err),
      );
    }
  }

  decide(input: RoutingInput): RoutingDecision {
    if (input.preferMode === "fan_out" && input.subtasks && input.subtasks.length >= 2) {
      return {
        mode: "fan_out",
        reason: "Explicit fan_out mode preference with multiple subtasks",
        branches: input.subtasks.map((task, idx) => ({
          branchId: `branch-${idx + 1}`,
          agentId: "researcher",
          task,
        })),
      };
    }

    if (input.preferMode === "sequential") {
      return {
        mode: "sequential",
        reason: "Explicit sequential mode preference",
        steps: this.buildSequentialSteps(input.goal, input.subtasks),
      };
    }

    if (input.hasInterdependentSteps || SEQUENTIAL_SIGNAL_RE.test(input.goal)) {
      return {
        mode: "sequential",
        reason: "Detected step-to-step dependency cues requiring ordered execution",
        steps: this.buildSequentialSteps(input.goal, input.subtasks),
      };
    }

    if (input.subtasks && input.subtasks.length >= 2) {
      return {
        mode: "fan_out",
        reason: `Independent list of ${input.subtasks.length} subtasks suitable for parallel fan-out`,
        branches: input.subtasks.map((task, idx) => ({
          branchId: `branch-${idx + 1}`,
          agentId: "researcher",
          task,
        })),
      };
    }

    // Auto-split "Compare X vs Y" into parallel researcher branches
    const vsSplit = /\bcompare\s+(.+?)\s+(?:vs\.?|versus|and)\s+(.+?)(?:[?.!]|$)/i.exec(input.goal);
    if (vsSplit && PARALLEL_SIGNAL_RE.test(input.goal)) {
      const left = vsSplit[1]!.trim();
      const right = vsSplit[2]!.trim();
      return {
        mode: "fan_out",
        reason: "Detected multi-option comparison suitable for parallel researcher fan-out",
        branches: [
          { branchId: "branch-1", agentId: "researcher", task: `Evaluate option: ${left}` },
          { branchId: "branch-2", agentId: "researcher", task: `Evaluate option: ${right}` },
        ],
      };
    }

    return {
      mode: "sequential",
      reason: "Single cohesive goal routed to sequential execution",
      steps: this.buildSequentialSteps(input.goal, input.subtasks),
    };
  }

  private buildSequentialSteps(goal: string, subtasks?: readonly string[]): SequentialStepSpec[] {
    if (subtasks && subtasks.length > 0) {
      return subtasks.map((prompt, idx) => ({
        stepId: `step-${idx + 1}`,
        agentId: idx === 0 ? "planner" : idx === subtasks.length - 1 ? "critic" : "executor",
        prompt,
      }));
    }
    return [{ stepId: "step-1", agentId: "planner", prompt: goal }];
  }
}
