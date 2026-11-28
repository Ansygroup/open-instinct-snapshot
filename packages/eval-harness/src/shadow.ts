// Copyright (c) the project owner
import { OrchestraEventLog, type ModelPort, type ModelTurnRequest, type ModelTurnResponse } from "@open-instinct/agent-orchestra";
import { ContentHashArtifactStore } from "./artifact-store.js";
import { compareRunsAB } from "./compare-and-report.js";
import { Checkers, evaluateSuite } from "./evaluator.js";

type Arm = { output: ModelTurnResponse; elapsed: number } | { elapsed: number };
export type ShadowReport = ReturnType<typeof compareRunsAB> & {
  readonly sameOutput: boolean | null;
  readonly primaryOutput?: ReturnType<ContentHashArtifactStore["putText"]>;
  readonly shadowOutput?: ReturnType<ContentHashArtifactStore["putText"]>;
  readonly measuredLatencyDeltaMs: number;
  readonly measuredCostDeltaUsd: number | null;
};

/** Runs a text-only observation alongside the primary. The shadow has no tool dispatcher or caller-visible output. */
export function shadowModel(primary: ModelPort, shadow: ModelPort, options: {
  artifacts: ContentHashArtifactStore;
  record: (report: ShadowReport) => void | Promise<void>;
  onRecordError?: (error: unknown) => void;
  nowMs?: () => number;
  timeoutMs?: number;
}): ModelPort {
  const now = options.nowMs ?? (() => performance.now());
  const timeout = options.timeoutMs ?? 15_000;
  if (!Number.isSafeInteger(timeout) || timeout < 1 || timeout > 120_000) throw new Error("Invalid shadow timeout");
  return { generate(req: ModelTurnRequest) {
    const started = now();
    const baseline = Promise.resolve().then(() => primary.generate(req));
    let snapshot: Omit<ModelTurnRequest, "signal">;
    try {
      const { signal: _signal, ...fields } = req;
      snapshot = structuredClone(fields);
    } catch { return baseline; }
    const cancel = new AbortController();
    const signal = AbortSignal.any([req.signal, cancel.signal]);
    let timer: ReturnType<typeof setTimeout> | undefined;
    let release = () => {};
    const shadowArm = new Promise<Arm>(resolve => {
      const aborted = () => resolve({ elapsed: now() - started });
      release = () => signal.removeEventListener("abort", aborted);
      if (signal.aborted) { aborted(); return; }
      signal.addEventListener("abort", aborted, { once: true });
      timer = setTimeout(() => cancel.abort(), timeout);
      timer.unref?.();
      void Promise.resolve().then(() => { signal.throwIfAborted(); return shadow.generate({ ...snapshot, signal }); }).then(
        output => resolve({ output, elapsed: now() - started }), aborted);
    }).finally(() => { if (timer) clearTimeout(timer); release(); });
    const primaryArm = baseline.then<Arm, Arm>(output => ({ output, elapsed: now() - started }), () => ({ elapsed: now() - started }));
    void Promise.all([primaryArm, shadowArm]).then(async ([a, b]) => {
      const arm = (name: string, entry: Arm) => {
        const log = new OrchestraEventLog(`${req.runId}:${name}`);
        log.append({ timestampMs: 0, kind: "run.started", payload: { initialAgentId: req.agentId } });
        if ("output" in entry) {
          log.append({ timestampMs: entry.elapsed, kind: "model.responded", payload: { tokensUsed: entry.output.tokensUsed, costUsd: entry.output.costUsd } });
          log.append({ timestampMs: entry.elapsed, kind: "run.completed", payload: { wallTimeMs: entry.elapsed, finalOutput: entry.output.text } });
        } else log.append({ timestampMs: entry.elapsed, kind: "run.failed", payload: { reason: "Observation unavailable" } });
        return evaluateSuite(name, [{ episodeId: req.runId, events: log.events(), checkers: [Checkers.completedStatus()] }]);
      };
      const aOutput = "output" in a ? a.output : undefined;
      const bOutput = "output" in b ? b.output : undefined;
      await options.record({ ...compareRunsAB(arm("primary", a), arm("shadow", b)),
        sameOutput: aOutput && bOutput ? aOutput.text === bOutput.text : null,
        ...(aOutput ? { primaryOutput: options.artifacts.putText(aOutput.text, 0) } : {}),
        ...(bOutput ? { shadowOutput: options.artifacts.putText(bOutput.text, 0) } : {}),
        measuredLatencyDeltaMs: b.elapsed - a.elapsed,
        measuredCostDeltaUsd: aOutput && bOutput ? bOutput.costUsd - aOutput.costUsd : null,
      });
    }).catch(error => { try { options.onRecordError?.(error); } catch { /* metrics cannot fail primary */ } });
    return baseline;
  } };
}
