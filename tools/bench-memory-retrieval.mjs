// Copyright (c) the project owner

import { performance } from "node:perf_hooks";
import { MemoryStore } from "../packages/memory-evolve/dist/index.js";

const FACT_COUNT = 512;
const WARMUP_SAMPLES = 32;
const MEASURED_SAMPLES = 120;
const NOW = new Date("2026-11-27T12:00:00.000Z");
const SOURCES = ["conversation_inferred", "owner_explicit", "tool_observation", "user_correction"];
const CATEGORIES = ["preference", "routine", "fact", "profile"];

function percentile(sorted, fraction) {
  return sorted[Math.max(0, Math.ceil(sorted.length * fraction) - 1)] ?? 0;
}

function makeFixtureStore() {
  const store = new MemoryStore({ now: () => new Date(NOW), dedupeSimilarityThreshold: 1.01 });
  for (let index = 0; index < FACT_COUNT; index++) {
    const padded = String(index).padStart(4, "0");
    store.add({
      subject: "synthetic-benchmark",
      category: CATEGORIES[index % CATEGORIES.length],
      key: `synthetic_record_${padded}`,
      value: `Synthetic record ${padded} holds a local fixture note for group ${index % 16}.`,
      confidence: 0.55 + (index % 5) * 0.08,
      source: SOURCES[index % SOURCES.length],
      tags: [`group_${index % 16}`, `bucket_${index % 7}`],
      now: NOW,
    });
  }
  return store;
}

function makeQuery(sample) {
  const index = (sample * 73) % FACT_COUNT;
  const padded = String(index).padStart(4, "0");
  return { text: `synthetic record ${padded}`, expectedKey: `synthetic_record_${padded}` };
}

/** Local-only runtime measurement. No persistence, network, or fixture mutation. */
export function runMemoryRetrievalBenchmark() {
  const store = makeFixtureStore();
  const query = sample => {
    const { text } = makeQuery(sample);
    return store.query({ text, subject: "synthetic-benchmark", limit: 5, now: NOW });
  };
  for (let sample = 0; sample < WARMUP_SAMPLES; sample++) {
    const expected = makeQuery(sample).expectedKey;
    if (query(sample)[0]?.fact.key !== expected) throw new Error(`Warmup retrieval missed ${expected}`);
  }

  const durations = [];
  let topOneHits = 0;
  for (let sample = 0; sample < MEASURED_SAMPLES; sample++) {
    const expected = makeQuery(sample).expectedKey;
    const start = performance.now();
    const results = query(sample);
    const durationMs = performance.now() - start;
    durations.push(durationMs);
    if (results[0]?.fact.key === expected) topOneHits++;
  }

  const sorted = [...durations].sort((left, right) => left - right);
  const meanMs = durations.reduce((total, value) => total + value, 0) / durations.length;
  return {
    benchmark: "memory-evolve.query.synthetic-512-facts",
    runtime: process.version,
    datasetFacts: FACT_COUNT,
    warmupSamples: WARMUP_SAMPLES,
    measuredSamples: MEASURED_SAMPLES,
    recallAt1: { hits: topOneHits, total: MEASURED_SAMPLES, rate: Number((topOneHits / MEASURED_SAMPLES).toFixed(4)) },
    meanMs: Number(meanMs.toFixed(4)),
    p50Ms: Number(percentile(sorted, 0.5).toFixed(4)),
    p95Ms: Number(percentile(sorted, 0.95).toFixed(4)),
    p99Ms: Number(percentile(sorted, 0.99).toFixed(4)),
    opsPerSecond: Math.round(1000 / meanMs),
  };
}

console.log(JSON.stringify(runMemoryRetrievalBenchmark(), null, 2));
