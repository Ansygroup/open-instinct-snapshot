// Copyright (c) the project owner

import assert from "node:assert/strict";
import test from "node:test";
import { verifyRound36Split } from "./verify-memory-retrieval-round36-split.mjs";

test("Round 36 split freezes balanced, disjoint halves for rounds 32, 34, and 35", () => {
  const result = verifyRound36Split();
  assert.deepEqual(result.summaries.map(source => source.round), [32, 34, 35]);
  assert.deepEqual(result.summaries.map(source => [
    source.tuning.queries,
    source.tuning.positives,
    source.tuning.negatives,
  ]), [
    [10, 6, 4],
    [18, 12, 6],
    [18, 12, 6],
  ]);
  for (const source of result.summaries) {
    assert.deepEqual(source.tuning, source.validation);
  }
});
