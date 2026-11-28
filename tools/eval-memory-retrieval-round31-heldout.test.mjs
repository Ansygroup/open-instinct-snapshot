// Copyright (c) the project owner

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateMemoryRetrievalRound31Heldout } from "./eval-memory-retrieval-round31-heldout.mjs";

const recorded = JSON.parse(readFileSync(new URL("../bench/memory-retrieval-round31-heldout-results.json", import.meta.url), "utf8"));

test("the frozen held-out evaluator reproduces the checked-in before/after report", () => {
  const measured = evaluateMemoryRetrievalRound31Heldout();
  assert.equal(measured.result.heldOut, true);
  assert.equal(measured.result.syntheticOnly, true);
  assert.deepEqual(measured.result, recorded.result);
});
