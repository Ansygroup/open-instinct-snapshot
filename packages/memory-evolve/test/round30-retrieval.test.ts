// Copyright (c) the project owner

import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MemoryStore } from "../src/index.js";

const fixture = JSON.parse(readFileSync(new URL("../../../bench/memory-retrieval-round30-fixtures.json", import.meta.url), "utf8")) as {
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
};
const recorded = JSON.parse(readFileSync(new URL("../../../bench/memory-retrieval-round30-results.json", import.meta.url), "utf8")) as {
  result: {
    syntheticOnly: boolean;
    before: { recallAt1: { hits: number; total: number; rate: number }; meanReciprocalRank: number };
    after: { recallAt1: { hits: number; total: number; rate: number }; meanReciprocalRank: number; results: Array<{ rank: number | null }> };
  };
};

function buildFixtureStore(): MemoryStore {
  const now = new Date(fixture.now);
  const store = new MemoryStore({ now: () => new Date(now), dedupeSimilarityThreshold: 1.01 });
  for (const fact of fixture.facts) store.add({ ...fact, subject: "synthetic-fixture", now });
  return store;
}

it("records the expanded synthetic comparison and reproduces the current-arm ranks", () => {
  expect(fixture.facts).toHaveLength(30);
  expect(fixture.queries).toHaveLength(16);
  expect(recorded.result.syntheticOnly).toBe(true);
  expect(recorded.result.before.recallAt1).toEqual({ hits: 2, total: 16, rate: 0.125 });
  expect(recorded.result.before.meanReciprocalRank).toBe(0.5521);
  expect(recorded.result.after.recallAt1).toEqual({ hits: 14, total: 16, rate: 0.875 });
  expect(recorded.result.after.meanReciprocalRank).toBe(0.9375);

  const store = buildFixtureStore();
  const ranks = fixture.queries.map(query => {
    const rows = store.query({ text: query.text, subject: "synthetic-fixture", limit: fixture.facts.length, now: new Date(fixture.now) });
    const index = rows.findIndex(row => row.fact.key === query.expectedKey);
    return index < 0 ? null : index + 1;
  });
  expect(ranks).toEqual(recorded.result.after.results.map(row => row.rank));
});
