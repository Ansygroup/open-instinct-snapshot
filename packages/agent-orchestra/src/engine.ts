// Copyright (c) the project owner

import { type OutcomeLedger, type SelfAuditVerificationInput } from "@open-instinct/outcome-ledger";
import { SystemClock, type Clock } from "./clock-and-fakes.js";
import { OrchestraEventLog, TypedScratchpad, type ScratchpadSchema } from "./event-stream.js";
import { DEFAULT_ROLES, TaskRouter } from "./roles-and-router.js";
import type {
  BranchBudget,
  BranchOutcome,
  BudgetBreachDimension,
  FanOutBranchSpec,
  InputGuardrail,
  ModelPort,
  OrchestraCheckpoint,
  OrchestraProjectedState,
  OutputGuardrail,
  RoleSpec,
  SequentialStepSpec,
  ToolHandler,
  TraceSpanRecord,
  UsageAccounting,
} from "./types.js";

export interface OrchestraEngineConfig<S extends Record<string, unknown> = Record<string, unknown>> {
  model: ModelPort;
  /** Omit only for compute-only runs which do not represent ledger tasks. A managed run ID is the task ID. */
  completion?: {
    ledger: OutcomeLedger;
    collect: (candidate: { taskId: string; output: string }) => Pick<SelfAuditVerificationInput, "claims" | "evidence" | "requiredDeliverables"> | Promise<Pick<SelfAuditVerificationInput, "claims" | "evidence" | "requiredDeliverables">>;
  };
  clock?: Clock;
  roles?: readonly RoleSpec[];
  tools?: Record<string, ToolHandler>;
  inputGuardrails?: readonly InputGuardrail[];
  outputGuardrails?: readonly OutputGuardrail[];
  scratchpadSchema?: ScratchpadSchema<S>;
  maxHandoffs?: number;
  maxToolIterationsPerTurn?: number;
}

export interface RunSequentialOptions {
  runId?: string;
  initialAgentId?: string;
  steps: readonly SequentialStepSpec[];
  signal?: AbortSignal;
  /** Optional hook invoked after each completed step with a serializable checkpoint; return `"pause"` to stop cleanly for later `resume()`. */
  onCheckpoint?: (checkpoint: OrchestraCheckpoint) => "continue" | "pause" | Promise<"continue" | "pause">;
}

export interface RunFanOutOptions {
  runId?: string;
  branches: readonly FanOutBranchSpec[];
  synthesizerAgentId?: string;
  failFast?: boolean;
  signal?: AbortSignal;
}

export interface OrchestraRunResult {
  runId: string;
  state: OrchestraProjectedState;
  events: readonly import("./types.js").OrchestraEvent[];
  pausedCheckpoint?: OrchestraCheckpoint;
}

function createChildAbortController(parent?: AbortSignal): {
  controller: AbortController;
  cleanup: () => void;
} {
  const controller = new AbortController();
  if (!parent) return { controller, cleanup: () => {} };
  if (parent.aborted) {
    controller.abort(parent.reason);
    return { controller, cleanup: () => {} };
  }
  const onParentAbort = () => controller.abort(parent.reason);
  parent.addEventListener("abort", onParentAbort, { once: true });
  return {
    controller,
    cleanup: () => parent.removeEventListener("abort", onParentAbort),
  };
}

function checkBudgetExceeded(
  usage: UsageAccounting,
  budget?: BranchBudget,
): BudgetBreachDimension | undefined {
  if (!budget) return undefined;
  if (budget.maxTokens !== undefined && usage.tokens > budget.maxTokens) return "tokens";
  if (budget.maxToolCalls !== undefined && usage.toolCalls > budget.maxToolCalls) return "toolCalls";
  if (budget.maxWallTimeMs !== undefined && usage.wallTimeMs > budget.maxWallTimeMs) return "wallTime";
  if (budget.maxCostUsd !== undefined && usage.costUsd > budget.maxCostUsd) return "costCeiling";
  return undefined;
}

export class OrchestraEngine<S extends Record<string, unknown> = Record<string, unknown>> {
  readonly #completion: OrchestraEngineConfig<S>["completion"];
  private readonly model: ModelPort;
  private readonly clock: Clock;
  private readonly roles = new Map<string, RoleSpec>();
  private readonly tools: Record<string, ToolHandler>;
  private readonly inputGuardrails: readonly InputGuardrail[];
  private readonly outputGuardrails: readonly OutputGuardrail[];
  private readonly scratchpadSchema?: ScratchpadSchema<S>;
  private readonly maxHandoffs: number;
  private readonly maxToolIterationsPerTurn: number;
  public readonly router = new TaskRouter();
  private spanCounter = 0;

  constructor(cfg: OrchestraEngineConfig<S>) {
    this.model = cfg.model;
    this.#completion = cfg.completion && { ...cfg.completion };
    this.clock = cfg.clock ?? new SystemClock();
    for (const r of Object.values(DEFAULT_ROLES)) this.roles.set(r.id, r);
    if (cfg.roles) {
      for (const r of cfg.roles) this.roles.set(r.id, r);
    }
    this.tools = cfg.tools ?? {};
    this.inputGuardrails = cfg.inputGuardrails ?? [];
    this.outputGuardrails = cfg.outputGuardrails ?? [];
    this.scratchpadSchema = cfg.scratchpadSchema;
    this.maxHandoffs = cfg.maxHandoffs ?? 6;
    this.maxToolIterationsPerTurn = cfg.maxToolIterationsPerTurn ?? 6;
  }

  #assertOpenTask(runId: string): void {
    if (!this.#completion) return;
    const task = this.#completion.ledger.getTask(runId);
    if (!task || (task.state !== "open" && task.state !== "in_progress")) {
      throw new Error("Managed run must reference an open ledger task");
    }
  }

  async #finalizeRun(log: OrchestraEventLog, output: string, runStartMs: number, spanId: string, signal: AbortSignal) {
    let failure: string | undefined;
    if (this.#completion) {
      const { ledger, collect } = this.#completion;
      try {
        const task = ledger.getTask(log.runId)!;
        const proof = await collect({ taskId: log.runId, output });
        signal.throwIfAborted();
        const result = ledger.verifyCompletion({ ...proof, taskId: log.runId, originalRequest: task.requestText, proposedResult: output });
        if (result.closedState !== "done") failure = "Task verification did not pass";
      } catch {
        failure = "Task verification could not complete";
      }
    }
    if (signal.aborted) failure = "Run aborted";
    const timestampMs = this.clock.nowMs();
    log.append(failure
      ? { timestampMs, kind: signal.aborted ? "run.cancelled" : "run.failed", payload: { reason: failure } }
      : { timestampMs, kind: "run.completed", payload: { finalOutput: output, wallTimeMs: timestampMs - runStartMs } });
    log.append({ timestampMs, kind: "span.ended", spanId, payload: { status: failure ? "error" : "ok" } });
    return { runId: log.runId, state: log.project(), events: log.events() };
  }

  private nextSpanId(prefix: string): string {
    this.spanCounter += 1;
    return `${prefix}-span-${this.spanCounter}`;
  }

  private getRole(agentId: string): RoleSpec {
    return (
      this.roles.get(agentId) ?? {
        id: agentId,
        name: agentId,
        description: "Custom agent",
        systemPrompt: `You are agent ${agentId}.`,
      }
    );
  }

  private createScratchpad(log: OrchestraEventLog, initial?: Record<string, unknown>): TypedScratchpad<S> | undefined {
    if (!this.scratchpadSchema) return undefined;
    const pad = new TypedScratchpad<S>(this.scratchpadSchema);
    if (initial) pad.hydrate(initial);
    pad.bindLogger((key, value) => {
      log.append({
        timestampMs: this.clock.nowMs(),
        kind: "scratchpad.updated",
        payload: { key, value },
      });
    });
    return pad;
  }

  /**
   * Execute a single agent turn (supporting parallel input guardrails, tool loop, handoffs,
   * parallel output guardrails, and per-branch budget enforcement).
   */
  private async executeAgentTurn(params: {
    log: OrchestraEventLog;
    parentSpanId: string;
    agentId: string;
    input: string;
    branchId?: string;
    budget?: BranchBudget;
    scratchpad?: TypedScratchpad<S>;
    rawScratchpad: Record<string, unknown>;
    signal: AbortSignal;
  }): Promise<{
    status: "ok" | "cancelled" | "guardrail_tripped" | "budget_exhausted" | "failed";
    output?: string;
    errorReason?: string;
    breachedDimension?: BudgetBreachDimension;
    usage: UsageAccounting;
    finalAgentId: string;
  }> {
    const { log, parentSpanId, branchId } = params;
    let currentAgentId = params.agentId;
    let currentInput = params.input;
    let handoffCount = 0;

    const usage: UsageAccounting = { tokens: 0, toolCalls: 0, wallTimeMs: 0, costUsd: 0 };
    const turnStartMs = this.clock.nowMs();

    // Set up wall-time budget timer if configured
    const { controller: turnAbort, cleanup: cleanupParent } = createChildAbortController(params.signal);
    let wallTimeoutBreached = false;

    const armWallTimer = () => {
      if (params.budget?.maxWallTimeMs !== undefined) {
        const remainingMs = Math.max(0, params.budget.maxWallTimeMs - (this.clock.nowMs() - turnStartMs));
        void this.clock
          .sleep(remainingMs, turnAbort.signal, { unref: true })
          .then(() => {
            if (!turnAbort.signal.aborted) {
              wallTimeoutBreached = true;
              turnAbort.abort(new Error("Branch wall-time budget exceeded"));
            }
          })
          .catch(() => {});
      }
    };
    armWallTimer();

    const agentSpanId = this.nextSpanId("agent");
    log.append({
      timestampMs: this.clock.nowMs(),
      kind: "span.started",
      agentId: currentAgentId,
      branchId,
      spanId: agentSpanId,
      payload: { parentSpanId, name: `agent:${currentAgentId}`, spanKind: "agent" },
    });
    log.append({
      timestampMs: this.clock.nowMs(),
      kind: "agent.started",
      agentId: currentAgentId,
      branchId,
      spanId: agentSpanId,
      payload: { input: currentInput },
    });

    const closeAgentSpan = (status: TraceSpanRecord["status"]) => {
      cleanupParent();
      if (!turnAbort.signal.aborted) turnAbort.abort();
      log.append({
        timestampMs: this.clock.nowMs(),
        kind: "span.ended",
        agentId: currentAgentId,
        branchId,
        spanId: agentSpanId,
        payload: { status },
      });
    };

    try {
      while (true) {
        if (turnAbort.signal.aborted) {
          usage.wallTimeMs = this.clock.nowMs() - turnStartMs;
          if (wallTimeoutBreached) {
            log.append({
              timestampMs: this.clock.nowMs(),
              kind: "budget.exhausted",
              agentId: currentAgentId,
              branchId,
              payload: { dimension: "wallTime", reason: "Exceeded maxWallTimeMs", usage },
            });
            closeAgentSpan("error");
            return {
              status: "budget_exhausted",
              errorReason: "Exceeded maxWallTimeMs",
              breachedDimension: "wallTime",
              usage,
              finalAgentId: currentAgentId,
            };
          }
          closeAgentSpan("cancelled");
          return { status: "cancelled", errorReason: "Cancelled", usage, finalAgentId: currentAgentId };
        }

        const role = this.getRole(currentAgentId);
        const observations: Array<{ callId: string; toolName: string; output: unknown }> = [];
        let toolIteration = 0;
        let handedOff = false;

        while (toolIteration <= this.maxToolIterationsPerTurn) {
          toolIteration += 1;
          const scratchSnapshot = params.scratchpad
            ? params.scratchpad.snapshot()
            : structuredClone(params.rawScratchpad);

          const { controller: stepController, cleanup: cleanupStep } = createChildAbortController(turnAbort.signal);

          // Run input guardrails IN PARALLEL with the model call (only on first iteration of turn)
          const modelSpanId = this.nextSpanId("model");
          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "span.started",
            agentId: currentAgentId,
            branchId,
            spanId: modelSpanId,
            payload: { parentSpanId: agentSpanId, name: `model:${currentAgentId}`, spanKind: "model" },
          });
          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "model.requested",
            agentId: currentAgentId,
            branchId,
            spanId: modelSpanId,
            payload: { input: currentInput, observationCount: observations.length },
          });

          let trippedInputGuardrail: { id: string; reason: string } | undefined;

          const inputGuardrailPromise =
            toolIteration === 1 && this.inputGuardrails.length > 0
              ? Promise.all(
                  this.inputGuardrails.map(async (g) => {
                    const gSpan = this.nextSpanId("guardrail");
                    log.append({
                      timestampMs: this.clock.nowMs(),
                      kind: "span.started",
                      agentId: currentAgentId,
                      branchId,
                      spanId: gSpan,
                      payload: { parentSpanId: agentSpanId, name: `input_guardrail:${g.id}`, spanKind: "guardrail" },
                    });
                    const verdict = await g.check({
                      runId: log.runId,
                      agentId: currentAgentId,
                      branchId,
                      text: currentInput,
                      signal: stepController.signal,
                    });
                    log.append({
                      timestampMs: this.clock.nowMs(),
                      kind: "guardrail.checked",
                      agentId: currentAgentId,
                      branchId,
                      spanId: gSpan,
                      payload: { guardrailId: g.id, stage: "input", tripped: verdict.tripwireTriggered },
                    });
                    log.append({
                      timestampMs: this.clock.nowMs(),
                      kind: "span.ended",
                      agentId: currentAgentId,
                      branchId,
                      spanId: gSpan,
                      payload: { status: verdict.tripwireTriggered ? "error" : "ok" },
                    });
                    if (verdict.tripwireTriggered && !trippedInputGuardrail) {
                      trippedInputGuardrail = { id: g.id, reason: verdict.reason ?? `Input guardrail ${g.id} tripped` };
                      // Cancel the concurrent model call immediately!
                      stepController.abort(new Error(trippedInputGuardrail.reason));
                    }
                  }),
                )
              : Promise.resolve();

          let modelResp: import("./types.js").ModelTurnResponse | undefined;
          let modelErr: unknown;

          const modelPromise = this.model
            .generate({
              runId: log.runId,
              agentId: currentAgentId,
              branchId,
              systemPrompt: role.systemPrompt,
              input: currentInput,
              scratchpadSnapshot: scratchSnapshot,
              toolObservations: observations,
              signal: stepController.signal,
            })
            .then((r) => {
              modelResp = r;
            })
            .catch((err) => {
              modelErr = err;
            });

          await Promise.all([inputGuardrailPromise, modelPromise]);
          cleanupStep();

          if (trippedInputGuardrail) {
            log.append({
              timestampMs: this.clock.nowMs(),
              kind: "span.ended",
              agentId: currentAgentId,
              branchId,
              spanId: modelSpanId,
              payload: { status: "cancelled" },
            });
            log.append({
              timestampMs: this.clock.nowMs(),
              kind: "guardrail.tripped",
              agentId: currentAgentId,
              branchId,
              payload: {
                guardrailId: trippedInputGuardrail.id,
                stage: "input",
                reason: trippedInputGuardrail.reason,
              },
            });
            usage.wallTimeMs = this.clock.nowMs() - turnStartMs;
            closeAgentSpan("error");
            return {
              status: "guardrail_tripped",
              errorReason: trippedInputGuardrail.reason,
              usage,
              finalAgentId: currentAgentId,
            };
          }

          if (modelErr || !modelResp) {
            log.append({
              timestampMs: this.clock.nowMs(),
              kind: "span.ended",
              agentId: currentAgentId,
              branchId,
              spanId: modelSpanId,
              payload: { status: turnAbort.signal.aborted ? "cancelled" : "error" },
            });
            usage.wallTimeMs = this.clock.nowMs() - turnStartMs;
            if (wallTimeoutBreached) {
              log.append({
                timestampMs: this.clock.nowMs(),
                kind: "budget.exhausted",
                agentId: currentAgentId,
                branchId,
                payload: { dimension: "wallTime", reason: "Exceeded maxWallTimeMs", usage },
              });
              closeAgentSpan("error");
              return {
                status: "budget_exhausted",
                errorReason: "Exceeded maxWallTimeMs",
                breachedDimension: "wallTime",
                usage,
                finalAgentId: currentAgentId,
              };
            }
            if (turnAbort.signal.aborted) {
              closeAgentSpan("cancelled");
              return { status: "cancelled", errorReason: "Cancelled", usage, finalAgentId: currentAgentId };
            }
            const msg = modelErr instanceof Error ? modelErr.message : String(modelErr);
            closeAgentSpan("error");
            return { status: "failed", errorReason: msg, usage, finalAgentId: currentAgentId };
          }

          // Record model response & update usage
          usage.tokens += modelResp.tokensUsed;
          usage.costUsd = Number((usage.costUsd + modelResp.costUsd).toFixed(6));
          usage.wallTimeMs = this.clock.nowMs() - turnStartMs;

          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "model.responded",
            agentId: currentAgentId,
            branchId,
            spanId: modelSpanId,
            payload: {
              text: modelResp.text,
              tokensUsed: modelResp.tokensUsed,
              costUsd: modelResp.costUsd,
              toolCallCount: modelResp.toolCalls?.length ?? 0,
              hasHandoff: Boolean(modelResp.handoff),
            },
          });
          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "span.ended",
            agentId: currentAgentId,
            branchId,
            spanId: modelSpanId,
            payload: { status: "ok" },
          });

          // Apply scratchpad writes before checking completion
          if (modelResp.scratchpadWrites) {
            for (const [k, v] of Object.entries(modelResp.scratchpadWrites)) {
              if (params.scratchpad) {
                params.scratchpad.setUntypedFromModel(k, v);
              } else {
                params.rawScratchpad[k] = structuredClone(v);
                log.append({
                  timestampMs: this.clock.nowMs(),
                  kind: "scratchpad.updated",
                  agentId: currentAgentId,
                  branchId,
                  payload: { key: k, value: v },
                });
              }
            }
          }

          // Check token / cost / wallTime budget after model call
          const postModelBreach = checkBudgetExceeded(usage, params.budget);
          if (postModelBreach) {
            const reason = `Exceeded branch budget (${postModelBreach})`;
            log.append({
              timestampMs: this.clock.nowMs(),
              kind: "budget.exhausted",
              agentId: currentAgentId,
              branchId,
              payload: { dimension: postModelBreach, reason, usage },
            });
            closeAgentSpan("error");
            return {
              status: "budget_exhausted",
              errorReason: reason,
              breachedDimension: postModelBreach,
              usage,
              finalAgentId: currentAgentId,
            };
          }

          // Execute tool calls if requested
          if (modelResp.toolCalls && modelResp.toolCalls.length > 0) {
            for (const tc of modelResp.toolCalls) {
              usage.toolCalls += 1;
              usage.wallTimeMs = this.clock.nowMs() - turnStartMs;

              const toolBreach = checkBudgetExceeded(usage, params.budget);
              if (toolBreach) {
                const reason = `Exceeded branch budget (${toolBreach})`;
                log.append({
                  timestampMs: this.clock.nowMs(),
                  kind: "budget.exhausted",
                  agentId: currentAgentId,
                  branchId,
                  payload: { dimension: toolBreach, reason, usage },
                });
                closeAgentSpan("error");
                return {
                  status: "budget_exhausted",
                  errorReason: reason,
                  breachedDimension: toolBreach,
                  usage,
                  finalAgentId: currentAgentId,
                };
              }

              const handler = this.tools[tc.toolName];
              if (!handler) {
                closeAgentSpan("error");
                return {
                  status: "failed",
                  errorReason: `Unknown tool '${tc.toolName}'`,
                  usage,
                  finalAgentId: currentAgentId,
                };
              }

              const toolSpanId = this.nextSpanId("tool");
              log.append({
                timestampMs: this.clock.nowMs(),
                kind: "span.started",
                agentId: currentAgentId,
                branchId,
                spanId: toolSpanId,
                payload: { parentSpanId: agentSpanId, name: `tool:${tc.toolName}`, spanKind: "tool" },
              });
              log.append({
                timestampMs: this.clock.nowMs(),
                kind: "tool.called",
                agentId: currentAgentId,
                branchId,
                spanId: toolSpanId,
                payload: { callId: tc.id, toolName: tc.toolName, args: tc.args },
              });

              const output = await handler(tc.args, {
                runId: log.runId,
                agentId: currentAgentId,
                branchId,
                signal: turnAbort.signal,
              });

              log.append({
                timestampMs: this.clock.nowMs(),
                kind: "tool.observed",
                agentId: currentAgentId,
                branchId,
                spanId: toolSpanId,
                payload: { callId: tc.id, toolName: tc.toolName, output },
              });
              log.append({
                timestampMs: this.clock.nowMs(),
                kind: "span.ended",
                agentId: currentAgentId,
                branchId,
                spanId: toolSpanId,
                payload: { status: "ok" },
              });

              observations.push({ callId: tc.id, toolName: tc.toolName, output });
            }
            continue;
          }

          // Check agent-to-agent handoff
          if (modelResp.handoff) {
            handoffCount += 1;
            if (handoffCount > this.maxHandoffs) {
              closeAgentSpan("error");
              return {
                status: "failed",
                errorReason: `Exceeded maxHandoffs (${this.maxHandoffs})`,
                usage,
                finalAgentId: currentAgentId,
              };
            }
            const targetAgent = modelResp.handoff.toAgentId;
            if (role.canHandoffTo && !role.canHandoffTo.includes(targetAgent)) {
              closeAgentSpan("error");
              return {
                status: "failed",
                errorReason: `Role '${currentAgentId}' is not permitted to hand off to '${targetAgent}'`,
                usage,
                finalAgentId: currentAgentId,
              };
            }

            log.append({
              timestampMs: this.clock.nowMs(),
              kind: "agent.handoff",
              agentId: currentAgentId,
              branchId,
              payload: {
                fromAgentId: currentAgentId,
                toAgentId: targetAgent,
                reason: modelResp.handoff.reason,
                contextNote: modelResp.handoff.contextNote,
              },
            });

            currentAgentId = targetAgent;
            if (modelResp.handoff.contextNote) {
              currentInput = `${currentInput}\n[Handoff note: ${modelResp.handoff.contextNote}]`;
            }
            handedOff = true;
            break;
          }

          // Run output guardrails in parallel before accepting final output
          if (this.outputGuardrails.length > 0) {
            const verdicts = await Promise.all(
              this.outputGuardrails.map(async (g) => {
                const gSpan = this.nextSpanId("guardrail");
                log.append({
                  timestampMs: this.clock.nowMs(),
                  kind: "span.started",
                  agentId: currentAgentId,
                  branchId,
                  spanId: gSpan,
                  payload: { parentSpanId: agentSpanId, name: `output_guardrail:${g.id}`, spanKind: "guardrail" },
                });
                const v = await g.check({
                  runId: log.runId,
                  agentId: currentAgentId,
                  branchId,
                  text: modelResp!.text,
                  signal: turnAbort.signal,
                });
                log.append({
                  timestampMs: this.clock.nowMs(),
                  kind: "guardrail.checked",
                  agentId: currentAgentId,
                  branchId,
                  spanId: gSpan,
                  payload: { guardrailId: g.id, stage: "output", tripped: v.tripwireTriggered },
                });
                log.append({
                  timestampMs: this.clock.nowMs(),
                  kind: "span.ended",
                  agentId: currentAgentId,
                  branchId,
                  spanId: gSpan,
                  payload: { status: v.tripwireTriggered ? "error" : "ok" },
                });
                return { guardrail: g, verdict: v };
              }),
            );

            const trippedOut = verdicts.find((x) => x.verdict.tripwireTriggered);
            if (trippedOut) {
              const reason =
                trippedOut.verdict.reason ?? `Output guardrail ${trippedOut.guardrail.id} tripped`;
              log.append({
                timestampMs: this.clock.nowMs(),
                kind: "guardrail.tripped",
                agentId: currentAgentId,
                branchId,
                payload: { guardrailId: trippedOut.guardrail.id, stage: "output", reason },
              });
              usage.wallTimeMs = this.clock.nowMs() - turnStartMs;
              closeAgentSpan("error");
              return {
                status: "guardrail_tripped",
                errorReason: reason,
                usage,
                finalAgentId: currentAgentId,
              };
            }
          }

          // Completed cleanly
          usage.wallTimeMs = this.clock.nowMs() - turnStartMs;
          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "agent.completed",
            agentId: currentAgentId,
            branchId,
            spanId: agentSpanId,
            payload: { output: modelResp.text, usage },
          });
          closeAgentSpan("ok");
          return {
            status: "ok",
            output: modelResp.text,
            usage,
            finalAgentId: currentAgentId,
          };
        }

        if (!handedOff) {
          closeAgentSpan("error");
          return {
            status: "failed",
            errorReason: "Exceeded maxToolIterationsPerTurn",
            usage,
            finalAgentId: currentAgentId,
          };
        }
      }
    } catch (err) {
      usage.wallTimeMs = this.clock.nowMs() - turnStartMs;
      const msg = err instanceof Error ? err.message : String(err);
      closeAgentSpan(turnAbort.signal.aborted ? "cancelled" : "error");
      return {
        status: turnAbort.signal.aborted ? "cancelled" : "failed",
        errorReason: msg,
        usage,
        finalAgentId: currentAgentId,
      };
    }
  }

  /**
   * Run sequential steps with checkpoint snapshots and deterministic resume support.
   */
  async runSequential(opts: RunSequentialOptions): Promise<OrchestraRunResult> {
    const runId = opts.runId ?? `run-${this.clock.nowMs()}`;
    this.#assertOpenTask(runId);
    const log = new OrchestraEventLog(runId);
    const initialAgentId = opts.initialAgentId ?? opts.steps[0]?.agentId ?? "planner";
    const runStartMs = this.clock.nowMs();
    const runSpanId = this.nextSpanId("run");

    log.append({
      timestampMs: runStartMs,
      kind: "run.started",
      agentId: initialAgentId,
      payload: { initialAgentId },
    });
    log.append({
      timestampMs: runStartMs,
      kind: "router.decided",
      payload: { mode: "sequential", stepCount: opts.steps.length },
    });
    log.append({
      timestampMs: runStartMs,
      kind: "span.started",
      spanId: runSpanId,
      payload: { name: `run:${runId}`, spanKind: "run" },
    });

    return this.continueSequentialSteps({
      log,
      runSpanId,
      runStartMs,
      steps: opts.steps,
      completedStepIds: [],
      initialScratchpad: {},
      signal: opts.signal,
      onCheckpoint: opts.onCheckpoint,
    });
  }

  /**
   * Resume a paused or interrupted sequential run from an `OrchestraCheckpoint`,
   * reproducing identical final state to an uninterrupted execution.
   */
  async resumeFromCheckpoint(
    checkpoint: OrchestraCheckpoint,
    opts: { signal?: AbortSignal; onCheckpoint?: RunSequentialOptions["onCheckpoint"] } = {},
  ): Promise<OrchestraRunResult> {
    this.#assertOpenTask(checkpoint.runId);
    if (checkpoint.events.some(e => e.kind.startsWith("run.") && e.kind !== "run.started")) {
      throw new Error("Cannot resume a terminal checkpoint");
    }
    const log = new OrchestraEventLog(checkpoint.runId, checkpoint.events);
    const firstEv = checkpoint.events[0];
    const runStartMs = firstEv?.timestampMs ?? this.clock.nowMs();
    const openRunSpan = Object.values(log.project().spans).find((s) => s.kind === "run");
    const runSpanId = openRunSpan?.spanId ?? this.nextSpanId("run");

    return this.continueSequentialSteps({
      log,
      runSpanId,
      runStartMs,
      steps: checkpoint.remainingSteps,
      completedStepIds: [...checkpoint.completedStepIds],
      initialScratchpad: checkpoint.scratchpad,
      signal: opts.signal,
      onCheckpoint: opts.onCheckpoint,
    });
  }

  private async continueSequentialSteps(params: {
    log: OrchestraEventLog;
    runSpanId: string;
    runStartMs: number;
    steps: readonly SequentialStepSpec[];
    completedStepIds: string[];
    initialScratchpad: Record<string, unknown>;
    signal?: AbortSignal;
    onCheckpoint?: RunSequentialOptions["onCheckpoint"];
  }): Promise<OrchestraRunResult> {
    const { log, runSpanId, runStartMs } = params;
    const rawScratchpad = structuredClone(params.initialScratchpad);
    const scratchpad = this.createScratchpad(log, rawScratchpad);
    const { controller: runAbort, cleanup } = createChildAbortController(params.signal);

    let lastOutput = "";
    let activeAgent = params.steps[0]?.agentId ?? "planner";

    try {
      for (let i = 0; i < params.steps.length; i++) {
        const step = params.steps[i]!;
        if (runAbort.signal.aborted) {
          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "run.cancelled",
            payload: { reason: "Run aborted" },
          });
          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "span.ended",
            spanId: runSpanId,
            payload: { status: "cancelled" },
          });
          return { runId: log.runId, state: log.project(), events: log.events() };
        }

        const promptWithPrev = lastOutput
          ? `${step.prompt}\n[Previous output: ${lastOutput}]`
          : step.prompt;

        const role = this.getRole(step.agentId);
        const res = await this.executeAgentTurn({
          log,
          parentSpanId: runSpanId,
          agentId: step.agentId,
          input: promptWithPrev,
          budget: role.defaultBudget,
          scratchpad,
          rawScratchpad,
          signal: runAbort.signal,
        });

        activeAgent = res.finalAgentId;

        if (res.status !== "ok") {
          if (res.status === "cancelled") {
            log.append({
              timestampMs: this.clock.nowMs(),
              kind: "run.cancelled",
              payload: { reason: res.errorReason ?? "Cancelled" },
            });
          } else if (res.status === "failed") {
            log.append({
              timestampMs: this.clock.nowMs(),
              kind: "run.failed",
              payload: { reason: res.errorReason ?? "Step failed" },
            });
          }
          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "span.ended",
            spanId: runSpanId,
            payload: { status: res.status === "cancelled" ? "cancelled" : "error" },
          });
          return { runId: log.runId, state: log.project(), events: log.events() };
        }

        lastOutput = res.output ?? "";
        params.completedStepIds.push(step.stepId);

        const remainingSteps = params.steps.slice(i + 1);
        const snapPad = scratchpad ? scratchpad.snapshot() : structuredClone(rawScratchpad);
        log.append({
          timestampMs: this.clock.nowMs(),
          kind: "checkpoint.saved",
          agentId: activeAgent,
          payload: {
            stepId: step.stepId,
            remainingCount: remainingSteps.length,
          },
        });

        const projectedNow = log.project();
        const checkpoint: OrchestraCheckpoint = {
          runId: log.runId,
          savedAtMs: this.clock.nowMs(),
          lastSeq: log.lastSeq(),
          events: structuredClone(log.events()) as import("./types.js").OrchestraEvent[],
          completedStepIds: [...params.completedStepIds],
          scratchpad: snapPad,
          activeAgentId: activeAgent,
          remainingSteps,
          totalUsage: projectedNow.totalUsage,
        };

        if (params.onCheckpoint && remainingSteps.length > 0) {
          const decision = await params.onCheckpoint(checkpoint);
          if (decision === "pause") {
            cleanup();
            return {
              runId: log.runId,
              state: log.project(),
              events: log.events(),
              pausedCheckpoint: checkpoint,
            };
          }
        }
      }

      return await this.#finalizeRun(log, lastOutput, runStartMs, runSpanId, runAbort.signal);
    } finally {
      cleanup();
    }
  }

  /**
   * Execute parallel branches concurrently (`fan_out`), enforcing independent per-branch budgets
   * (`tokens`, `toolCalls`, `wallTime`, `costCeiling`), cancellation propagation, deterministic
   * declaration-order join (`orderedOutputs`), and optional synthesizer pass.
   */
  async runFanOut(opts: RunFanOutOptions): Promise<OrchestraRunResult> {
    const runId = opts.runId ?? `run-${this.clock.nowMs()}`;
    this.#assertOpenTask(runId);
    const log = new OrchestraEventLog(runId);
    const runStartMs = this.clock.nowMs();
    const runSpanId = this.nextSpanId("run");
    const fanoutSpanId = this.nextSpanId("fanout");

    const rawScratchpad: Record<string, unknown> = {};
    const scratchpad = this.createScratchpad(log);
    const { controller: fanoutAbort, cleanup } = createChildAbortController(opts.signal);

    log.append({
      timestampMs: runStartMs,
      kind: "run.started",
      agentId: opts.branches[0]?.agentId ?? "researcher",
      payload: { initialAgentId: opts.branches[0]?.agentId ?? "researcher" },
    });
    log.append({
      timestampMs: runStartMs,
      kind: "router.decided",
      payload: { mode: "fan_out", branchCount: opts.branches.length },
    });
    log.append({
      timestampMs: runStartMs,
      kind: "span.started",
      spanId: runSpanId,
      payload: { name: `run:${runId}`, spanKind: "run" },
    });
    log.append({
      timestampMs: runStartMs,
      kind: "span.started",
      spanId: fanoutSpanId,
      payload: { parentSpanId: runSpanId, name: "fanout", spanKind: "fanout" },
    });
    log.append({
      timestampMs: runStartMs,
      kind: "fanout.started",
      spanId: fanoutSpanId,
      payload: { branchIds: opts.branches.map((b) => b.branchId) },
    });

    try {
      const outcomes = await Promise.all(
        opts.branches.map(async (branch, index): Promise<BranchOutcome> => {
          const branchSpanId = this.nextSpanId("branch");
          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "span.started",
            agentId: branch.agentId,
            branchId: branch.branchId,
            spanId: branchSpanId,
            payload: {
              parentSpanId: fanoutSpanId,
              name: `branch:${branch.branchId}`,
              spanKind: "branch",
            },
          });

          const role = this.getRole(branch.agentId);
          const mergedBudget: BranchBudget | undefined = branch.budget ?? role.defaultBudget;

          const res = await this.executeAgentTurn({
            log,
            parentSpanId: branchSpanId,
            agentId: branch.agentId,
            input: branch.task,
            branchId: branch.branchId,
            budget: mergedBudget,
            scratchpad,
            rawScratchpad,
            signal: fanoutAbort.signal,
          });

          const outcome: BranchOutcome = {
            branchId: branch.branchId,
            index,
            agentId: res.finalAgentId,
            task: branch.task,
            status: res.status === "ok" ? "completed" : res.status,
            ...(res.output !== undefined ? { output: res.output } : {}),
            ...(res.errorReason !== undefined ? { errorReason: res.errorReason } : {}),
            ...(res.breachedDimension !== undefined ? { breachedDimension: res.breachedDimension } : {}),
            usage: res.usage,
          };

          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "branch.completed",
            agentId: res.finalAgentId,
            branchId: branch.branchId,
            spanId: branchSpanId,
            payload: { outcome },
          });
          log.append({
            timestampMs: this.clock.nowMs(),
            kind: "span.ended",
            agentId: res.finalAgentId,
            branchId: branch.branchId,
            spanId: branchSpanId,
            payload: { status: res.status === "ok" ? "ok" : res.status === "cancelled" ? "cancelled" : "error" },
          });

          if (opts.failFast && res.status !== "ok" && !fanoutAbort.signal.aborted) {
            fanoutAbort.abort(new Error(`Fail-fast triggered by ${branch.branchId}: ${res.errorReason}`));
          }

          return outcome;
        }),
      );

      // Deterministic join ordered strictly by branch declaration index (regardless of completion order!)
      const orderedOutcomes = [...outcomes].sort((a, b) => a.index - b.index);
      const orderedOutputs = orderedOutcomes
        .filter((o) => o.status === "completed" && o.output !== undefined)
        .map((o) => o.output!);

      log.append({
        timestampMs: this.clock.nowMs(),
        kind: "fanout.joined",
        spanId: fanoutSpanId,
        payload: {
          orderedBranchIds: orderedOutcomes.map((o) => o.branchId),
          orderedOutputs,
        },
      });
      log.append({
        timestampMs: this.clock.nowMs(),
        kind: "span.ended",
        spanId: fanoutSpanId,
        payload: { status: "ok" },
      });

      if (opts.signal?.aborted) {
        log.append({
          timestampMs: this.clock.nowMs(),
          kind: "run.cancelled",
          payload: { reason: "Parent signal aborted" },
        });
        log.append({
          timestampMs: this.clock.nowMs(),
          kind: "span.ended",
          spanId: runSpanId,
          payload: { status: "cancelled" },
        });
        return { runId: log.runId, state: log.project(), events: log.events() };
      }

      if (opts.failFast && orderedOutcomes.some((o) => o.status !== "completed")) {
        const failed = orderedOutcomes.find((o) => o.status !== "completed")!;
        log.append({
          timestampMs: this.clock.nowMs(),
          kind: "run.failed",
          payload: { reason: failed.errorReason ?? `Branch ${failed.branchId} did not complete` },
        });
        log.append({
          timestampMs: this.clock.nowMs(),
          kind: "span.ended",
          spanId: runSpanId,
          payload: { status: "error" },
        });
        return { runId: log.runId, state: log.project(), events: log.events() };
      }

      let finalOutput = orderedOutputs.join("\n---\n");

      if (opts.synthesizerAgentId && orderedOutputs.length > 0) {
        const synthRes = await this.executeAgentTurn({
          log,
          parentSpanId: runSpanId,
          agentId: opts.synthesizerAgentId,
          input: `Synthesize branch results:\n${orderedOutputs.map((o, idx) => `[${idx + 1}] ${o}`).join("\n")}`,
          scratchpad,
          rawScratchpad,
          signal: fanoutAbort.signal,
        });
        if (synthRes.status === "ok" && synthRes.output) {
          finalOutput = synthRes.output;
        }
      }

      return await this.#finalizeRun(log, finalOutput, runStartMs, runSpanId, fanoutAbort.signal);
    } finally {
      cleanup();
    }
  }
}
