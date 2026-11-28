// Copyright (c) the project owner

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MemoryStore } from "../src/index.js";

interface RetrievalFixture {
  readonly now: string;
  readonly facts: Array<{
    readonly key: string;
    readonly category: "preference" | "profile" | "relationship" | "routine" | "constraint" | "fact";
    readonly value: string;
    readonly confidence: number;
    readonly source: "user_correction" | "owner_explicit" | "tool_observation" | "conversation_inferred";
    readonly tags: readonly string[];
  }>;
  readonly queries: Array<{ readonly text: string; readonly expectedKey: string }>;
}

const fixture = JSON.parse(readFileSync(new URL("../../../bench/memory-retrieval-fixtures.json", import.meta.url), "utf8")) as RetrievalFixture;
const baseline = JSON.parse(readFileSync(new URL("../../../bench/memory-retrieval-round28-baseline.json", import.meta.url), "utf8")) as {
  result: { recallAt1: { hits: number; total: number; rate: number }; meanReciprocalRank: number };
};

function buildFixtureStore(): MemoryStore {
  const now = new Date(fixture.now);
  const store = new MemoryStore({ now: () => new Date(now), dedupeSimilarityThreshold: 1.01 });
  for (const fact of fixture.facts) {
    store.add({ ...fact, subject: "synthetic-fixture", now });
  }
  return store;
}

it("ranks specific memory topic keys above higher-confidence contextual mentions", () => {
  const store = buildFixtureStore();
  const ranks = fixture.queries.map(query => {
    const results = store.query({ text: query.text, subject: "synthetic-fixture", limit: fixture.facts.length, now: new Date(fixture.now) });
    const index = results.findIndex(result => result.fact.key === query.expectedKey);
    return index < 0 ? null : index + 1;
  });
  const hits = ranks.filter(rank => rank === 1).length;
  const reciprocalRank = ranks.reduce((total, rank) => total + (rank === null ? 0 : 1 / rank), 0) / ranks.length;

  expect(ranks).toEqual(fixture.queries.map(() => 1));
  expect(hits).toBeGreaterThan(baseline.result.recallAt1.hits);
  expect(reciprocalRank).toBeGreaterThan(baseline.result.meanReciprocalRank);
});

it("filters common English function words while preserving the substantive query", () => {
  const store = buildFixtureStore();
  const results = store.query({ text: "What is the meeting duration?", subject: "synthetic-fixture", now: new Date(fixture.now) });
  expect(results[0]?.fact.key).toBe("meeting_duration");
});

it("does not let one fact token satisfy two fuzzy query terms", () => {
  const store = new MemoryStore({ now: () => new Date(fixture.now), dedupeSimilarityThreshold: 1.01 });
  store.add({ key: "single_slot", value: "workshops", category: "fact", source: "owner_explicit", confidence: 1, now: new Date(fixture.now) });
  const result = store.query({ text: "workshop workshops", now: new Date(fixture.now) });
  expect(result).toHaveLength(1);
  expect(result[0]!.relevanceScore).toBeLessThan(0.5);
});

it("returns no matches for non-empty punctuation-only queries", () => {
  const store = buildFixtureStore();
  expect(store.query({ text: "!!!", subject: "synthetic-fixture", now: new Date(fixture.now) })).toEqual([]);
});
