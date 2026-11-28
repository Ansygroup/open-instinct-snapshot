// Copyright (c) the project owner

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RESULT_PATH = path.join(ROOT, "bench", "memory-retrieval-round37-lexical-validation-results.json");

test("Round 37 validation record uses the locked tuning threshold and shows no ship-eligible gain", () => {
  const result = JSON.parse(fs.readFileSync(RESULT_PATH, "utf8"));
  const validation = result.validation;
  assert.equal(result.measuredAgainst.validationEvaluations, 1);
  assert.equal(result.measuredAgainst.testedRule.minKeyTermCoverage, 0);
  assert.equal(result.measuredAgainst.validationUse.includes("no grid search"), true);
  assert.equal(validation.queryCount, 46);
  assert.deepEqual(validation.aggregate.positive.recallAt1.baseline, {
    hits: 27, total: 30, rate: 0.9,
  });
  assert.deepEqual(validation.aggregate.positive.recallAt1.candidate, {
    hits: 27, total: 30, rate: 0.9,
  });
  assert.equal(validation.aggregate.positive.recallAt1.changeHits, 0);
  assert.deepEqual(validation.aggregate.negative.abstentions.baseline, {
    hits: 1, total: 16, rate: 0.0625,
  });
  assert.deepEqual(validation.aggregate.negative.abstentions.candidate, {
    hits: 1, total: 16, rate: 0.0625,
  });
  assert.equal(validation.aggregate.negative.abstentions.changeHits, 0);
  assert.match(validation.disposition, /no abstention improvement/);
});
