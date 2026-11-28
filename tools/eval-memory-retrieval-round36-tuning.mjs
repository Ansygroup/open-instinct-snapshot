#!/usr/bin/env node
// Copyright (c) the project owner

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  buildSyntheticMemoryStore,
  loadSyntheticRetrievalFixture,
  roundMetric,
} from "./memory-retrieval-evaluation.mjs";
import { verifyRound36Split } from "./verify-memory-retrieval-round36-split.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPLIT_PATH = path.join(ROOT, "bench", "memory-retrieval-round36-split.json");
const OUTPUT_PATH = path.join(ROOT, "bench", "memory-retrieval-round36-tuning-results.json");
const MIN_TOP_SCORES = [0, 0.05, 0.1, 0.15, 0.2, 0.25, 0.3, 0.35, 0.4, 0.45, 0.5, 0.6, 0.7, 0.8, 1];
const MIN_SCORE_MARGINS = [0, 0.005, 0.01, 0.02, 0.03, 0.05, 0.075, 0.1, 0.15, 0.2, 0.3];

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function refOf(query, index) {
  return typeof query.id === "string" && query.id.length > 0 ? query.id : `index:${index}`;
}

function measure(cases, rule) {
  const positive = cases.filter(row => row.expectedKey !== null);
  const negative = cases.filter(row => row.expectedKey === null);
  const accepted = row => row.topKey !== null && row.topScore >= rule.minTopScore && row.margin >= rule.minScoreMargin;
  const baselinePositiveHits = positive.filter(row => row.topKey === row.expectedKey).length;
  const gatedPositiveHits = positive.filter(row => accepted(row) && row.topKey === row.expectedKey).length;
  const baselineNegativeAbstentions = negative.filter(row => row.topKey === null).length;
  const gatedNegativeAbstentions = negative.filter(row => !accepted(row)).length;
  const positiveAbstentions = positive.filter(row => !accepted(row)).length;
  return {
    positive: {
      recallAt1: {
        hits: gatedPositiveHits,
        total: positive.length,
        rate: roundMetric(gatedPositiveHits / positive.length),
        baselineHits: baselinePositiveHits,
        baselineRate: roundMetric(baselinePositiveHits / positive.length),
        changeHits: gatedPositiveHits - baselinePositiveHits,
        changeRate: roundMetric((gatedPositiveHits - baselinePositiveHits) / positive.length),
      },
      abstentions: { hits: positiveAbstentions, total: positive.length, rate: roundMetric(positiveAbstentions / positive.length) },
    },
    negative: {
      abstentions: {
        hits: gatedNegativeAbstentions,
        total: negative.length,
        rate: roundMetric(gatedNegativeAbstentions / negative.length),
        baselineHits: baselineNegativeAbstentions,
        baselineRate: roundMetric(baselineNegativeAbstentions / negative.length),
        changeHits: gatedNegativeAbstentions - baselineNegativeAbstentions,
        changeRate: roundMetric((gatedNegativeAbstentions - baselineNegativeAbstentions) / negative.length),
      },
      falsePositives: { hits: negative.length - gatedNegativeAbstentions, total: negative.length,
        rate: roundMetric((negative.length - gatedNegativeAbstentions) / negative.length) },
    },
  };
}

/** Scores only frozen tuning references. Validation queries are never scored by this evaluator. */
export function evaluateRound36Tuning() {
  const split = JSON.parse(fs.readFileSync(SPLIT_PATH, "utf8"));
  verifyRound36Split(SPLIT_PATH);
  const scoredCases = [];
  const perSourceCases = new Map();

  for (const source of split.sources) {
    const fixtureBytes = fs.readFileSync(path.resolve(ROOT, source.fixturePath));
    if (sha256(fixtureBytes) !== source.fixtureSha256) throw new Error(`Round ${source.round} fixture hash changed`);
    const fixture = loadSyntheticRetrievalFixture(path.resolve(ROOT, source.fixturePath));
    const tuningRefs = new Set(source.tuningRefs);
    const rows = fixture.queries.flatMap((query, index) => tuningRefs.has(refOf(query, index)) ? [{ query, ref: refOf(query, index) }] : []);
    if (rows.length !== source.tuningRefs.length) throw new Error(`Round ${source.round} tuning references failed to resolve`);
    const store = buildSyntheticMemoryStore(fixture);
    const localCases = rows.map(({ query, ref }) => {
      const ranked = store.query({ text: query.text, subject: "synthetic-fixture", limit: fixture.facts.length, now: fixture.now });
      const top = ranked[0];
      const runnerUp = ranked[1];
      const topKey = top?.fact.key ?? null;
      const expectedIndex = query.expectedKey === null ? -1 : ranked.findIndex(row => row.fact.key === query.expectedKey);
      const topScore = top?.combinedScore ?? 0;
      const runnerUpScore = runnerUp?.combinedScore ?? 0;
      return {
        round: source.round,
        ref,
        stratum: query.challenge ?? query.kind ?? (query.expectedKey === null ? "negative" : "positive"),
        expectedKey: query.expectedKey,
        topKey,
        expectedRank: expectedIndex < 0 ? null : expectedIndex + 1,
        topScore,
        runnerUpScore,
        margin: Number((topScore - runnerUpScore).toFixed(6)),
      };
    });
    perSourceCases.set(source.round, localCases);
    scoredCases.push(...localCases);
  }

  const baselineRule = { minTopScore: 0, minScoreMargin: 0 };
  const baseline = measure(scoredCases, baselineRule);
  const candidates = [];
  for (const minTopScore of MIN_TOP_SCORES) {
    for (const minScoreMargin of MIN_SCORE_MARGINS) {
      const rule = { minTopScore, minScoreMargin };
      const metrics = measure(scoredCases, rule);
      candidates.push({ rule, metrics });
    }
  }
  const eligible = candidates.filter(candidate => candidate.metrics.positive.recallAt1.changeHits === 0);
  eligible.sort((left, right) =>
    right.metrics.negative.abstentions.hits - left.metrics.negative.abstentions.hits ||
    left.metrics.positive.abstentions.hits - right.metrics.positive.abstentions.hits ||
    left.rule.minTopScore - right.rule.minTopScore ||
    left.rule.minScoreMargin - right.rule.minScoreMargin);
  const selected = eligible[0];
  if (!selected || selected.metrics.negative.abstentions.changeHits <= 0) {
    throw new Error("No tuning candidate improved negative abstention without losing a positive Recall@1 hit");
  }

  const perRound = [...perSourceCases.entries()].map(([round, cases]) => ({
    round,
    queries: cases.length,
    baselineAndSelectedRule: {
      baseline: measure(cases, baselineRule),
      selected: measure(cases, selected.rule),
    },
    cases: cases.map(({ round: _round, ...row }) => ({ ...row,
      selectedRuleAccepted: row.topKey !== null && row.topScore >= selected.rule.minTopScore && row.margin >= selected.rule.minScoreMargin })),
  }));
  const splitBytes = fs.readFileSync(SPLIT_PATH);
  const scorerSourceCommit = execFileSync("git", ["log", "-1", "--format=%H", "--", "packages/memory-evolve/src/store.ts"], { cwd: ROOT, encoding: "utf8" }).trim();
  const splitFreezeCommit = execFileSync("git", ["log", "-1", "--format=%H", "--", "bench/memory-retrieval-round36-split.json"], { cwd: ROOT, encoding: "utf8" }).trim();
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const result = {
    measuredAgainst: {
      scorer: "Current MemoryStore.query combinedScore ranking; no scorer source change",
      scorerSourceCommit,
      sourceCommitAtTuning: sourceCommit,
      splitFreezeCommit,
      splitManifestSha256: sha256(splitBytes),
      runtime: `Node ${process.version}`,
      command: "node tools/eval-memory-retrieval-round36-tuning.mjs",
      validationUse: "No validation query was scored, summarized, or used in candidate selection.",
    },
    tuningOnly: {
      rule: "Return the ranked results only if top combinedScore >= minTopScore AND the top-vs-runner-up combinedScore margin >= minScoreMargin; otherwise abstain. A missing runner-up is scored as zero.",
      candidateGrid: { minTopScores: MIN_TOP_SCORES, minScoreMargins: MIN_SCORE_MARGINS },
      selectionCriterion: "Maximize tuning negative abstentions subject to no loss of any baseline positive Recall@1 hit; ties minimize positive abstentions, then choose the smaller score and margin thresholds.",
      baseline,
      selectedRule: selected.rule,
      selectedMetrics: selected.metrics,
      candidatesConsidered: candidates.length,
      eligibleWithoutPositiveRecallLoss: eligible.length,
      perRound,
      limits: [
        "The thresholds are selected on only 46 synthetic tuning queries across three fixtures (30 positive, 16 negative); validation remains untouched.",
        "The scores are lexical MemoryStore combined scores, not calibrated probabilities or confidence estimates.",
        "Queries in each half share the same synthetic fact bank; query labels are synthetic and authored rather than independently annotated.",
      ],
    },
  };
  return result;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = evaluateRound36Tuning();
  fs.writeFileSync(OUTPUT_PATH, `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({
    tuningOnly: true,
    baseline: result.tuningOnly.baseline,
    selectedRule: result.tuningOnly.selectedRule,
    selectedMetrics: result.tuningOnly.selectedMetrics,
    candidatesConsidered: result.tuningOnly.candidatesConsidered,
    eligibleWithoutPositiveRecallLoss: result.tuningOnly.eligibleWithoutPositiveRecallLoss,
    perRound: result.tuningOnly.perRound.map(row => ({ round: row.round, ...row.baselineAndSelectedRule })),
    resultFile: path.relative(ROOT, OUTPUT_PATH),
  }, null, 2));
}
