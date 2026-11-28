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
const OUTPUT_PATH = path.join(ROOT, "bench", "memory-retrieval-round37-lexical-tuning-results.json");
const COVERAGE_THRESHOLDS = Array.from({ length: 11 }, (_, index) => index / 10);

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function measure(cases, threshold) {
  const positives = cases.filter(row => row.expectedPositive);
  const negatives = cases.filter(row => !row.expectedPositive);
  const baselinePositiveHits = positives.filter(row => row.baselineTop1).length;
  const gatedPositiveHits = positives.filter(row => row.hasTop && row.keyTermCoverage >= threshold && row.baselineTop1).length;
  const baselineNegativeAbstentions = negatives.filter(row => !row.hasTop).length;
  const gatedNegativeAbstentions = negatives.filter(row => !row.hasTop || row.keyTermCoverage < threshold).length;
  const positiveAbstentions = positives.filter(row => !row.hasTop || row.keyTermCoverage < threshold).length;
  return {
    positive: {
      recallAt1: {
        baseline: {
          hits: baselinePositiveHits,
          total: positives.length,
          rate: roundMetric(baselinePositiveHits / positives.length),
        },
        candidate: {
          hits: gatedPositiveHits,
          total: positives.length,
          rate: roundMetric(gatedPositiveHits / positives.length),
        },
        changeHits: gatedPositiveHits - baselinePositiveHits,
        changeRate: roundMetric((gatedPositiveHits - baselinePositiveHits) / positives.length),
      },
      candidateAbstentions: {
        hits: positiveAbstentions,
        total: positives.length,
        rate: roundMetric(positiveAbstentions / positives.length),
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
          hits: gatedNegativeAbstentions,
          total: negatives.length,
          rate: roundMetric(gatedNegativeAbstentions / negatives.length),
        },
        changeHits: gatedNegativeAbstentions - baselineNegativeAbstentions,
        changeRate: roundMetric((gatedNegativeAbstentions - baselineNegativeAbstentions) / negatives.length),
      },
    },
  };
}

function distribution(values) {
  if (!values.length) return { n: 0, min: null, median: null, max: null };
  const sorted = [...values].sort((left, right) => left - right);
  const median = sorted[Math.floor((sorted.length - 1) / 2)];
  return {
    n: sorted.length,
    min: roundMetric(sorted[0]),
    median: roundMetric(median),
    max: roundMetric(sorted.at(-1)),
  };
}

/** Scores only frozen Round 36 tuning references; validation references are never scored here. */
export function evaluateRound37LexicalTuning() {
  verifyRound36Split(SPLIT_PATH);
  const split = JSON.parse(fs.readFileSync(SPLIT_PATH, "utf8"));
  const allCases = [];
  const byRound = [];

  for (const source of split.sources) {
    const fixtureBytes = fs.readFileSync(path.resolve(ROOT, source.fixturePath));
    if (sha256(fixtureBytes) !== source.fixtureSha256) throw new Error(`Round ${source.round} fixture hash changed`);
    const fixture = loadSyntheticRetrievalFixture(path.resolve(ROOT, source.fixturePath));
    const tuningRefs = new Set(source.tuningRefs);
    const queries = fixture.queries.flatMap((query, index) => {
      const ref = typeof query.id === "string" && query.id.length > 0 ? query.id : `index:${index}`;
      return tuningRefs.has(ref) ? [{ query, ref }] : [];
    });
    if (queries.length !== source.tuningRefs.length) throw new Error(`Round ${source.round} tuning references failed to resolve`);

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
      return {
        round: source.round,
        ref,
        expectedPositive: query.expectedKey !== null,
        hasTop: Boolean(top),
        baselineTop1: Boolean(top && query.expectedKey !== null && top.fact.key === query.expectedKey),
        keyTermCoverage: Number(keyTermCoverage.toFixed(6)),
      };
    });
    allCases.push(...cases);

    const positives = cases.filter(row => row.expectedPositive);
    const returnedNegatives = cases.filter(row => !row.expectedPositive && row.hasTop);
    byRound.push({
      round: source.round,
      queryCount: cases.length,
      positiveKeyTermCoverage: distribution(positives.map(row => row.keyTermCoverage)),
      negativeKeyTermCoverage: distribution(returnedNegatives.map(row => row.keyTermCoverage)),
      baselineNegativeAbstentions: cases.filter(row => !row.expectedPositive && !row.hasTop).length,
    });
  }

  const baseline = measure(allCases, 0);
  const candidates = COVERAGE_THRESHOLDS.map(minKeyTermCoverage => ({
    rule: { minKeyTermCoverage },
    metrics: measure(allCases, minKeyTermCoverage),
  }));
  const eligible = candidates.filter(candidate => candidate.metrics.positive.recallAt1.changeHits === 0);
  eligible.sort((left, right) =>
    right.metrics.negative.abstentions.candidate.hits - left.metrics.negative.abstentions.candidate.hits ||
    left.metrics.positive.candidateAbstentions.hits - right.metrics.positive.candidateAbstentions.hits ||
    left.rule.minKeyTermCoverage - right.rule.minKeyTermCoverage);
  const selected = eligible[0];
  if (!selected) throw new Error("The no-op threshold must preserve all baseline positive Recall@1 hits");
  const eligibleWithAbstentionGain = eligible.filter(candidate => candidate.metrics.negative.abstentions.changeHits > 0);

  const casesByRound = [...new Set(allCases.map(row => row.round))].map(round => {
    const cases = allCases.filter(row => row.round === round);
    const chosenThreshold = selected.rule.minKeyTermCoverage;
    return {
      round,
      metricsAtSelectedThreshold: measure(cases, chosenThreshold),
      cases: cases.map(row => ({
        ref: row.ref,
        expectedPositive: row.expectedPositive,
        hasTop: row.hasTop,
        baselineTop1: row.baselineTop1,
        keyTermCoverage: row.keyTermCoverage,
        candidateWouldAbstain: !row.hasTop || row.keyTermCoverage < chosenThreshold,
      })),
    };
  });

  const result = {
    measuredAgainst: {
      implementation: "Unchanged MemoryStore.query top result; analysis-only key-term overlap post-filter",
      scorerSourceCommit: git("log", "-1", "--format=%H", "--", "packages/memory-evolve/src/store.ts"),
      splitFreezeCommit: git("log", "-1", "--format=%H", "--", "bench/memory-retrieval-round36-split.json"),
      sourceCommitAtTuning: git("rev-parse", "HEAD"),
      splitManifestSha256: sha256(fs.readFileSync(SPLIT_PATH)),
      runtime: `Node ${process.version}`,
      validationUse: "No validation query was scored or summarized by this evaluator.",
    },
    tuningOnly: {
      signal: "keyTermCoverage = matched unique canonical query tokens / unique canonical tokens in the baseline top fact key",
      acceptanceRule: "Return the baseline top result only when it exists and keyTermCoverage >= minKeyTermCoverage; otherwise abstain.",
      candidateGrid: COVERAGE_THRESHOLDS,
      selectionCriterion: "Maximize negative abstentions subject to no loss of any baseline positive Recall@1 hit; ties minimize positive abstentions, then choose the lower threshold.",
      baseline,
      selectedRule: selected.rule,
      selectedMetrics: selected.metrics,
      candidatesConsidered: candidates.length,
      eligibleWithoutPositiveRecallLoss: eligible.length,
      eligibleWithNegativeAbstentionGain: eligibleWithAbstentionGain.length,
      disposition: eligibleWithAbstentionGain.length
        ? "Candidate selected on tuning only; it is not shipped unless the single untouched validation evaluation improves negative abstention without reducing positive Recall@1."
        : "Rejected on tuning: no positive-recall-preserving threshold improved negative abstention. Threshold zero is the no-op control for the one validation pass; no production change is proposed.",
      perRoundDistributions: byRound,
      perRoundAtSelectedThreshold: casesByRound,
      limits: [
        "Only the 46 frozen tuning queries (30 positive, 16 negative) across existing Round 32, 34 and 35 fixtures are scored here.",
        "The signal uses the baseline top fact key only; it is a lexical diagnostic, not a calibrated confidence estimate.",
        "The three fixtures are small, manually authored synthetic sets. Query cases are disjoint across tuning and validation, but the halves share each fixture's fact bank.",
      ],
    },
  };
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = evaluateRound37LexicalTuning();
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({
    tuningOnly: {
      baseline: result.tuningOnly.baseline,
      selectedRule: result.tuningOnly.selectedRule,
      selectedMetrics: result.tuningOnly.selectedMetrics,
      candidatesConsidered: result.tuningOnly.candidatesConsidered,
      eligibleWithoutPositiveRecallLoss: result.tuningOnly.eligibleWithoutPositiveRecallLoss,
      eligibleWithNegativeAbstentionGain: result.tuningOnly.eligibleWithNegativeAbstentionGain,
      disposition: result.tuningOnly.disposition,
      perRoundDistributions: result.tuningOnly.perRoundDistributions,
    },
    resultFile: path.relative(ROOT, OUTPUT_PATH),
  }, null, 2));
}
