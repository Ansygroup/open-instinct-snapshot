// Copyright (c) the project owner

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateMemoryRetrievalRound34Heldout } from "./eval-memory-retrieval-round34-heldout.mjs";

const recorded = JSON.parse(readFileSync(new URL("../bench/memory-retrieval-round34-heldout-baseline.json", import.meta.url), "utf8"));
const fixture = JSON.parse(readFileSync(new URL("../bench/memory-retrieval-round34-heldout.json", import.meta.url), "utf8"));

test("Round 34 is frozen, independent, and has the required positive and negative case counts", () => {
  assert.equal(fixture.heldOut, true);
  assert.match(fixture.freezeNote, /committed before any Round 34 scorer output/);
  const positives = fixture.queries.filter(query => query.expectedKey !== null);
  const negatives = fixture.queries.filter(query => query.expectedKey === null);
  assert.ok(positives.length >= 20);
  assert.ok(negatives.length >= 10);
  assert.ok(positives.every(query => query.kind === "paraphrase" && fixture.facts.some(fact => fact.key === query.expectedKey)));
  assert.ok(negatives.every(query => query.kind === "negative"));
  assert.equal(new Set(fixture.facts.map(fact => fact.key)).size, fixture.facts.length);
  assert.equal(new Set(fixture.queries.map(query => query.text)).size, fixture.queries.length);
});

test("the current-scorer baseline reproduces without changing the frozen report", () => {
  const measured = evaluateMemoryRetrievalRound34Heldout();
  assert.equal(measured.result.heldOut, true);
  assert.equal(measured.result.syntheticOnly, true);
  assert.equal(measured.result.retrievalChangeApplied, false);
  assert.equal(measured.measuredAgainst.fixtureFreezeCommit, "7fdbd21e8df6aa788041f417f12ca94f26b31f9e");
  assert.equal(recorded.measuredAgainst.fixtureFreezeCommit, measured.measuredAgainst.fixtureFreezeCommit);
  assert.match(recorded.measuredAgainst.sourceCommit, /^[0-9a-f]{40}$/);
  assert.deepEqual(measured.result, recorded.result);
});

test("the untouched baseline reports positive retrieval and negative abstention separately", () => {
  const { positiveParaphrases, explicitNegatives } = recorded.result.queryMix;
  const { positive, negative, results } = recorded.result.baseline;
  assert.equal(positive.recallAt1.total, positiveParaphrases);
  assert.equal(negative.falsePositives.total, explicitNegatives);
  assert.equal(negative.abstentions.total, explicitNegatives);
  assert.equal(results.length, recorded.result.queries);
  assert.equal(results.filter(row => row.expectedKey === null).length, explicitNegatives);
  assert.ok(Array.isArray(recorded.result.evaluationLimits) && recorded.result.evaluationLimits.length >= 4);
});
