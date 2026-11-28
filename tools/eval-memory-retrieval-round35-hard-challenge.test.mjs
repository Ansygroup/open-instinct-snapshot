// Copyright (c) the project owner

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { evaluateMemoryRetrievalRound35HardChallenge, verifyRound35FixtureIntegrity } from "./eval-memory-retrieval-round35-hard-challenge.mjs";

const fixture = JSON.parse(readFileSync(new URL("../bench/memory-retrieval-round35-hard-challenge.json", import.meta.url), "utf8"));
const recorded = JSON.parse(readFileSync(new URL("../bench/memory-retrieval-round35-hard-challenge-baseline.json", import.meta.url), "utf8"));

test("Round 35 challenge fixture is committed, held out, independent by exact reuse checks, and labeled", () => {
  const verified = verifyRound35FixtureIntegrity();
  assert.equal(verified.positiveCount, 24);
  assert.equal(verified.negativeCount, 12);
  assert.deepEqual(verified.challengeCounts, {
    long_query: 6,
    typo: 6,
    mixed_topic: 6,
    near_duplicate: 6,
  });
  assert.equal(fixture.heldOut, true);
  assert.match(fixture.freezeNote, /author and scorer are not independent/i);
  assert.ok(/^[0-9a-f]{40}$/.test(verified.freezeCommit));
});

test("hard-query annotations point to real typos, distractors, and near-duplicate contrasts", () => {
  const queries = fixture.queries.filter(query => query.expectedKey !== null);
  for (const query of queries.filter(row => row.challenge === "long_query")) {
    assert.ok(query.text.trim().split(/\s+/).length >= 25, `${query.id} should be long`);
  }
  for (const query of queries.filter(row => row.challenge === "typo")) {
    assert.ok(query.intentionalTypos.every(typo => query.text.toLowerCase().includes(typo.toLowerCase())));
  }
  const factKeys = new Set(fixture.facts.map(fact => fact.key));
  for (const query of queries.filter(row => row.challenge === "mixed_topic")) {
    assert.ok(factKeys.has(query.distractorKey));
    assert.notEqual(query.distractorKey, query.expectedKey);
  }
  for (const query of queries.filter(row => row.challenge === "near_duplicate")) {
    assert.ok(factKeys.has(query.contrastKey));
    assert.notEqual(query.contrastKey, query.expectedKey);
  }
});

test("the unchanged current scorer reproduces the frozen Round 35 baseline", () => {
  const measured = evaluateMemoryRetrievalRound35HardChallenge();
  assert.equal(measured.measuredAgainst.fixtureFreezeCommit, "0ec76ba57da8d2e51fc0b8ccbcd7ba82f367cdb2");
  assert.equal(recorded.measuredAgainst.fixtureFreezeCommit, measured.measuredAgainst.fixtureFreezeCommit);
  assert.equal(recorded.measuredAgainst.sourceCommit, measured.measuredAgainst.fixtureFreezeCommit);
  assert.equal(measured.result.heldOut, true);
  assert.equal(measured.result.syntheticOnly, true);
  assert.equal(measured.result.retrievalChangeApplied, false);
  assert.deepEqual(measured.result, recorded.result);
});

test("Round 35 keeps positive retrieval, hard-case failures, and negative abstention separate", () => {
  const result = recorded.result;
  const { positive, positiveByChallenge, negative, results } = result.baseline;
  assert.equal(positive.recallAt1.hits, 22);
  assert.equal(positive.recallAt1.total, result.queryMix.positiveParaphrases);
  assert.equal(positive.meanReciprocalRank, 0.9583);
  assert.deepEqual(
    Object.fromEntries(Object.entries(positiveByChallenge).map(([name, value]) => [name, value.recallAt1.hits])),
    { long_query: 5, typo: 6, mixed_topic: 6, near_duplicate: 5 },
  );
  assert.equal(negative.falsePositives.total, result.queryMix.explicitNegatives);
  assert.deepEqual(negative.falsePositives, { hits: 12, total: 12, rate: 1 });
  assert.deepEqual(negative.abstentions, { hits: 0, total: 12, rate: 0 });
  const misses = results.filter(row => row.expectedKey !== null && row.rank !== 1);
  assert.deepEqual(misses.map(row => [row.id, row.rank, row.topKey]), [
    ["long-05", 2, "reef_return_pump_feed_pause"],
    ["near-03", 2, "shortwave_loop_tuning_capacitance"],
  ]);
  assert.ok(result.evaluationLimits.some(line => /author and retrieval scorer are not independent/i.test(line)));
});
