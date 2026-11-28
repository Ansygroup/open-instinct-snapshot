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
} from "./memory-retrieval-evaluation.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_PATH = path.join(ROOT, "bench", "memory-retrieval-round34-heldout.json");
const PRIOR_FIXTURES = [
  "bench/memory-retrieval-fixtures.json",
  "bench/skill-trigger-selection-round29-fixtures.json",
  "bench/memory-retrieval-round30-fixtures.json",
  "bench/memory-retrieval-round31-heldout.json",
  "bench/memory-retrieval-round32-heldout.json",
];

function verifyFrozenIndependentFixture(fixturePath) {
  const fixture = loadSyntheticRetrievalFixture(fixturePath);
  if (fixture.heldOut !== true || typeof fixture.freezeNote !== "string" || !fixture.freezeNote.trim()) {
    throw new Error("Round 34 fixture must identify its frozen, held-out status");
  }
  const positives = fixture.queries.filter(query => query.expectedKey !== null);
  const negatives = fixture.queries.filter(query => query.expectedKey === null);
  if (positives.length < 20 || negatives.length < 10) {
    throw new Error(`Round 34 requires at least 20 positive and 10 negative cases; got ${positives.length} and ${negatives.length}`);
  }
  if (positives.some(query => query.kind !== "paraphrase") || negatives.some(query => query.kind !== "negative")) {
    throw new Error("Round 34 labels must keep paraphrases positive and explicit no-answer cases negative");
  }
  const factKeys = fixture.facts.map(fact => fact.key);
  const queryTexts = fixture.queries.map(query => query.text);
  if (new Set(factKeys).size !== factKeys.length || new Set(queryTexts).size !== queryTexts.length) {
    throw new Error("Round 34 fact keys and query strings must be unique");
  }

  const previous = PRIOR_FIXTURES.map(relativePath => {
    const fullPath = path.join(ROOT, relativePath);
    if (!fs.existsSync(fullPath)) throw new Error(`Missing independence reference fixture: ${relativePath}`);
    return JSON.parse(fs.readFileSync(fullPath, "utf8"));
  });
  const earlierKeys = new Set(previous.flatMap(row => (row.facts ?? []).map(fact => fact.key)));
  const earlierQueries = new Set(previous.flatMap(row => (row.queries ?? []).map(query => query.text)));
  const earlierTags = new Set(previous.flatMap(row => [
    ...(row.facts ?? []).flatMap(fact => fact.tags ?? []),
    ...(row.cases ?? []).flatMap(rowCase => (rowCase.claimants ?? []).flatMap(claimant => claimant.tags ?? [])),
  ]).map(tag => tag.toLowerCase()));
  const keyOverlap = factKeys.filter(key => earlierKeys.has(key));
  const queryOverlap = queryTexts.filter(text => earlierQueries.has(text));
  const tagOverlap = [...new Set(fixture.facts.flatMap(fact => fact.tags ?? []).map(tag => tag.toLowerCase()))]
    .filter(tag => earlierTags.has(tag));
  if (keyOverlap.length || queryOverlap.length || tagOverlap.length) {
    throw new Error(`Round 34 is not independent: key overlap=${keyOverlap.join(",")}; query overlap=${queryOverlap.length}; tag overlap=${tagOverlap.join(",")}`);
  }
  return { fixture, positiveCount: positives.length, negativeCount: negatives.length };
}

/** Scores only after asserting that the independent fixture has already been frozen in Git. */
export function evaluateMemoryRetrievalRound34Heldout(fixturePath = FIXTURE_PATH) {
  const { fixture, positiveCount, negativeCount } = verifyFrozenIndependentFixture(fixturePath);
  const sourceCommit = execFileSync("git", ["rev-parse", "HEAD"], { cwd: ROOT, encoding: "utf8" }).trim();
  const fixtureRelativePath = path.relative(ROOT, fixturePath).split(path.sep).join("/");
  const freezeCommit = execFileSync("git", ["log", "-1", "--format=%H", "--", fixtureRelativePath], { cwd: ROOT, encoding: "utf8" }).trim();
  const fixtureStatus = execFileSync("git", ["status", "--porcelain", "--", fixtureRelativePath], { cwd: ROOT, encoding: "utf8" }).trim();
  if (!freezeCommit || fixtureStatus) {
    throw new Error("Round 34 fixture must be committed and unchanged before retrieval scoring");
  }

  const store = buildSyntheticMemoryStore(fixture);
  const baseline = evaluateSyntheticRetrievalArmWithNegatives(fixture, store, "current");
  return {
    measuredAgainst: {
      implementation: "Current MemoryStore.query scoring before any Round 34 retrieval change",
      sourceCommit,
      fixtureFreezeCommit: freezeCommit,
      runtime: `Node ${process.version}`,
      command: "node tools/eval-memory-retrieval-round34-heldout.mjs",
      comparison: "One fixed-clock synthetic store and the frozen Round 34 labels; baseline captured before any Round 34 retrieval change. No network, persistence or live-provider I/O.",
    },
    result: {
      fixture: fixture.name,
      fixtureVersion: fixture.version,
      heldOut: true,
      syntheticOnly: true,
      facts: fixture.facts.length,
      queries: fixture.queries.length,
      queryMix: { positiveParaphrases: positiveCount, explicitNegatives: negativeCount },
      baseline: { implementation: "Current MemoryStore.query", ...baseline },
      retrievalChangeApplied: false,
      evaluationLimits: [
        "This manually authored synthetic set is a small diagnostic, not a representative sample of owner memory or production traffic.",
        "There was no independent annotator or inter-rater agreement check for the positive paraphrases or no-answer labels.",
        "The measurement covers lexical retrieval over one synthetic store; it does not measure end-to-end agent answers, extraction, semantic models or live services.",
        "Negative false-positive rate counts any returned fact as a hit and does not judge whether a human could safely recognize it as irrelevant.",
        "The integrity check confirms unique cases and no exact key, query-string or tag reuse from the prior checked-in memory fixtures; it is not a formal statistical independence proof.",
      ],
      noTuning: "The fixture was committed before this baseline was scored. No retrieval rule, threshold, query, fact or label was changed in response to the result.",
    },
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(evaluateMemoryRetrievalRound34Heldout(), null, 2));
}
