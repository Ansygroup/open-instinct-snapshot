// Copyright (c) the project owner

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateMemoryRetrievalRound32Heldout } from "./eval-memory-retrieval-round32-heldout.mjs";

const recorded = JSON.parse(readFileSync(new URL("../bench/memory-retrieval-round32-heldout-results.json", import.meta.url), "utf8"));

test("the frozen Round 32 held-out evaluator reproduces its separate positive and negative report", () => {
  const measured = evaluateMemoryRetrievalRound32Heldout();
  assert.equal(measured.result.heldOut, true);
  assert.equal(measured.result.syntheticOnly, true);
  assert.deepEqual(measured.result, recorded.result);
});

test("the held-out report keeps positive recall and negative abstention metrics separate", () => {
  const { before, after, queryMix } = recorded.result;
  assert.equal(queryMix.positiveParaphrases, 12);
  assert.equal(queryMix.explicitNegatives, 8);
  for (const arm of [before, after]) {
    assert.equal(arm.positive.recallAt1.total, queryMix.positiveParaphrases);
    assert.equal(arm.negative.falsePositives.total, queryMix.explicitNegatives);
    assert.equal(arm.negative.abstentions.total, queryMix.explicitNegatives);
    assert.equal(arm.results.length, recorded.result.queries);
    assert.equal(arm.results.filter(row => row.expectedKey === null).length, queryMix.explicitNegatives);
  }
  assert.ok(Array.isArray(recorded.result.evaluationLimits) && recorded.result.evaluationLimits.length >= 3);
});

test("the Round 32 held-out cases do not reuse earlier fact keys or query strings", () => {
  const current = JSON.parse(readFileSync(new URL("../bench/memory-retrieval-round32-heldout.json", import.meta.url), "utf8"));
  const earlier = [
    "../bench/memory-retrieval-fixtures.json",
    "../bench/memory-retrieval-round30-fixtures.json",
    "../bench/memory-retrieval-round31-heldout.json",
  ].map(file => JSON.parse(readFileSync(new URL(file, import.meta.url), "utf8")));
  const oldKeys = new Set(earlier.flatMap(fixture => fixture.facts.map(fact => fact.key)));
  const oldQueries = new Set(earlier.flatMap(fixture => fixture.queries.map(query => query.text)));
  assert.ok(current.facts.every(fact => !oldKeys.has(fact.key)));
  assert.ok(current.queries.every(query => !oldQueries.has(query.text)));
});
