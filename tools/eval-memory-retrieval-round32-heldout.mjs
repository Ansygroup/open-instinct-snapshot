#!/usr/bin/env node
// Copyright (c) the project owner

import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  buildSyntheticMemoryStore,
  evaluateSyntheticRetrievalArmWithNegatives,
  loadSyntheticRetrievalFixture,
  roundMetric,
} from "./memory-retrieval-evaluation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_PATH = path.join(ROOT, "bench", "memory-retrieval-round32-heldout.json");
const ROUND27_BASELINE_COMMIT = "cd34d552764db187d07cc8278e1dcc43afc7574a";

/** Compare the frozen mixed-case set using the historical Round 27 scorer and current query API. */
export function evaluateMemoryRetrievalRound32Heldout(fixturePath = FIXTURE_PATH) {
  const fixture = loadSyntheticRetrievalFixture(fixturePath);
  if (fixture.heldOut !== true || typeof fixture.freezeNote !== "string" || !fixture.freezeNote.trim()) {
    throw new Error("Round 32 held-out fixture must identify its frozen, untuned status");
  }
  if (fixture.queries.some(query => query.kind === "paraphrase" && query.expectedKey === null) ||
      fixture.queries.some(query => query.kind === "negative" && query.expectedKey !== null)) {
    throw new Error("Round 32 fixture labels must keep paraphrases positive and negative cases unanswerable");
  }
  const store = buildSyntheticMemoryStore(fixture);
  const before = evaluateSyntheticRetrievalArmWithNegatives(fixture, store, "round27");
  const after = evaluateSyntheticRetrievalArmWithNegatives(fixture, store, "current");
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const freezeCommit = execFileSync("git", ["log", "-1", "--format=%H", "--", "bench/memory-retrieval-round32-heldout.json"], { cwd: ROOT, encoding: "utf8" }).trim();
  const paraphraseCount = fixture.queries.filter(query => query.kind === "paraphrase").length;
  const negativeCount = fixture.queries.filter(query => query.kind === "negative").length;

  return {
    measuredAgainst: {
      baseline: { implementation: "Round 27 MemoryStore.query scoring replay", commit: ROUND27_BASELINE_COMMIT },
      current: { implementation: "Current MemoryStore.query", sourceCommit },
      fixtureFreezeCommit: freezeCommit,
      runtime: `Node ${process.version}`,
      command: "node tools/eval-memory-retrieval-round32-heldout.mjs",
      comparison: "Both arms use the same fixed-clock synthetic facts and frozen labels. The fixture was committed before evaluation; neither the cases nor retrieval scoring were changed in response to these results. No network or persistence I/O.",
    },
    result: {
      fixture: fixture.name,
      fixtureVersion: fixture.version,
      heldOut: true,
      syntheticOnly: true,
      facts: fixture.facts.length,
      queries: fixture.queries.length,
      queryMix: { positiveParaphrases: paraphraseCount, explicitNegatives: negativeCount },
      before: { implementation: "Round 27 scoring replay", ...before },
      after: { implementation: "Current MemoryStore.query", ...after },
      delta: {
        positiveRecallAt1: roundMetric(after.positive.recallAt1.rate - before.positive.recallAt1.rate),
        positiveMeanReciprocalRank: roundMetric(after.positive.meanReciprocalRank - before.positive.meanReciprocalRank),
        negativeFalsePositiveRate: roundMetric(after.negative.falsePositives.rate - before.negative.falsePositives.rate),
        negativeAbstentionRate: roundMetric(after.negative.abstentions.rate - before.negative.abstentions.rate),
      },
      evaluationLimits: [
        "Twenty manually labeled queries over 24 invented facts are a small diagnostic set, not a representative sample of owner memory or production traffic.",
        "Paraphrase labels and no-answer judgments are authored examples; there was no independent annotator or inter-rater agreement check.",
        "Both arms are lexical scorers over one synthetic store. This does not measure semantic models, end-to-end agent answers, memory extraction, or live service behavior.",
        "Negative false-positive rate counts any returned fact as a retrieval hit; it does not judge whether a human could safely interpret that fact as irrelevant.",
      ],
      noTuning: "The Round 32 cases were committed before running this comparison. No score threshold or retrieval rule was tuned against this set.",
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(evaluateMemoryRetrievalRound32Heldout(), null, 2));
}
