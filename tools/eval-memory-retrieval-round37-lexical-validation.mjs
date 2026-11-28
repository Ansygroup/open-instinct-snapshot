#!/usr/bin/env node
// Copyright (c) the project owner

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { canonicalTokenSet } from "../packages/memory-evolve/dist/index.js";
import {
  buildSyntheticMemoryStore,
  loadSyntheticRetrievalFixture,
  roundMetric,
} from "./memory-retrieval-evaluation.mjs";
import { verifyRound36Split } from "./verify-memory-retrieval-round36-split.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPLIT_PATH = path.join(ROOT, "bench", "memory-retrieval-round36-split.json");
const TUNING_PATH = path.join(ROOT, "bench", "memory-retrieval-round37-lexical-tuning-results.json");
const OUTPUT_PATH = path.join(ROOT, "bench", "memory-retrieval-round37-lexical-validation-results.json");

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function distribution(values) {
  if (!values.length) return { n: 0, min: null, median: null, max: null };
  const sorted = [...values].sort((left, right) => left - right);
  return {
    n: sorted.length,
    min: roundMetric(sorted[0]),
    median: roundMetric(sorted[Math.floor((sorted.length - 1) / 2)]),
    max: roundMetric(sorted.at(-1)),
  };
}

function summarize(cases) {
  const positives = cases.filter(row => row.expectedPositive);
  const negatives = cases.filter(row => !row.expectedPositive);
  const baselineHits = positives.filter(row => row.baselineTop1).length;
  const candidateHits = positives.filter(row => row.candidateAccepted && row.baselineTop1).length;
  const baselineNegativeAbstentions = negatives.filter(row => row.baselineAbstained).length;
  const candidateNegativeAbstentions = negatives.filter(row => row.candidateAbstained).length;
  const candidatePositiveAbstentions = positives.filter(row => row.candidateAbstained).length;
  return {
    positive: {
      recallAt1: {
        baseline: { hits: baselineHits, total: positives.length, rate: roundMetric(baselineHits / positives.length) },
        candidate: { hits: candidateHits, total: positives.length, rate: roundMetric(candidateHits / positives.length) },
        changeHits: candidateHits - baselineHits,
        changeRate: roundMetric((candidateHits - baselineHits) / positives.length),
      },
      candidateAbstentions: {
        hits: candidatePositiveAbstentions,
        total: positives.length,
        rate: roundMetric(candidatePositiveAbstentions / positives.length),
      },
    },
    negative: {
      abstentions: {
        baseline: {
          hits: baselineNegativeAbstentions,
          total: negatives.length,
          rate: roundMetric(baselineNegativeAbstentions / negatives.length),
        },
        candidate: {
          hits: candidateNegativeAbstentions,
          total: negatives.length,
          rate: roundMetric(candidateNegativeAbstentions / negatives.length),
        },
        changeHits: candidateNegativeAbstentions - baselineNegativeAbstentions,
        changeRate: roundMetric((candidateNegativeAbstentions - baselineNegativeAbstentions) / negatives.length),
      },
    },
  };
}

/** Scores frozen validation refs once, applying the already-committed tuning-only threshold without refitting. */
export function evaluateRound37LexicalValidation() {
  verifyRound36Split(SPLIT_PATH);
  const split = JSON.parse(fs.readFileSync(SPLIT_PATH, "utf8"));
  const tuning = JSON.parse(fs.readFileSync(TUNING_PATH, "utf8"));
  const threshold = tuning.tuningOnly?.selectedRule?.minKeyTermCoverage;
  if (threshold !== 0) throw new Error("Validation must use the exact committed Round 37 tuning threshold");
  const tuningSourceCommit = tuning.measuredAgainst?.sourceCommitAtTuning;
  if (typeof tuningSourceCommit !== "string" || !tuningSourceCommit) throw new Error("Missing committed tuning provenance");
  execFileSync("git", ["merge-base", "--is-ancestor", tuningSourceCommit, "HEAD"], { cwd: ROOT, stdio: "ignore" });

  const allCases = [];
  const perRound = [];
  for (const source of split.sources) {
    const fixture = loadSyntheticRetrievalFixture(path.resolve(ROOT, source.fixturePath));
    const validationRefs = new Set(source.validationRefs);
    const queries = fixture.queries.flatMap((query, index) => {
      const ref = typeof query.id === "string" && query.id.length > 0 ? query.id : `index:${index}`;
      return validationRefs.has(ref) ? [{ query, ref }] : [];
    });
    if (queries.length !== source.validationRefs.length) throw new Error(`Round ${source.round} validation references failed to resolve`);

    const store = buildSyntheticMemoryStore(fixture);
    const cases = queries.map(({ query, ref }) => {
      const top = store.query({
        text: query.text,
        subject: "synthetic-fixture",
        limit: fixture.facts.length,
        now: fixture.now,
      })[0];
      const keyTokens = top ? canonicalTokenSet(top.fact.key.replace(/_/g, " ")) : new Set();
      const queryTokens = canonicalTokenSet(query.text);
      let matchedKeyTokens = 0;
      for (const token of keyTokens) if (queryTokens.has(token)) matchedKeyTokens++;
      const keyTermCoverage = keyTokens.size > 0 ? matchedKeyTokens / keyTokens.size : 0;
      const candidateAccepted = Boolean(top && keyTermCoverage >= threshold);
      return {
        round: source.round,
        ref,
        expectedPositive: query.expectedKey !== null,
        baselineHasTop: Boolean(top),
        baselineTop1: Boolean(top && query.expectedKey !== null && top.fact.key === query.expectedKey),
        baselineAbstained: !top,
        candidateAccepted,
        candidateAbstained: !candidateAccepted,
        keyTermCoverage: Number(keyTermCoverage.toFixed(6)),
      };
    });
    allCases.push(...cases);
    const positives = cases.filter(row => row.expectedPositive);
    const returnedNegatives = cases.filter(row => !row.expectedPositive && row.baselineHasTop);
    perRound.push({
      round: source.round,
      queryCount: cases.length,
      metrics: summarize(cases),
      positiveKeyTermCoverage: distribution(positives.map(row => row.keyTermCoverage)),
      negativeKeyTermCoverage: distribution(returnedNegatives.map(row => row.keyTermCoverage)),
      cases,
    });
  }

  const result = {
    measuredAgainst: {
      implementation: "Unchanged MemoryStore.query ranking plus analysis-only key-term coverage post-filter",
      scorerSourceCommit: git("log", "-1", "--format=%H", "--", "packages/memory-evolve/src/store.ts"),
      tuningSourceCommit: tuningSourceCommit,
      tuningResultCommit: git("log", "-1", "--format=%H", "--", "bench/memory-retrieval-round37-lexical-tuning-results.json"),
      splitFreezeCommit: git("log", "-1", "--format=%H", "--", "bench/memory-retrieval-round36-split.json"),
      sourceCommitAtValidation: git("rev-parse", "HEAD"),
      splitManifestSha256: sha256(fs.readFileSync(SPLIT_PATH)),
      testedRule: { minKeyTermCoverage: threshold },
      runtime: `Node ${process.version}`,
      validationEvaluations: 1,
      validationUse: "Scored frozen validation refs once with the committed tuning threshold; no grid search, refit, or threshold change was performed on validation.",
    },
    validation: {
      syntheticOnly: true,
      fixtureCount: split.sources.length,
      queryCount: allCases.length,
      aggregate: summarize(allCases),
      perRound,
      disposition: "Rejected; the tuning-selected threshold was the no-op control and validation showed no abstention improvement. No retrieval production code or config was changed.",
      limits: [
        "Validation contains 30 positive and 16 negative queries across three manually authored synthetic fixtures; this is not production evidence.",
        "Query assignments are disjoint from tuning, but the halves share each fixture's synthetic fact bank; repeated positive targets remain together.",
        "Key-term overlap is a lexical diagnostic, not a calibrated confidence estimate. No independent annotator or inter-rater review was available.",
      ],
    },
  };
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = evaluateRound37LexicalValidation();
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({
    validation: result.validation.aggregate,
    perRound: result.validation.perRound.map(row => ({
      round: row.round,
      metrics: row.metrics,
      positiveKeyTermCoverage: row.positiveKeyTermCoverage,
      negativeKeyTermCoverage: row.negativeKeyTermCoverage,
    })),
    disposition: result.validation.disposition,
    resultFile: path.relative(ROOT, OUTPUT_PATH),
  }, null, 2));
}
