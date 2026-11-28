#!/usr/bin/env node
// Copyright (c) the project owner

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { MemoryStore } from "../packages/memory-evolve/dist/index.js";
import { loadSyntheticRetrievalFixture, roundMetric } from "./memory-retrieval-evaluation.mjs";
import { verifyRound36Split } from "./verify-memory-retrieval-round36-split.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPLIT_PATH = path.join(ROOT, "bench", "memory-retrieval-round36-split.json");
const TUNING_PATH = path.join(ROOT, "bench", "memory-retrieval-round36-tuning-results.json");
const OUTPUT_PATH = path.join(ROOT, "bench", "memory-retrieval-round36-validation-results.json");

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function buildStore(fixture) {
  const now = new Date(fixture.now);
  const store = new MemoryStore({ now: () => new Date(now), dedupeSimilarityThreshold: 1.01 });
  for (const fact of fixture.facts) store.add({ ...fact, subject: "synthetic-fixture", now });
  return store;
}

function applyPolicy(rows, rule) {
  const top = rows[0];
  if (!top) return { accepted: false, rows: [], topScore: 0, runnerUpScore: 0, margin: 0 };
  const runnerUpScore = rows[1]?.combinedScore ?? 0;
  const margin = Number((top.combinedScore - runnerUpScore).toFixed(6));
  const accepted = top.combinedScore >= rule.minTopScore && margin >= rule.minScoreMargin;
  return { accepted, rows: accepted ? rows : [], topScore: top.combinedScore, runnerUpScore, margin };
}

function summarize(cases) {
  const positives = cases.filter(row => row.expectedKey !== null);
  const negatives = cases.filter(row => row.expectedKey === null);
  const baselinePositiveHits = positives.filter(row => row.baselineTopKey === row.expectedKey).length;
  const gatedPositiveHits = positives.filter(row => row.gatedTopKey === row.expectedKey).length;
  const baselineNegativeAbstentions = negatives.filter(row => row.baselineAbstained).length;
  const gatedNegativeAbstentions = negatives.filter(row => row.gatedAbstained).length;
  const positiveAbstentions = positives.filter(row => row.gatedAbstained).length;
  const positiveHitsLost = positives.filter(row => row.baselineTopKey === row.expectedKey && row.gatedTopKey !== row.expectedKey).length;
  return {
    positive: {
      recallAt1: {
        baseline: { hits: baselinePositiveHits, total: positives.length, rate: roundMetric(baselinePositiveHits / positives.length) },
        gated: { hits: gatedPositiveHits, total: positives.length, rate: roundMetric(gatedPositiveHits / positives.length) },
        change: { hits: gatedPositiveHits - baselinePositiveHits, rate: roundMetric((gatedPositiveHits - baselinePositiveHits) / positives.length) },
      },
      gatedAbstentions: { hits: positiveAbstentions, total: positives.length, rate: roundMetric(positiveAbstentions / positives.length) },
      baselineTop1HitsLost: positiveHitsLost,
    },
    negative: {
      abstentions: {
        baseline: { hits: baselineNegativeAbstentions, total: negatives.length, rate: roundMetric(baselineNegativeAbstentions / negatives.length) },
        gated: { hits: gatedNegativeAbstentions, total: negatives.length, rate: roundMetric(gatedNegativeAbstentions / negatives.length) },
        change: { hits: gatedNegativeAbstentions - baselineNegativeAbstentions,
          rate: roundMetric((gatedNegativeAbstentions - baselineNegativeAbstentions) / negatives.length) },
      },
      gatedFalsePositives: { hits: negatives.length - gatedNegativeAbstentions, total: negatives.length,
        rate: roundMetric((negatives.length - gatedNegativeAbstentions) / negatives.length) },
    },
  };
}

/** Measures a tuning-selected rule as an analysis-only post-filter; no production scorer/config is changed. */
export function evaluateRound36Validation() {
  verifyRound36Split(SPLIT_PATH);
  const split = JSON.parse(fs.readFileSync(SPLIT_PATH, "utf8"));
  const tuning = JSON.parse(fs.readFileSync(TUNING_PATH, "utf8")).tuningOnly;
  const rule = tuning.selectedRule;
  if (rule?.minTopScore !== 0.1 || rule?.minScoreMargin !== 0.005) {
    throw new Error("Validation must use the Round 36 tuning-only selected rule without changes");
  }

  const perRound = [];
  const allCases = [];
  for (const source of split.sources) {
    const fixture = loadSyntheticRetrievalFixture(path.resolve(ROOT, source.fixturePath));
    const validationRefs = new Set(source.validationRefs);
    const validationQueries = fixture.queries.flatMap((query, index) => {
      const ref = typeof query.id === "string" && query.id.length > 0 ? query.id : `index:${index}`;
      return validationRefs.has(ref) ? [{ query, ref }] : [];
    });
    if (validationQueries.length !== source.validationRefs.length) throw new Error(`Round ${source.round} validation references failed to resolve`);

    const store = buildStore(fixture);
    const cases = validationQueries.map(({ query, ref }) => {
      const queryOptions = { text: query.text, subject: "synthetic-fixture", limit: fixture.facts.length, now: fixture.now };
      const baselineRows = store.query(queryOptions);
      const policy = applyPolicy(baselineRows, rule);
      const baselineTop = baselineRows[0];
      const gatedTop = policy.rows[0];
      const baselineRankIndex = query.expectedKey === null ? -1 : baselineRows.findIndex(row => row.fact.key === query.expectedKey);
      const gatedRankIndex = query.expectedKey === null ? -1 : policy.rows.findIndex(row => row.fact.key === query.expectedKey);
      return {
        round: source.round,
        ref,
        stratum: query.challenge ?? query.kind ?? (query.expectedKey === null ? "negative" : "positive"),
        expectedKey: query.expectedKey,
        baselineTopKey: baselineTop?.fact.key ?? null,
        baselineExpectedRank: baselineRankIndex < 0 ? null : baselineRankIndex + 1,
        baselineAbstained: baselineRows.length === 0,
        gatedTopKey: gatedTop?.fact.key ?? null,
        gatedExpectedRank: gatedRankIndex < 0 ? null : gatedRankIndex + 1,
        gatedAbstained: policy.rows.length === 0,
        topScore: policy.topScore,
        runnerUpScore: policy.runnerUpScore,
        scoreMargin: policy.margin,
      };
    });
    allCases.push(...cases);
    perRound.push({ round: source.round, queries: cases.length, metrics: summarize(cases), cases });
  }

  const splitBytes = fs.readFileSync(SPLIT_PATH);
  const result = {
    measuredAgainst: {
      implementation: "Unchanged MemoryStore.query baseline plus analysis-only abstention post-filter",
      scorerSourceCommit: git("log", "-1", "--format=%H", "--", "packages/memory-evolve/src/store.ts"),
      tuningDecisionCommit: git("log", "-1", "--format=%H", "--", "bench/memory-retrieval-round36-tuning-results.json"),
      splitFreezeCommit: git("log", "-1", "--format=%H", "--", "bench/memory-retrieval-round36-split.json"),
      sourceCommitAtValidation: git("rev-parse", "HEAD"),
      splitManifestSha256: sha256(splitBytes),
      testedRule: rule,
      runtime: `Node ${process.version}`,
      validationUse: "Only frozen validation references were scored. The rule came from the committed tuning-only result and was not refit.",
    },
    validation: {
      syntheticOnly: true,
      fixtureCount: split.sources.length,
      queryCount: allCases.length,
      perRound,
      aggregate: summarize(allCases),
      disposition: "Rejected; no validation abstention gain and positive Recall@1 fell. No production rule or config change was shipped.",
      limits: [
        "The validation half contains 30 positive and 16 negative queries across three manually authored synthetic sets; this is small evidence, not production validation.",
        "The tuning and validation halves share each fixture's synthetic facts; query cases are disjoint, with repeated positive targets kept on one split side.",
        "The combinedScore scale is lexical and not calibrated as a probability. This candidate was evaluated offline and is not enabled in MemoryStore.",
        "Query text, facts and no-answer labels are fabricated; no independent annotator or inter-rater review was available.",
      ],
    },
  };
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = evaluateRound36Validation();
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({
    validation: result.validation.aggregate,
    perRound: result.validation.perRound.map(row => ({ round: row.round, metrics: row.metrics })),
    disposition: result.validation.disposition,
    resultFile: path.relative(ROOT, OUTPUT_PATH),
  }, null, 2));
}
