#!/usr/bin/env node
// Copyright (c) the project owner

import fs from "node:fs";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import {
  buildSyntheticMemoryStore,
  evaluateSyntheticRetrievalArmWithNegatives,
  loadSyntheticRetrievalFixture,
  roundMetric,
} from "./memory-retrieval-evaluation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_PATH = path.join(ROOT, "bench", "memory-retrieval-round35-hard-challenge.json");
const PRIOR_FIXTURES = [
  "bench/memory-retrieval-fixtures.json",
  "bench/skill-trigger-selection-round29-fixtures.json",
  "bench/memory-retrieval-round30-fixtures.json",
  "bench/memory-retrieval-round31-heldout.json",
  "bench/memory-retrieval-round32-heldout.json",
  "bench/memory-retrieval-round34-heldout.json",
];
const REQUIRED_CHALLENGES = ["long_query", "typo", "mixed_topic", "near_duplicate"];

function git(...args) {
  return execFileSync("git", args, { cwd: ROOT, encoding: "utf8" }).trim();
}

function countWords(text) {
  return text.trim().split(/\s+/).filter(Boolean).length;
}

/** Checks only fixture shape, freeze state, and exact reuse; does not call MemoryStore.query. */
export function verifyRound35FixtureIntegrity(fixturePath = FIXTURE_PATH) {
  const fixture = loadSyntheticRetrievalFixture(fixturePath);
  if (fixture.heldOut !== true || typeof fixture.freezeNote !== "string" || !fixture.freezeNote.trim()) {
    throw new Error("Round 35 challenge fixture must declare frozen, held-out status and limits");
  }
  const positives = fixture.queries.filter(query => query.expectedKey !== null);
  const negatives = fixture.queries.filter(query => query.expectedKey === null);
  if (fixture.facts.length !== 24 || positives.length !== 24 || negatives.length !== 12) {
    throw new Error(`Expected 24 facts, 24 positive queries and 12 negatives; got ${fixture.facts.length}, ${positives.length}, ${negatives.length}`);
  }
  if (positives.some(query => query.kind !== "paraphrase") || negatives.some(query => query.kind !== "negative")) {
    throw new Error("Positive paraphrases and explicit no-answer cases must be labeled separately");
  }

  const factKeys = fixture.facts.map(fact => fact.key);
  const queryTexts = fixture.queries.map(query => query.text);
  const queryIds = fixture.queries.map(query => query.id);
  if (new Set(factKeys).size !== factKeys.length || new Set(queryTexts).size !== queryTexts.length ||
      new Set(queryIds).size !== queryIds.length) {
    throw new Error("Round 35 fact keys, query strings and case IDs must be unique");
  }

  for (const challenge of REQUIRED_CHALLENGES) {
    const cases = positives.filter(query => query.challenge === challenge);
    if (cases.length !== 6) throw new Error(`Expected six positive ${challenge} cases, found ${cases.length}`);
  }
  for (const query of positives.filter(row => row.challenge === "long_query")) {
    if (countWords(query.text) < 25) throw new Error(`${query.id} is not a long query (fewer than 25 words)`);
  }
  for (const query of positives.filter(row => row.challenge === "typo")) {
    if (!Array.isArray(query.intentionalTypos) || query.intentionalTypos.length === 0 ||
        query.intentionalTypos.some(typo => !query.text.toLowerCase().includes(typo.toLowerCase()))) {
      throw new Error(`${query.id} does not contain its declared intentional typo(s)`);
    }
  }

  const factByKey = new Map(fixture.facts.map(fact => [fact.key, fact]));
  for (const query of positives.filter(row => row.challenge === "mixed_topic")) {
    const distractor = factByKey.get(query.distractorKey);
    if (!distractor || distractor.key === query.expectedKey) throw new Error(`${query.id} must name a distinct in-fixture distractor fact`);
    const distractorTerms = [distractor.key.replace(/_/g, " "), ...(distractor.tags ?? [])]
      .join(" ").toLowerCase().split(/[^a-z0-9]+/).filter(term => term.length >= 4);
    if (!distractorTerms.some(term => query.text.toLowerCase().includes(term))) {
      throw new Error(`${query.id} does not textually include its declared distractor topic`);
    }
  }
  for (const query of positives.filter(row => row.challenge === "near_duplicate")) {
    if (!factByKey.has(query.contrastKey) || query.contrastKey === query.expectedKey) {
      throw new Error(`${query.id} must contrast its expected fact with a distinct stored fact`);
    }
  }
  for (const query of negatives) {
    if (query.challenge !== "hard_negative") throw new Error(`${query.id} must be an explicit hard negative`);
  }

  const previous = PRIOR_FIXTURES.map(relativePath => {
    const fullPath = path.join(ROOT, relativePath);
    if (!fs.existsSync(fullPath)) throw new Error(`Missing independence reference fixture: ${relativePath}`);
    return JSON.parse(fs.readFileSync(fullPath, "utf8"));
  });
  const earlierKeys = new Set(previous.flatMap(row => (row.facts ?? []).map(fact => fact.key)));
  const earlierQueries = new Set(previous.flatMap(row => (row.queries ?? []).map(query => query.text)));
  const earlierValues = new Set(previous.flatMap(row => (row.facts ?? []).map(fact => fact.value.trim().toLowerCase())));
  const earlierTags = new Set(previous.flatMap(row => [
    ...(row.facts ?? []).flatMap(fact => fact.tags ?? []),
    ...(row.cases ?? []).flatMap(rowCase => (rowCase.claimants ?? []).flatMap(claimant => claimant.tags ?? [])),
  ]).map(tag => tag.toLowerCase()));
  const keyOverlap = factKeys.filter(key => earlierKeys.has(key));
  const queryOverlap = queryTexts.filter(text => earlierQueries.has(text));
  const valueOverlap = fixture.facts.filter(fact => earlierValues.has(fact.value.trim().toLowerCase())).map(fact => fact.key);
  const tagOverlap = [...new Set(fixture.facts.flatMap(fact => fact.tags ?? []).map(tag => tag.toLowerCase()))]
    .filter(tag => earlierTags.has(tag));
  if (keyOverlap.length || queryOverlap.length || valueOverlap.length || tagOverlap.length) {
    throw new Error(`Round 35 reuses prior data: key=${keyOverlap.join(",")}; query=${queryOverlap.length}; value=${valueOverlap.join(",")}; tag=${tagOverlap.join(",")}`);
  }

  const fixtureRelativePath = path.relative(ROOT, fixturePath).split(path.sep).join("/");
  const freezeCommit = git("log", "-1", "--format=%H", "--", fixtureRelativePath);
  const fixtureStatus = git("status", "--porcelain", "--", fixtureRelativePath);
  if (!freezeCommit || fixtureStatus) throw new Error("Round 35 challenge fixture must be committed and unchanged before scoring");
  execFileSync("git", ["merge-base", "--is-ancestor", freezeCommit, "HEAD"], { cwd: ROOT, stdio: "ignore" });

  return {
    fixture,
    freezeCommit,
    positiveCount: positives.length,
    negativeCount: negatives.length,
    challengeCounts: Object.fromEntries(REQUIRED_CHALLENGES.map(challenge => [
      challenge,
      positives.filter(query => query.challenge === challenge).length,
    ])),
  };
}

function summarizePositive(rows) {
  return {
    recallAt1: {
      hits: rows.filter(row => row.rank === 1).length,
      total: rows.length,
      rate: roundMetric(rows.filter(row => row.rank === 1).length / rows.length),
    },
    meanReciprocalRank: roundMetric(rows.reduce((sum, row) => sum + (row.rank === null ? 0 : 1 / row.rank), 0) / rows.length),
  };
}

/** Scores once against a committed challenge fixture. The scorer and thresholds are not modified here. */
export function evaluateMemoryRetrievalRound35HardChallenge(fixturePath = FIXTURE_PATH) {
  const integrity = verifyRound35FixtureIntegrity(fixturePath);
  const { fixture } = integrity;
  const sourceCommit = git("rev-parse", "HEAD");
  const store = buildSyntheticMemoryStore(fixture);
  const scored = evaluateSyntheticRetrievalArmWithNegatives(fixture, store, "current");
  const caseResults = scored.results.map((result, index) => ({
    id: fixture.queries[index].id,
    challenge: fixture.queries[index].challenge,
    ...result,
    ...(fixture.queries[index].contrastKey ? { contrastKey: fixture.queries[index].contrastKey } : {}),
    ...(fixture.queries[index].distractorKey ? { distractorKey: fixture.queries[index].distractorKey } : {}),
  }));
  const positives = caseResults.filter(row => row.expectedKey !== null);
  const negatives = caseResults.filter(row => row.expectedKey === null);
  const positiveByChallenge = Object.fromEntries(REQUIRED_CHALLENGES.map(challenge => [
    challenge,
    summarizePositive(positives.filter(row => row.challenge === challenge)),
  ]));
  const falsePositives = negatives.filter(row => row.returnedAny).length;

  return {
    measuredAgainst: {
      implementation: "Current MemoryStore.query scoring; no Round 35 scorer change",
      sourceCommit,
      fixtureFreezeCommit: integrity.freezeCommit,
      runtime: `Node ${process.version}`,
      command: "node tools/eval-memory-retrieval-round35-hard-challenge.mjs",
      comparison: "Fixed-clock synthetic store and manually labeled cases; fixture committed before first scorer output; no live provider, network, persistence or user data.",
    },
    result: {
      fixture: fixture.name,
      fixtureVersion: fixture.version,
      heldOut: true,
      syntheticOnly: true,
      facts: fixture.facts.length,
      queries: fixture.queries.length,
      queryMix: {
        positiveParaphrases: positives.length,
        explicitNegatives: negatives.length,
        positiveChallengeCounts: integrity.challengeCounts,
      },
      baseline: {
        implementation: "Current MemoryStore.query",
        positive: summarizePositive(positives),
        positiveByChallenge,
        negative: {
          falsePositives: { hits: falsePositives, total: negatives.length, rate: roundMetric(falsePositives / negatives.length) },
          abstentions: { hits: negatives.length - falsePositives, total: negatives.length, rate: roundMetric((negatives.length - falsePositives) / negatives.length) },
        },
        results: caseResults,
      },
      retrievalChangeApplied: false,
      evaluationLimits: [
        "All cases, facts and labels are fabricated; this is not production traffic or owner memory.",
        "The fixture author and retrieval scorer are not independent, and there was no independent annotator or inter-rater review.",
        "Challenge categories are manually assigned; mixed-topic cases specify one expected primary fact and a recorded distractor.",
        "Negative false-positive rate counts any returned fact as a hit; it does not judge human relevance or answer safety.",
        "Exact key, query, fact-value and tag reuse is checked against prior checked-in fixtures; that is not a proof of statistical independence.",
      ],
      noTuning: "No retrieval rules, thresholds, fixture contents or labels were changed after the first Round 35 scorer output.",
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(evaluateMemoryRetrievalRound35HardChallenge(), null, 2));
}
