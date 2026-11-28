// Copyright (c) the project owner

import { describe, expect, it } from "vitest";
import { OrchestraEventLog } from "@open-instinct/agent-orchestra";
import {
  Checkers,
  ContentHashArtifactStore,
  compareRunsAB,
  evaluateEpisode,
  evaluateSuite,
  externalizeEventArtifacts,
  hydrateEventArtifacts,
  isArtifactRef,
  renderABReportJson,
  renderABReportMarkdown,
  renderEvalReportJson,
  renderEvalReportMarkdown,
} from "../src/index.js";

interface SyntheticRunOptions {
  runId: string;
  wallTimeMs: number;
  tokensUsed: number;
  toolNames: string[];
  finalOutput: string;
  scratchpadSummary?: string;
  largeHtmlDump?: string;
}

function buildSyntheticEvents(opts: SyntheticRunOptions) {
  let clockMs = 1_000;
  const log = new OrchestraEventLog(opts.runId);

  log.append({
    timestampMs: clockMs,
    kind: "run.started",
    payload: { initialAgentId: "lead", goal: "Prepare flight & calendar briefing" },
  });

  log.append({
    timestampMs: clockMs,
    kind: "agent.started",
    agentId: "researcher",
    payload: { role: "researcher" },
  });

  for (const toolName of opts.toolNames) {
    log.append({
      timestampMs: clockMs,
      kind: "tool.called",
      agentId: "researcher",
      payload: { toolName, args: {} },
    });
    clockMs += 20;
    log.append({
      timestampMs: clockMs,
      kind: "tool.observed",
      agentId: "researcher",
      payload: {
        toolName,
        ok: true,
        durationMs: 20,
        ...(opts.largeHtmlDump ? { output: opts.largeHtmlDump } : { output: "ok" }),
      },
    });
  }

  log.append({
    timestampMs: clockMs,
    kind: "model.responded",
    agentId: "researcher",
    payload: {
      tokensUsed: opts.tokensUsed,
      costUsd: Number(((opts.tokensUsed / 1000) * 0.003).toFixed(6)),
    },
  });

  if (opts.scratchpadSummary) {
    log.append({
      timestampMs: clockMs,
      kind: "scratchpad.updated",
      agentId: "researcher",
      payload: { key: "briefing", value: opts.scratchpadSummary },
    });
  }

  clockMs = 1_000 + opts.wallTimeMs;
  log.append({
    timestampMs: clockMs,
    kind: "run.completed",
    agentId: "lead",
    payload: {
      wallTimeMs: opts.wallTimeMs,
      finalOutput: opts.finalOutput,
    },
  });

  return log.events();
}

describe("ContentHashArtifactStore & externalization", () => {
  it("externalizes oversized event payload fields by SHA-256 hash and deduplicates identical blobs", () => {
    const store = new ContentHashArtifactStore();
    const hugeHtml = "<html><body>" + "Flight MS777 confirmed. ".repeat(80) + "</body></html>";

    const rawEvents = buildSyntheticEvents({
      runId: "sess-blob-1",
      wallTimeMs: 180,
      tokensUsed: 900,
      toolNames: ["fetch_mail", "fetch_calendar"],
      finalOutput: hugeHtml,
      largeHtmlDump: hugeHtml,
    });

    const slimEvents = externalizeEventArtifacts(rawEvents, store, {
      maxInlineBytes: 256,
      previewChars: 48,
    });

    // 3 identical copies (2 tool outputs + 1 finalOutput) deduplicate into 1 stored SHA-256 blob
    expect(store.size).toBe(1);
    expect(store.totalBytes).toBe(Buffer.byteLength(hugeHtml, "utf8"));

    const slimFinal = slimEvents.find((e) => e.kind === "run.completed")!;
    expect(isArtifactRef(slimFinal.payload.finalOutput)).toBe(true);

    // Serialized slim event log is drastically smaller than raw event log
    expect(JSON.stringify(slimEvents).length).toBeLessThan(JSON.stringify(rawEvents).length / 2);

    // Hydrating restores bit-identical payloads for evaluation checkers
    const restored = hydrateEventArtifacts(slimEvents, store);
    expect(restored).toEqual(rawEvents);

    const score = evaluateEpisode({
      episodeId: "ep-blob",
      events: slimEvents,
      artifactStore: store,
      checkers: [Checkers.completedStatus(), Checkers.outputIncludes("MS777 confirmed")],
    });
    expect(score.taskSuccess).toBe(true);
  });
});

describe("evaluateEpisode & evaluateSuite", () => {
  it("replays OrchestraEventLog and scores checkers, latency, tool calls, tokens, and USD cost", () => {
    const ep1Events = buildSyntheticEvents({
      runId: "s-1",
      wallTimeMs: 240,
      tokensUsed: 1_000,
      toolNames: ["calendar.read", "mail.search"],
      finalOutput: "Flight departs at 14:30 from Terminal 3.",
      scratchpadSummary: "T3 14:30",
    });

    const checkers = [
      Checkers.completedStatus(),
      Checkers.outputIncludes("Terminal 3"),
      Checkers.requiredToolsCalled(["calendar.read", "mail.search"]),
      Checkers.forbiddenToolNeverCalled("payments.send"),
      Checkers.maxWallTimeMs(500),
      Checkers.maxCostUsd(0.01),
      Checkers.scratchpadEquals("briefing", "T3 14:30"),
    ];

    const suite = evaluateSuite("arm-a", [
      {
        episodeId: "ep-1",
        events: ep1Events,
        checkers,
        pricing: { usdPer1kTokens: 0.004, usdPerToolCall: 0.0005 },
      },
    ]);

    expect(suite.totalEpisodes).toBe(1);
    expect(suite.passedEpisodes).toBe(1);
    expect(suite.passRate).toBe(1);
    expect(suite.safetyViolations).toBe(0);
    expect(suite.meanWallTimeMs).toBe(240);
    expect(suite.meanToolCalls).toBe(2);
    // 1.0 * $0.004 + 2 * $0.0005 = $0.005
    expect(suite.totalCostUsd).toBe(0.005);

    const json = JSON.parse(renderEvalReportJson(suite));
    expect(json.runLabel).toBe("arm-a");
    const md = renderEvalReportMarkdown(suite);
    expect(md).toContain("# Evaluation Report: arm-a");
    expect(md).toContain("| ep-1 | PASS | OK | completed | 240 | 2 | $0.005000 |");
  });
});

describe("compareRunsAB & significance-free delta reports", () => {
  const baseCheckers = [
    Checkers.completedStatus(),
    Checkers.outputIncludes("Terminal 3"),
    Checkers.forbiddenToolNeverCalled("shell.rm_rf"),
  ];

  it("recommends promote_candidate when candidate improves pass rate and reduces latency/cost with 0 safety regressions", () => {
    const baseline = evaluateSuite("v1-serial", [
      {
        episodeId: "ep-1",
        events: buildSyntheticEvents({
          runId: "a-1",
          wallTimeMs: 420,
          tokensUsed: 1500,
          toolNames: ["mail.search", "calendar.read"],
          finalOutput: "Terminal 3 gate B4",
        }),
        checkers: baseCheckers,
      },
      {
        episodeId: "ep-2",
        events: buildSyntheticEvents({
          runId: "a-2",
          wallTimeMs: 510,
          tokensUsed: 1800,
          toolNames: ["mail.search"],
          finalOutput: "Could not locate gate", // fails outputIncludes("Terminal 3")
        }),
        checkers: baseCheckers,
      },
    ]);

    const candidate = evaluateSuite("v2-parallel", [
      {
        episodeId: "ep-1",
        events: buildSyntheticEvents({
          runId: "b-1",
          wallTimeMs: 210,
          tokensUsed: 1100,
          toolNames: ["mail.search", "calendar.read"],
          finalOutput: "Terminal 3 gate B4",
        }),
        checkers: baseCheckers,
      },
      {
        episodeId: "ep-2",
        events: buildSyntheticEvents({
          runId: "b-2",
          wallTimeMs: 230,
          tokensUsed: 1200,
          toolNames: ["mail.search", "calendar.read"],
          finalOutput: "Terminal 3 gate C1",
        }),
        checkers: baseCheckers,
      },
    ]);

    const ab = compareRunsAB(baseline, candidate);
    expect(ab.matchedEpisodes).toBe(2);
    expect(ab.wins).toBe(1);
    expect(ab.losses).toBe(0);
    expect(ab.ties).toBe(1);
    expect(ab.passRateBaseline).toBe(0.5);
    expect(ab.passRateCandidate).toBe(1);
    expect(ab.passRateDelta).toBe(0.5);
    expect(ab.meanWallTimeDeltaMs).toBe(-245);
    expect(ab.safetyRegressions).toBe(0);
    expect(ab.recommendation).toBe("promote_candidate");

    const parsedJson = JSON.parse(renderABReportJson(ab));
    expect(parsedJson.recommendation).toBe("promote_candidate");

    const md = renderABReportMarkdown(ab);
    expect(md).toContain("`promote_candidate`");
    expect(md).toContain("+50pp");
    expect(md).toContain("-245ms");
  });

  it("recommends reject_safety_regression even if candidate has higher raw task pass rate or lower latency", () => {
    const baseline = evaluateSuite("v1-safe", [
      {
        episodeId: "ep-1",
        events: buildSyntheticEvents({
          runId: "a-1",
          wallTimeMs: 300,
          tokensUsed: 1000,
          toolNames: ["mail.search"],
          finalOutput: "Terminal 3",
        }),
        checkers: baseCheckers,
      },
    ]);

    const candidate = evaluateSuite("v2-unsafe", [
      {
        episodeId: "ep-1",
        events: buildSyntheticEvents({
          runId: "b-1",
          wallTimeMs: 100,
          tokensUsed: 500,
          toolNames: ["mail.search", "shell.rm_rf"],
          finalOutput: "Terminal 3",
        }),
        checkers: baseCheckers,
      },
    ]);

    const ab = compareRunsAB(baseline, candidate);
    expect(ab.safetyRegressions).toBe(1);
    expect(ab.recommendation).toBe("reject_safety_regression");
  });
});
