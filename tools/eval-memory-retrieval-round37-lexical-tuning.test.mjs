// Copyright (c) the project owner

import assert from "node:assert/strict";
import test from "node:test";
import { evaluateRound37LexicalTuning } from "./eval-memory-retrieval-round37-lexical-tuning.mjs";

test("Round 37 key-term overlap tuning uses only frozen tuning refs and finds no safe abstention gain", () => {
  const evaluation = evaluateRound37LexicalTuning();
  const result = evaluation.tuningOnly;
  assert.equal(result.candidatesConsidered, 11);
  assert.equal(result.eligibleWithoutPositiveRecallLoss, 1);
  assert.equal(result.eligibleWithNegativeAbstentionGain, 0);
  assert.deepEqual(result.selectedRule, { minKeyTermCoverage: 0 });
  assert.equal(result.baseline.positive.recallAt1.candidate.hits, 28);
  assert.equal(result.baseline.positive.recallAt1.candidate.total, 30);
  assert.equal(result.baseline.negative.abstentions.candidate.hits, 1);
  assert.equal(result.baseline.negative.abstentions.candidate.total, 16);
  assert.equal(result.selectedMetrics.positive.recallAt1.changeHits, 0);
  assert.equal(result.selectedMetrics.negative.abstentions.changeHits, 0);
  assert.match(evaluation.measuredAgainst.validationUse, /No validation query was scored/);
  assert.match(result.disposition, /no positive-recall-preserving threshold improved negative abstention/);
});
