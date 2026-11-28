// Copyright (c) the project owner

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateRound36Tuning } from "./eval-memory-retrieval-round36-tuning.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RECORDED_PATH = path.join(ROOT, "bench", "memory-retrieval-round36-tuning-results.json");

function readRecorded() {
  return JSON.parse(fs.readFileSync(RECORDED_PATH, "utf8")).tuningOnly;
}

test("Round 36 threshold choice is reproducible from tuning cases only", () => {
  const recorded = readRecorded();
  const actual = evaluateRound36Tuning().tuningOnly;
  assert.deepEqual(actual.selectedRule, { minTopScore: 0.1, minScoreMargin: 0.005 });
  assert.deepEqual(actual.baseline, recorded.baseline);
  assert.deepEqual(actual.selectedMetrics, recorded.selectedMetrics);
  assert.equal(actual.selectedMetrics.positive.recallAt1.changeHits, 0);
  assert.equal(actual.selectedMetrics.negative.abstentions.changeHits, 2);
  assert.equal(actual.candidatesConsidered, 165);
  assert.equal(actual.eligibleWithoutPositiveRecallLoss, 6);
  assert.match(actual.selectionCriterion, /no loss of any baseline positive Recall@1 hit/);
});
