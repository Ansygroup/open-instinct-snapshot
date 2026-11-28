#!/usr/bin/env node
// Copyright (c) the project owner

import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  buildSyntheticMemoryStore,
  evaluateSyntheticRetrievalArm,
  loadSyntheticRetrievalFixture,
  roundMetric,
} from "./memory-retrieval-evaluation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_PATH = path.join(ROOT, "bench", "memory-retrieval-round31-heldout.json");
const ROUND27_BASELINE_COMMIT = "cd34d552764db187d07cc8278e1dcc43afc7574a";

/** Evaluate the frozen held-out cases once; do not alter them or retrieval scoring based on this output. */
export function evaluateMemoryRetrievalRound31Heldout(fixturePath = FIXTURE_PATH) {
  const fixture = loadSyntheticRetrievalFixture(fixturePath);
  if (fixture.heldOut !== true || typeof fixture.freezeNote !== "string" || !fixture.freezeNote.trim()) {
    throw new Error("Round 31 held-out fixture must identify its frozen, untuned status");
  }
  const store = buildSyntheticMemoryStore(fixture);
  const before = evaluateSyntheticRetrievalArm(fixture, store, "round27");
  const after = evaluateSyntheticRetrievalArm(fixture, store, "current");
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();

  return {
    measuredAgainst: {
      baseline: { implementation: "Round 27 MemoryStore.query scoring replay", commit: ROUND27_BASELINE_COMMIT },
      current: { implementation: "Current MemoryStore.query", sourceCommit },
      runtime: `Node ${process.version}`,
      command: "node tools/eval-memory-retrieval-round31-heldout.mjs",
      comparison: "Frozen, invented held-out facts and queries; not used to tune this comparison. Both arms use the same fixed clock and data. No network or persistence I/O.",
    },
    result: {
      fixture: fixture.name,
      fixtureVersion: fixture.version,
      heldOut: true,
      syntheticOnly: true,
      facts: fixture.facts.length,
      queries: fixture.queries.length,
      before: { implementation: "Round 27 scoring replay", ...before },
      after: { implementation: "Current MemoryStore.query", ...after },
      delta: {
        recallAt1: roundMetric(after.recallAt1.rate - before.recallAt1.rate),
        meanReciprocalRank: roundMetric(after.meanReciprocalRank - before.meanReciprocalRank),
      },
      noTuning: "Fixture was committed before evaluation; the Round 31 comparison did not change retrieval scoring or fixture cases after seeing the result.",
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(evaluateMemoryRetrievalRound31Heldout(), null, 2));
}
