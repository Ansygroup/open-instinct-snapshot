// Copyright (c) the project owner

import fs from "node:fs";
import {
  canonicalTokenSet,
  MemoryStore,
  normalizeKey,
  normalizeText,
  SOURCE_AUTHORITY_RANK,
} from "../packages/memory-evolve/dist/index.js";

export function roundMetric(value) {
  return Number(value.toFixed(4));
}

export function loadSyntheticRetrievalFixture(fixturePath) {
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  if (fixture.version !== 1 || !Array.isArray(fixture.facts) || !Array.isArray(fixture.queries) ||
      fixture.facts.length < 1 || fixture.facts.length > 500 || fixture.queries.length < 1 || fixture.queries.length > 100) {
    throw new TypeError("Invalid or oversized memory retrieval evaluation fixture");
  }
  const keys = new Set(fixture.facts.map(fact => fact.key));
  for (const query of fixture.queries) {
    const hasExpectedFact = query.expectedKey === null || keys.has(query.expectedKey);
    if (typeof query.text !== "string" || !query.text.trim() || !hasExpectedFact) {
      throw new TypeError(`Invalid query fixture: ${JSON.stringify(query)}`);
    }
  }
  const now = new Date(fixture.now);
  if (!Number.isFinite(now.getTime())) throw new TypeError("Invalid fixture clock");
  return { ...fixture, now };
}

export function buildSyntheticMemoryStore(fixture) {
  const store = new MemoryStore({ now: () => new Date(fixture.now), dedupeSimilarityThreshold: 1.01 });
  for (const fact of fixture.facts) {
    store.add({
      subject: "synthetic-fixture",
      category: fact.category,
      key: fact.key,
      value: fact.value,
      confidence: fact.confidence,
      source: fact.source,
      tags: fact.tags,
      now: fixture.now,
    });
  }
  return store;
}

/** Replays the Round 27 query-scoring formula from store.ts at its recorded base commit. */
export function scoreWithRound27Formula(row, queryText) {
  const queryNorm = normalizeText(queryText);
  const queryTokens = canonicalTokenSet(queryText);
  const fact = row.fact;
  const searchableText = `${fact.key.replace(/_/g, " ")} ${fact.value} ${fact.tags.join(" ")}`;
  const searchableNorm = normalizeText(searchableText);
  const factTokens = canonicalTokenSet(searchableText);

  let matchedTokens = 0;
  for (const queryToken of queryTokens) {
    if (factTokens.has(queryToken)) {
      matchedTokens++;
    } else {
      for (const factToken of factTokens) {
        if (factToken.length >= 3 && queryToken.length >= 3 &&
            (factToken.includes(queryToken) || queryToken.includes(factToken))) {
          matchedTokens += 0.75;
          break;
        }
      }
    }
  }
  const tokenRecall = queryTokens.size > 0 ? matchedTokens / queryTokens.size : 0;
  const substringBonus = queryNorm && searchableNorm.includes(queryNorm) ? 0.35 : 0;
  const keyExactBonus = normalizeKey(fact.key) === normalizeKey(queryText) ? 0.4 : 0;
  const relevance = Math.min(1.5, tokenRecall + substringBonus + keyExactBonus);
  if (relevance <= 0) return null;

  const authorityMultiplier = 1 + (SOURCE_AUTHORITY_RANK[fact.source] - 1) * 0.08;
  const statusPenalty = fact.status === "active" ? 1 : 0.25;
  const score = Number((row.effectiveConfidence * relevance * authorityMultiplier * statusPenalty).toFixed(6));
  return { score, updatedAt: fact.updatedAt };
}

function measureRanks(rowsByQuery) {
  const total = rowsByQuery.length;
  const hits = rowsByQuery.filter(row => row.rank === 1).length;
  const reciprocalRankTotal = rowsByQuery.reduce((sum, row) => sum + (row.rank === null ? 0 : 1 / row.rank), 0);
  return {
    recallAt1: { hits, total, rate: roundMetric(hits / total) },
    meanReciprocalRank: roundMetric(reciprocalRankTotal / total),
  };
}

export function evaluateSyntheticRetrievalArm(fixture, store, arm) {
  if (arm !== "round27" && arm !== "current") throw new TypeError(`Unknown retrieval evaluation arm: ${arm}`);
  const queryAllRows = store.query({ subject: "synthetic-fixture", limit: fixture.facts.length, now: fixture.now });
  const rowsByQuery = fixture.queries.map(query => {
    const ranked = arm === "round27"
      ? queryAllRows
        .map((row, index) => ({ row, index, legacy: scoreWithRound27Formula(row, query.text) }))
        .filter(item => item.legacy !== null)
        .sort((left, right) => right.legacy.score - left.legacy.score ||
          right.legacy.updatedAt.localeCompare(left.legacy.updatedAt) || left.index - right.index)
        .map(item => item.row)
      : store.query({ text: query.text, subject: "synthetic-fixture", limit: fixture.facts.length, now: fixture.now });
    const keys = ranked.map(row => row.fact.key);
    const rankIndex = keys.indexOf(query.expectedKey);
    return {
      query: query.text,
      expectedKey: query.expectedKey,
      rank: rankIndex < 0 ? null : rankIndex + 1,
      topKey: keys[0] ?? null,
    };
  });
  return { ...measureRanks(rowsByQuery), results: rowsByQuery };
}

/** Evaluate positive paraphrases and explicit no-answer cases without treating an empty set as a positive miss. */
export function evaluateSyntheticRetrievalArmWithNegatives(fixture, store, arm) {
  if (arm !== "round27" && arm !== "current") throw new TypeError(`Unknown retrieval evaluation arm: ${arm}`);
  const queryAllRows = store.query({ subject: "synthetic-fixture", limit: fixture.facts.length, now: fixture.now });
  const rowsByQuery = fixture.queries.map(query => {
    const ranked = arm === "round27"
      ? queryAllRows
        .map((row, index) => ({ row, index, legacy: scoreWithRound27Formula(row, query.text) }))
        .filter(item => item.legacy !== null)
        .sort((left, right) => right.legacy.score - left.legacy.score ||
          right.legacy.updatedAt.localeCompare(left.legacy.updatedAt) || left.index - right.index)
        .map(item => item.row)
      : store.query({ text: query.text, subject: "synthetic-fixture", limit: fixture.facts.length, now: fixture.now });
    const keys = ranked.map(row => row.fact.key);
    const negative = query.expectedKey === null;
    const rankIndex = negative ? -1 : keys.indexOf(query.expectedKey);
    return {
      query: query.text,
      kind: query.kind ?? (negative ? "negative" : "positive"),
      expectedKey: query.expectedKey,
      rank: rankIndex < 0 ? null : rankIndex + 1,
      topKey: keys[0] ?? null,
      ...(negative ? { returnedAny: keys.length > 0 } : {}),
    };
  });
  const positives = rowsByQuery.filter(row => row.expectedKey !== null);
  const negatives = rowsByQuery.filter(row => row.expectedKey === null);
  if (positives.length === 0 || negatives.length === 0) throw new TypeError("Mixed retrieval evaluation requires both positive and negative queries");
  const positiveHits = positives.filter(row => row.rank === 1).length;
  const reciprocalRankTotal = positives.reduce((sum, row) => sum + (row.rank === null ? 0 : 1 / row.rank), 0);
  const falsePositives = negatives.filter(row => row.returnedAny).length;
  return {
    positive: {
      recallAt1: { hits: positiveHits, total: positives.length, rate: roundMetric(positiveHits / positives.length) },
      meanReciprocalRank: roundMetric(reciprocalRankTotal / positives.length),
    },
    negative: {
      falsePositives: { hits: falsePositives, total: negatives.length, rate: roundMetric(falsePositives / negatives.length) },
      abstentions: { hits: negatives.length - falsePositives, total: negatives.length, rate: roundMetric((negatives.length - falsePositives) / negatives.length) },
    },
    results: rowsByQuery,
  };
}
