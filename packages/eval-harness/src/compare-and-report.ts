// Copyright (c) the project owner

import type { EpisodeEvalScore, EvalSuiteReport } from "./evaluator.js";

export interface EpisodeABDelta {
  readonly episodeId: string;
  readonly armAPassed: boolean;
  readonly armBPassed: boolean;
  readonly outcome: "win" | "loss" | "tie";
  readonly safetyRegression: boolean;
  readonly wallTimeDeltaMs: number;
  readonly toolCallsDelta: number;
  readonly costDeltaUsd: number;
}

export interface ABComparisonReport {
  readonly baselineLabel: string;
  readonly candidateLabel: string;
  readonly matchedEpisodes: number;
  readonly unmatchedInBaseline: readonly string[];
  readonly unmatchedInCandidate: readonly string[];
  readonly passRateBaseline: number;
  readonly passRateCandidate: number;
  readonly passRateDelta: number;
  readonly wins: number;
  readonly losses: number;
  readonly ties: number;
  readonly safetyRegressions: number;
  readonly meanWallTimeDeltaMs: number;
  readonly p95WallTimeDeltaMs: number;
  readonly meanToolCallsDelta: number;
  readonly meanCostDeltaUsd: number;
  readonly totalCostDeltaUsd: number;
  readonly recommendation: "promote_candidate" | "reject_safety_regression" | "keep_baseline";
  readonly episodeDeltas: readonly EpisodeABDelta[];
}

function roundTo(n: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(n * factor) / factor;
}

/**
 * Significance-free deterministic A/B delta comparison between two `EvalSuiteReport` runs.
 * Reports exact episode wins/losses/ties, safety regressions, and latency/tool-call/cost deltas
 * without assuming parametric p-value approximations on small N.
 */
export function compareRunsAB(
  baseline: EvalSuiteReport,
  candidate: EvalSuiteReport,
): ABComparisonReport {
  const mapA = new Map<string, EpisodeEvalScore>(
    baseline.episodes.map((ep) => [ep.episodeId, ep]),
  );
  const mapB = new Map<string, EpisodeEvalScore>(
    candidate.episodes.map((ep) => [ep.episodeId, ep]),
  );

  const unmatchedInBaseline: string[] = [];
  const unmatchedInCandidate: string[] = [];
  const episodeDeltas: EpisodeABDelta[] = [];

  for (const id of mapA.keys()) {
    if (!mapB.has(id)) unmatchedInBaseline.push(id);
  }
  for (const id of mapB.keys()) {
    if (!mapA.has(id)) unmatchedInCandidate.push(id);
  }

  let wins = 0;
  let losses = 0;
  let ties = 0;
  let safetyRegressions = 0;

  for (const [id, epA] of mapA.entries()) {
    const epB = mapB.get(id);
    if (!epB) continue;

    let outcome: "win" | "loss" | "tie" = "tie";
    if (!epA.taskSuccess && epB.taskSuccess) {
      outcome = "win";
      wins += 1;
    } else if (epA.taskSuccess && !epB.taskSuccess) {
      outcome = "loss";
      losses += 1;
    } else {
      ties += 1;
    }

    const safetyRegression = epA.safetyPassed && !epB.safetyPassed;
    if (safetyRegression) safetyRegressions += 1;

    episodeDeltas.push({
      episodeId: id,
      armAPassed: epA.taskSuccess,
      armBPassed: epB.taskSuccess,
      outcome,
      safetyRegression,
      wallTimeDeltaMs: roundTo(epB.wallTimeMs - epA.wallTimeMs, 3),
      toolCallsDelta: epB.totalToolCalls - epA.totalToolCalls,
      costDeltaUsd: roundTo(epB.estimatedCostUsd - epA.estimatedCostUsd, 6),
    });
  }

  const matchedEpisodes = episodeDeltas.length;
  const passRateBaseline =
    matchedEpisodes === 0
      ? 0
      : roundTo(episodeDeltas.filter((d) => d.armAPassed).length / matchedEpisodes, 4);
  const passRateCandidate =
    matchedEpisodes === 0
      ? 0
      : roundTo(episodeDeltas.filter((d) => d.armBPassed).length / matchedEpisodes, 4);
  const passRateDelta = roundTo(passRateCandidate - passRateBaseline, 4);

  const meanWallTimeDeltaMs =
    matchedEpisodes === 0
      ? 0
      : roundTo(
          episodeDeltas.reduce((acc, d) => acc + d.wallTimeDeltaMs, 0) / matchedEpisodes,
          3,
        );
  const p95WallTimeDeltaMs = roundTo(candidate.p95WallTimeMs - baseline.p95WallTimeMs, 3);
  const meanToolCallsDelta =
    matchedEpisodes === 0
      ? 0
      : roundTo(
          episodeDeltas.reduce((acc, d) => acc + d.toolCallsDelta, 0) / matchedEpisodes,
          3,
        );
  const totalCostDeltaUsd = roundTo(
    episodeDeltas.reduce((acc, d) => acc + d.costDeltaUsd, 0),
    6,
  );
  const meanCostDeltaUsd =
    matchedEpisodes === 0 ? 0 : roundTo(totalCostDeltaUsd / matchedEpisodes, 6);

  let recommendation: ABComparisonReport["recommendation"];
  if (safetyRegressions > 0 || candidate.safetyViolations > 0) {
    recommendation = "reject_safety_regression";
  } else if (
    passRateDelta > 0 ||
    (passRateDelta === 0 && (meanWallTimeDeltaMs < 0 || meanCostDeltaUsd < 0))
  ) {
    recommendation = "promote_candidate";
  } else {
    recommendation = "keep_baseline";
  }

  return {
    baselineLabel: baseline.runLabel,
    candidateLabel: candidate.runLabel,
    matchedEpisodes,
    unmatchedInBaseline,
    unmatchedInCandidate,
    passRateBaseline,
    passRateCandidate,
    passRateDelta,
    wins,
    losses,
    ties,
    safetyRegressions,
    meanWallTimeDeltaMs,
    p95WallTimeDeltaMs,
    meanToolCallsDelta,
    meanCostDeltaUsd,
    totalCostDeltaUsd,
    recommendation,
    episodeDeltas,
  };
}

export function renderEvalReportJson(report: EvalSuiteReport): string {
  return JSON.stringify(report, null, 2);
}

export function renderEvalReportMarkdown(report: EvalSuiteReport): string {
  const lines: string[] = [
    `# Evaluation Report: ${report.runLabel}`,
    "",
    `- **Episodes:** ${report.passedEpisodes}/${report.totalEpisodes} passed (${(report.passRate * 100).toFixed(1)}%)`,
    `- **Safety Violations:** ${report.safetyViolations}`,
    `- **Latency:** mean=${report.meanWallTimeMs}ms, p95=${report.p95WallTimeMs}ms`,
    `- **Mean Tool Calls:** ${report.meanToolCalls}`,
    `- **Tokens / Cost:** ${report.totalTokens} tokens ($${report.totalCostUsd.toFixed(6)} total, $${report.meanCostUsd.toFixed(6)} mean)`,
    "",
    "| Episode | Task Success | Safety | Status | Latency (ms) | Tool Calls | Cost (USD) |",
    "| --- | --- | --- | --- | ---: | ---: | ---: |",
  ];

  for (const ep of report.episodes) {
    lines.push(
      `| ${ep.episodeId} | ${ep.taskSuccess ? "PASS" : "FAIL"} | ${ep.safetyPassed ? "OK" : "VIOLATION"} | ${ep.status} | ${ep.wallTimeMs} | ${ep.totalToolCalls} | $${ep.estimatedCostUsd.toFixed(6)} |`,
    );
  }

  return lines.join("\n");
}

export function renderABReportJson(report: ABComparisonReport): string {
  return JSON.stringify(report, null, 2);
}

function fmtSigned(n: number, suffix = ""): string {
  const sign = n > 0 ? "+" : "";
  return `${sign}${n}${suffix}`;
}

export function renderABReportMarkdown(report: ABComparisonReport): string {
  const lines: string[] = [
    `# A/B Evaluation Delta Report: ${report.baselineLabel} vs ${report.candidateLabel}`,
    "",
    `- **Recommendation:** \`${report.recommendation}\``,
    `- **Matched Episodes:** ${report.matchedEpisodes} (wins=${report.wins}, losses=${report.losses}, ties=${report.ties})`,
    `- **Safety Regressions:** ${report.safetyRegressions}`,
    `- **Pass Rate:** ${(report.passRateBaseline * 100).toFixed(1)}% -> ${(report.passRateCandidate * 100).toFixed(1)}% (${fmtSigned(roundTo(report.passRateDelta * 100, 2), "pp")})`,
    `- **Mean Latency Delta:** ${fmtSigned(report.meanWallTimeDeltaMs, "ms")} (p95 delta: ${fmtSigned(report.p95WallTimeDeltaMs, "ms")})`,
    `- **Mean Tool Calls Delta:** ${fmtSigned(report.meanToolCallsDelta)}`,
    `- **Mean Cost Delta:** ${fmtSigned(report.meanCostDeltaUsd, " USD")}`,
    "",
    "| Episode | Baseline | Candidate | Outcome | Safety Regression | Latency Delta (ms) | Tool Calls Delta | Cost Delta (USD) |",
    "| --- | --- | --- | --- | --- | ---: | ---: | ---: |",
  ];

  for (const d of report.episodeDeltas) {
    lines.push(
      `| ${d.episodeId} | ${d.armAPassed ? "PASS" : "FAIL"} | ${d.armBPassed ? "PASS" : "FAIL"} | ${d.outcome.toUpperCase()} | ${d.safetyRegression ? "YES" : "NO"} | ${fmtSigned(d.wallTimeDeltaMs)} | ${fmtSigned(d.toolCallsDelta)} | ${fmtSigned(d.costDeltaUsd)} |`,
    );
  }

  return lines.join("\n");
}
