#!/usr/bin/env node
// Copyright (c) the project owner

import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SPLIT_PATH = path.join(ROOT, "bench", "memory-retrieval-round36-split.json");
const REQUIRED_ROUNDS = [32, 34, 35];

function sha256(bytes) {
  return crypto.createHash("sha256").update(bytes).digest("hex");
}

function queryRef(query, index) {
  return typeof query.id === "string" && query.id.length > 0 ? query.id : `index:${index}`;
}

function summarize(rows) {
  const positives = rows.filter(query => query.expectedKey !== null).length;
  return {
    queries: rows.length,
    positives,
    negatives: rows.length - positives,
    byStratum: Object.fromEntries(
      [...rows.reduce((counts, query) => {
        const polarity = query.expectedKey === null ? "negative" : "positive";
        const kind = query.challenge ?? query.kind ?? "untyped";
        const stratum = `${polarity}|${kind}`;
        counts.set(stratum, (counts.get(stratum) ?? 0) + 1);
        return counts;
      }, new Map()).entries()].sort(([left], [right]) => left.localeCompare(right)),
    ),
  };
}

/** Fixture-only verifier. It never builds a MemoryStore, queries a scorer, or reads result baselines. */
export function verifyRound36Split(splitPath = SPLIT_PATH) {
  const split = JSON.parse(fs.readFileSync(splitPath, "utf8"));
  if (split.version !== 1 || split.name !== "round36-synthetic-retrieval-tuning-validation-split" ||
      !Array.isArray(split.sources) || split.sources.length !== REQUIRED_ROUNDS.length) {
    throw new TypeError("Invalid Round 36 split manifest");
  }
  const actualRounds = split.sources.map(source => source.round);
  if (JSON.stringify(actualRounds) !== JSON.stringify(REQUIRED_ROUNDS)) {
    throw new Error(`Round 36 split must cover rounds ${REQUIRED_ROUNDS.join(", ")}`);
  }

  const summaries = [];
  for (const source of split.sources) {
    const fixturePath = path.resolve(ROOT, source.fixturePath);
    if (!fixturePath.startsWith(`${ROOT}${path.sep}`)) throw new Error("Fixture path escapes repository root");
    const bytes = fs.readFileSync(fixturePath);
    if (sha256(bytes) !== source.fixtureSha256) throw new Error(`Round ${source.round} source fixture hash changed`);
    const fixture = JSON.parse(bytes.toString("utf8"));
    const queries = fixture.queries;
    if (!Array.isArray(queries) || !Array.isArray(source.tuningRefs) || !Array.isArray(source.validationRefs)) {
      throw new TypeError(`Round ${source.round} split is missing query references`);
    }

    const byRef = new Map(queries.map((query, index) => [queryRef(query, index), { query, index }]));
    if (byRef.size !== queries.length) throw new Error(`Round ${source.round} contains duplicate query references`);
    const tuningSet = new Set(source.tuningRefs);
    const validationSet = new Set(source.validationRefs);
    if (tuningSet.size !== source.tuningRefs.length || validationSet.size !== source.validationRefs.length) {
      throw new Error(`Round ${source.round} split repeats a query reference`);
    }
    for (const ref of tuningSet) if (!byRef.has(ref)) throw new Error(`Round ${source.round} tuning reference not found: ${ref}`);
    for (const ref of validationSet) if (!byRef.has(ref)) throw new Error(`Round ${source.round} validation reference not found: ${ref}`);
    for (const ref of tuningSet) if (validationSet.has(ref)) throw new Error(`Round ${source.round} query leaks across splits: ${ref}`);
    if (tuningSet.size + validationSet.size !== queries.length) throw new Error(`Round ${source.round} split does not cover every query`);
    for (const ref of byRef.keys()) if (!tuningSet.has(ref) && !validationSet.has(ref)) throw new Error(`Round ${source.round} query is unassigned: ${ref}`);

    const tuning = source.tuningRefs.map(ref => byRef.get(ref).query);
    const validation = source.validationRefs.map(ref => byRef.get(ref).query);
    const tuneSummary = summarize(tuning);
    const validationSummary = summarize(validation);
    if (tuneSummary.queries !== validationSummary.queries ||
        tuneSummary.positives !== validationSummary.positives ||
        tuneSummary.negatives !== validationSummary.negatives ||
        JSON.stringify(tuneSummary.byStratum) !== JSON.stringify(validationSummary.byStratum)) {
      throw new Error(`Round ${source.round} tuning and validation halves are not balanced by polarity and challenge/kind`);
    }

    // Repeated positive targets must remain entirely on one side of the split.
    const targetSide = new Map();
    for (const [side, rows] of [["tuning", tuning], ["validation", validation]]) {
      for (const query of rows) {
        if (query.expectedKey === null) continue;
        const prior = targetSide.get(query.expectedKey);
        if (prior && prior !== side) throw new Error(`Round ${source.round} target leaks across split halves: ${query.expectedKey}`);
        targetSide.set(query.expectedKey, side);
      }
    }

    summaries.push({ round: source.round, fixturePath: source.fixturePath, fixtureSha256: source.fixtureSha256,
      tuning: tuneSummary, validation: validationSummary });
  }
  return { splitPath: path.relative(ROOT, splitPath), summaries };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify(verifyRound36Split(), null, 2));
}
