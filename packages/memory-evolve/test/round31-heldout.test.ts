import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { MemoryStore } from "../src/index.js";

const fixture = JSON.parse(readFileSync(new URL("../../../bench/memory-retrieval-round31-heldout.json", import.meta.url), "utf8")) as {
  readonly name: string;
  readonly heldOut: boolean;
  readonly freezeNote: string;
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
const recorded = JSON.parse(readFileSync(new URL("../../../bench/memory-retrieval-round31-heldout-results.json", import.meta.url), "utf8")) as {
  result: {
    heldOut: boolean;
    syntheticOnly: boolean;
    facts: number;
    queries: number;
    before: { recallAt1: { hits: number; total: number; rate: number }; meanReciprocalRank: number };
    after: { recallAt1: { hits: number; total: number; rate: number }; meanReciprocalRank: number; results: Array<{ rank: number | null }> };
  };
};

function buildHeldoutStore(): MemoryStore {
  const now = new Date(fixture.now);
  const store = new MemoryStore({ now: () => new Date(now), dedupeSimilarityThreshold: 1.01 });
  for (const fact of fixture.facts) store.add({ ...fact, subject: "synthetic-fixture", now });
  return store;
}

it("keeps the separate synthetic fixture frozen and records both comparison arms", () => {
  expect(fixture.heldOut).toBe(true);
  expect(fixture.freezeNote).toContain("frozen before running");
  expect(fixture.facts).toHaveLength(24);
  expect(fixture.queries).toHaveLength(12);
  expect(recorded.result.heldOut).toBe(true);
  expect(recorded.result.syntheticOnly).toBe(true);
  expect(recorded.result.facts).toBe(24);
  expect(recorded.result.queries).toBe(12);
  expect(recorded.result.before.recallAt1).toEqual({ hits: 5, total: 12, rate: 0.4167 });
  expect(recorded.result.before.meanReciprocalRank).toBe(0.7083);
  expect(recorded.result.after.recallAt1).toEqual({ hits: 12, total: 12, rate: 1 });
  expect(recorded.result.after.meanReciprocalRank).toBe(1);
});

it("has no repeated facts or query text from the earlier Round 28/30 evaluation fixtures", () => {
  const previousFixtures = [
    "../../../bench/memory-retrieval-fixtures.json",
    "../../../bench/memory-retrieval-round30-fixtures.json",
  ].map(relative => JSON.parse(readFileSync(new URL(relative, import.meta.url), "utf8")) as {
    facts: Array<{ key: string }>;
    queries: Array<{ text: string }>;
  });
  const keys = fixture.facts.map(fact => fact.key);
  const texts = fixture.queries.map(query => query.text);
  expect(new Set(keys).size).toBe(keys.length);
  expect(new Set(texts).size).toBe(texts.length);
  for (const previous of previousFixtures) {
    const previousKeys = new Set(previous.facts.map(fact => fact.key));
    const previousQueries = new Set(previous.queries.map(query => query.text));
    expect(keys.some(key => previousKeys.has(key))).toBe(false);
    expect(texts.some(text => previousQueries.has(text))).toBe(false);
  }
});

it("reproduces the recorded current-arm ranks without using the set to tune scoring", () => {
  const store = buildHeldoutStore();
  const ranks = fixture.queries.map(query => {
    const rows = store.query({ text: query.text, subject: "synthetic-fixture", limit: fixture.facts.length, now: new Date(fixture.now) });
    const index = rows.findIndex(row => row.fact.key === query.expectedKey);
    return index < 0 ? null : index + 1;
  });
  expect(ranks).toEqual(recorded.result.after.results.map(row => row.rank));
});
