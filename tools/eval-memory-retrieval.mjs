// Copyright (c) the project owner

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { MemoryStore } from "../packages/memory-evolve/dist/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = path.join(ROOT, "bench", "memory-retrieval-fixtures.json");

function round(value) {
  return Number(value.toFixed(4));
}

/** Run the bounded synthetic fixture through the package's public MemoryStore.query API. */
export function evaluateMemoryRetrieval(fixturePath = FIXTURE) {
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  if (fixture.version !== 1 || !Array.isArray(fixture.facts) || !Array.isArray(fixture.queries) ||
      fixture.facts.length < 1 || fixture.facts.length > 500 || fixture.queries.length < 1 || fixture.queries.length > 100) {
    throw new TypeError("Invalid or oversized memory retrieval evaluation fixture");
  }
  const now = new Date(fixture.now);
  if (!Number.isFinite(now.getTime())) throw new TypeError("Invalid fixture clock");
  const store = new MemoryStore({ now: () => new Date(now), dedupeSimilarityThreshold: 1.01 });
  for (const fact of fixture.facts) {
    store.add({
      subject: "synthetic-fixture",
      category: fact.category,
      key: fact.key,
      value: fact.value,
      confidence: fact.confidence,
      source: fact.source,
      tags: fact.tags,
      now,
    });
  }

  let reciprocalRankTotal = 0;
  let recallAtOneHits = 0;
  const results = fixture.queries.map(query => {
    const ranked = store.query({ text: query.text, subject: "synthetic-fixture", limit: fixture.facts.length, now });
    const keys = ranked.map(row => row.fact.key);
    const rankIndex = keys.indexOf(query.expectedKey);
    const rank = rankIndex < 0 ? null : rankIndex + 1;
    if (rank === 1) recallAtOneHits++;
    if (rank !== null) reciprocalRankTotal += 1 / rank;
    return {
      query: query.text,
      expectedKey: query.expectedKey,
      rank,
      topKey: keys[0] ?? null,
    };
  });

  return {
    fixture: fixture.name,
    fixtureVersion: fixture.version,
    facts: fixture.facts.length,
    queries: fixture.queries.length,
    recallAt1: { hits: recallAtOneHits, total: fixture.queries.length, rate: round(recallAtOneHits / fixture.queries.length) },
    meanReciprocalRank: round(reciprocalRankTotal / fixture.queries.length),
    results,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(evaluateMemoryRetrieval(), null, 2));
}
