// Copyright (c) the project owner

import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { evaluateRound36Validation } from "./eval-memory-retrieval-round36-validation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const RECORDED_PATH = path.join(ROOT, "bench", "memory-retrieval-round36-validation-results.json");

function recordedResult() {
  return JSON.parse(fs.readFileSync(RECORDED_PATH, "utf8")).validation;
}

test("Round 36 validation reproduces the frozen tuning-only rule comparison without refitting", () => {
  const recorded = recordedResult();
  const actual = evaluateRound36Validation().validation;
  assert.deepEqual(actual.aggregate, recorded.aggregate);
  assert.deepEqual(actual.perRound.map(row => row.metrics), recorded.perRound.map(row => row.metrics));
  assert.equal(actual.disposition, "Rejected; no validation abstention gain and positive Recall@1 fell. No production rule or config change was shipped.");
  assert.equal(actual.aggregate.positive.recallAt1.change.hits, -1);
  assert.equal(actual.aggregate.negative.abstentions.change.hits, 0);
});
