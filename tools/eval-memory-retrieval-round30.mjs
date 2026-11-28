// Copyright (c) the project owner

import fs from "node:fs";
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
const FIXTURE_PATH = path.join(ROOT, "bench", "memory-retrieval-round30-fixtures.json");
const ROUND28_FIXTURE_PATH = path.join(ROOT, "bench", "memory-retrieval-fixtures.json");
const ROUND28_BASELINE_PATH = path.join(ROOT, "bench", "memory-retrieval-round28-baseline.json");
const ROUND27_BASELINE_COMMIT = "cd34d552764db187d07cc8278e1dcc43afc7574a";

/** Compare the frozen Round 27 scorer replay with current `MemoryStore.query` on the Round 30 fixture. */
export function evaluateMemoryRetrievalRound30(fixturePath = FIXTURE_PATH) {
  const fixture = loadSyntheticRetrievalFixture(fixturePath);
  const store = buildSyntheticMemoryStore(fixture);
  const before = evaluateSyntheticRetrievalArm(fixture, store, "round27");
  const after = evaluateSyntheticRetrievalArm(fixture, store, "current");

  // Guard the replay against the checked-in original before-result before extending the fixture.
  const originalFixture = loadSyntheticRetrievalFixture(ROUND28_FIXTURE_PATH);
  const originalBefore = evaluateSyntheticRetrievalArm(originalFixture, buildSyntheticMemoryStore(originalFixture), "round27");
  const recordedBaseline = JSON.parse(fs.readFileSync(ROUND28_BASELINE_PATH, "utf8")).result;
  if (originalBefore.recallAt1.hits !== recordedBaseline.recallAt1.hits ||
      originalBefore.recallAt1.total !== recordedBaseline.recallAt1.total ||
      originalBefore.meanReciprocalRank !== recordedBaseline.meanReciprocalRank) {
    throw new Error("Round 27 scorer replay no longer matches the checked-in Round 28 baseline; inspect before reporting metrics.");
  }

  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  return {
    measuredAgainst: {
      baseline: { implementation: "Round 27 MemoryStore.query scoring replay", commit: ROUND27_BASELINE_COMMIT },
      current: { implementation: "Current MemoryStore.query", sourceCommit },
      runtime: `Node ${process.version}`,
      command: "node tools/eval-memory-retrieval-round30.mjs",
      comparison: "Both arms use the same fixed-clock, synthetic facts and expected keys. No network or persistence I/O.",
    },
    result: {
      fixture: fixture.name,
      fixtureVersion: fixture.version,
      facts: fixture.facts.length,
      queries: fixture.queries.length,
      syntheticOnly: true,
      before: { implementation: "Round 27 scoring replay", ...before },
      after: { implementation: "Current MemoryStore.query", ...after },
      delta: {
        recallAt1: roundMetric(after.recallAt1.rate - before.recallAt1.rate),
        meanReciprocalRank: roundMetric(after.meanReciprocalRank - before.meanReciprocalRank),
      },
      originalBaselineReplaySanity: "matched bench/memory-retrieval-round28-baseline.json (14 facts / 8 queries)",
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(evaluateMemoryRetrievalRound30(), null, 2));
}
