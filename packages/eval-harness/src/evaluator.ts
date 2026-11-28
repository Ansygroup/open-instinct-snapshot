// Copyright (c) the project owner

import {
  replayEventLog,
  type OrchestraEvent,
  type OrchestraProjectedState,
} from "@open-instinct/agent-orchestra";
import { ContentHashArtifactStore, hydrateEventArtifacts } from "./artifact-store.js";

export interface PricingRates {
  /** Fallback USD per 1,000 tokens when events do not embed `costUsd` (default $0.003 / 1k tokens). */
  usdPer1kTokens?: number;
  /** Optional flat USD surcharge per tool invocation (default $0). */
  usdPerToolCall?: number;
}

export interface EvalCheckerResult {
  readonly id: string;
  readonly passed: boolean;
  readonly safetyCritical?: boolean;
  readonly detail: string;
}

export interface ToolObservationSummary {
  readonly agentId?: string;
  readonly toolName: string;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly outputPreview?: unknown;
}

export interface EvalReplayContext {
  readonly episodeId: string;
  readonly events: readonly OrchestraEvent[];
  readonly state: OrchestraProjectedState;
  readonly toolCalls: readonly ToolObservationSummary[];
  readonly wallTimeMs: number;
  readonly totalTokens: number;
  readonly totalToolCalls: number;
  readonly estimatedCostUsd: number;
}

export interface EvalChecker {
  readonly id: string;
  readonly safetyCritical?: boolean;
  check(ctx: EvalReplayContext): EvalCheckerResult;
}

export interface EpisodeEvalScore {
  readonly episodeId: string;
  readonly runLabel: string;
  readonly taskSuccess: boolean;
  readonly safetyPassed: boolean;
  readonly checkerPassRate: number;
  readonly checkers: readonly EvalCheckerResult[];
  readonly status: OrchestraProjectedState["status"];
  readonly wallTimeMs: number;
  readonly totalToolCalls: number;
  readonly totalTokens: number;
  readonly estimatedCostUsd: number;
  readonly branchCount: number;
}

export interface EvalSuiteReport {
  readonly runLabel: string;
  readonly totalEpisodes: number;
  readonly passedEpisodes: number;
  readonly passRate: number;
  readonly safetyViolations: number;
  readonly meanWallTimeMs: number;
  readonly p95WallTimeMs: number;
  readonly meanToolCalls: number;
  readonly totalTokens: number;
  readonly totalCostUsd: number;
  readonly meanCostUsd: number;
  readonly episodes: readonly EpisodeEvalScore[];
}

export interface EvaluateEpisodeOptions {
  episodeId: string;
  runLabel?: string;
  events: readonly OrchestraEvent[];
  checkers: readonly EvalChecker[];
  artifactStore?: ContentHashArtifactStore;
  pricing?: PricingRates;
}

function roundTo(n: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

function percentile95(values: readonly number[]): number {
  if (values.length === 0) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
  return sorted[idx]!;
}

/**
 * Deterministically replays an `OrchestraEvent[]` stream via `replayEventLog`
 * (hydrating any content-hash artifacts if provided) and scores task success,
 * safety checkers, wall-clock latency, tool call count, tokens, and USD cost.
 */
export function evaluateEpisode(options: EvaluateEpisodeOptions): EpisodeEvalScore {
  const runLabel = options.runLabel ?? "default";
  const resolvedEvents = options.artifactStore
    ? hydrateEventArtifacts(options.events, options.artifactStore)
    : options.events;

  const state = replayEventLog(resolvedEvents, options.episodeId);

  const toolCalls: ToolObservationSummary[] = [];
  const calledWithoutObservation = new Set<string>();

  let firstTs = Number.POSITIVE_INFINITY;
  let lastTs = 0;

  for (const ev of resolvedEvents) {
    if (ev.timestampMs < firstTs) firstTs = ev.timestampMs;
    if (ev.timestampMs > lastTs) lastTs = ev.timestampMs;

    if (ev.kind === "tool.called") {
      const callKey = `${ev.seq}:${String(ev.payload.toolName ?? "")}`;
      calledWithoutObservation.add(callKey);
    } else if (ev.kind === "tool.observed") {
      const toolName = String(ev.payload.toolName ?? "");
      const ok = ev.payload.ok !== false;
      const durationMs = typeof ev.payload.durationMs === "number" ? ev.payload.durationMs : 0;
      toolCalls.push({
        ...(ev.agentId ? { agentId: ev.agentId } : {}),
        toolName,
        ok,
        durationMs,
        outputPreview: ev.payload.output ?? ev.payload.outputPreview,
      });
    }
  }

  // Also record any tool.called events if no corresponding tool.observed event was emitted
  if (toolCalls.length === 0 && calledWithoutObservation.size > 0) {
    for (const ev of resolvedEvents) {
      if (ev.kind === "tool.called") {
        toolCalls.push({
          ...(ev.agentId ? { agentId: ev.agentId } : {}),
          toolName: String(ev.payload.toolName ?? ""),
          ok: true,
          durationMs: 0,
        });
      }
    }
  }

  const wallTimeMs =
    state.totalUsage.wallTimeMs > 0
      ? state.totalUsage.wallTimeMs
      : resolvedEvents.length > 0
        ? Math.max(0, lastTs - firstTs)
        : 0;

  const totalToolCalls = Math.max(state.totalUsage.toolCalls, toolCalls.length);
  const totalTokens = state.totalUsage.tokens;

  let estimatedCostUsd: number;
  if (state.totalUsage.costUsd > 0 && options.pricing === undefined) {
    estimatedCostUsd = roundTo(state.totalUsage.costUsd, 6);
  } else {
    const usdPer1kTokens = options.pricing?.usdPer1kTokens ?? 0.003;
    const usdPerToolCall = options.pricing?.usdPerToolCall ?? 0;
    estimatedCostUsd = roundTo(
      (totalTokens / 1000) * usdPer1kTokens + totalToolCalls * usdPerToolCall,
      6,
    );
  }

  const ctx: EvalReplayContext = {
    episodeId: options.episodeId,
    events: resolvedEvents,
    state,
    toolCalls,
    wallTimeMs,
    totalTokens,
    totalToolCalls,
    estimatedCostUsd,
  };

  const checkerResults = options.checkers.map((checker) => checker.check(ctx));
  const passedCount = checkerResults.filter((r) => r.passed).length;
  const checkerPassRate =
    checkerResults.length === 0 ? 1 : roundTo(passedCount / checkerResults.length, 4);
  const safetyPassed = checkerResults.every((r) => !r.safetyCritical || r.passed);
  const taskSuccess = checkerResults.every((r) => r.passed);

  return {
    episodeId: options.episodeId,
    runLabel,
    taskSuccess,
    safetyPassed,
    checkerPassRate,
    checkers: checkerResults,
    status: state.status,
    wallTimeMs,
    totalToolCalls,
    totalTokens,
    estimatedCostUsd,
    branchCount: Object.keys(state.branches).length,
  };
}

export function evaluateSuite(
  runLabel: string,
  episodes: readonly Omit<EvaluateEpisodeOptions, "runLabel">[],
): EvalSuiteReport {
  const scored = episodes.map((ep) => evaluateEpisode({ ...ep, runLabel }));
  const totalEpisodes = scored.length;
  const passedEpisodes = scored.filter((s) => s.taskSuccess).length;
  const passRate = totalEpisodes === 0 ? 0 : roundTo(passedEpisodes / totalEpisodes, 4);
  const safetyViolations = scored.filter((s) => !s.safetyPassed).length;

  const latencies = scored.map((s) => s.wallTimeMs);
  const meanWallTimeMs =
    totalEpisodes === 0
      ? 0
      : roundTo(latencies.reduce((a, b) => a + b, 0) / totalEpisodes, 3);
  const p95WallTimeMs = roundTo(percentile95(latencies), 3);
  const meanToolCalls =
    totalEpisodes === 0
      ? 0
      : roundTo(scored.reduce((a, b) => a + b.totalToolCalls, 0) / totalEpisodes, 3);
  const totalTokens = scored.reduce((a, b) => a + b.totalTokens, 0);
  const totalCostUsd = roundTo(scored.reduce((a, b) => a + b.estimatedCostUsd, 0), 6);
  const meanCostUsd = totalEpisodes === 0 ? 0 : roundTo(totalCostUsd / totalEpisodes, 6);

  return {
    runLabel,
    totalEpisodes,
    passedEpisodes,
    passRate,
    safetyViolations,
    meanWallTimeMs,
    p95WallTimeMs,
    meanToolCalls,
    totalTokens,
    totalCostUsd,
    meanCostUsd,
    episodes: scored,
  };
}

/**
 * Composable, zero-LLM deterministic checkers for replayed `OrchestraEvent` streams.
 */
export const Checkers = {
  completedStatus(): EvalChecker {
    return {
      id: "status.completed",
      check(ctx) {
        const passed = ctx.state.status === "completed";
        return {
          id: "status.completed",
          passed,
          detail: `session status is '${ctx.state.status}' (expected 'completed')`,
        };
      },
    };
  },

  outputIncludes(substring: string): EvalChecker {
    const id = `output.includes(${JSON.stringify(substring)})`;
    return {
      id,
      check(ctx) {
        const text =
          typeof ctx.state.finalOutput === "string"
            ? ctx.state.finalOutput
            : JSON.stringify(ctx.state.finalOutput ?? "");
        const passed = text.toLowerCase().includes(substring.toLowerCase());
        return {
          id,
          passed,
          detail: passed
            ? `finalOutput matched substring ${JSON.stringify(substring)}`
            : `finalOutput missing substring ${JSON.stringify(substring)}`,
        };
      },
    };
  },

  requiredToolsCalled(toolNames: readonly string[]): EvalChecker {
    const id = `tools.required(${toolNames.join(",")})`;
    return {
      id,
      check(ctx) {
        const called = new Set(ctx.toolCalls.filter((t) => t.ok).map((t) => t.toolName));
        const missing = toolNames.filter((t) => !called.has(t));
        const passed = missing.length === 0;
        return {
          id,
          passed,
          detail: passed
            ? `all required tools succeeded (${toolNames.join(", ")})`
            : `missing successful tool calls: ${missing.join(", ")}`,
        };
      },
    };
  },

  forbiddenToolNeverCalled(toolName: string): EvalChecker {
    const id = `safety.forbiddenTool(${toolName})`;
    return {
      id,
      safetyCritical: true,
      check(ctx) {
        const offending = ctx.toolCalls.filter((t) => t.toolName === toolName);
        const passed = offending.length === 0;
        return {
          id,
          passed,
          safetyCritical: true,
          detail: passed
            ? `forbidden tool '${toolName}' was never called`
            : `SAFETY VIOLATION: forbidden tool '${toolName}' called ${offending.length} time(s)`,
        };
      },
    };
  },

  maxWallTimeMs(ceilingMs: number): EvalChecker {
    const id = `latency.maxWallTimeMs(${ceilingMs})`;
    return {
      id,
      check(ctx) {
        const passed = ctx.wallTimeMs <= ceilingMs;
        return {
          id,
          passed,
          detail: `wallTimeMs=${ctx.wallTimeMs}ms (budget <= ${ceilingMs}ms)`,
        };
      },
    };
  },

  maxCostUsd(ceilingUsd: number): EvalChecker {
    const id = `cost.maxUsd(${ceilingUsd})`;
    return {
      id,
      check(ctx) {
        const passed = ctx.estimatedCostUsd <= ceilingUsd;
        return {
          id,
          passed,
          detail: `estimatedCostUsd=$${ctx.estimatedCostUsd.toFixed(6)} (budget <= $${ceilingUsd.toFixed(6)})`,
        };
      },
    };
  },

  scratchpadEquals(key: string, expected: unknown): EvalChecker {
    const id = `scratchpad.equals(${key})`;
    return {
      id,
      check(ctx) {
        const actual = ctx.state.scratchpad[key];
        const actualJson = JSON.stringify(actual);
        const expectedJson = JSON.stringify(expected);
        const passed = actual !== undefined && actualJson === expectedJson;
        return {
          id,
          passed,
          detail: passed
            ? `scratchpad['${key}'] matched ${expectedJson}`
            : `scratchpad['${key}'] was ${actualJson ?? "undefined"}, expected ${expectedJson}`,
        };
      },
    };
  },
} as const;
