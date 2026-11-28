#!/usr/bin/env node
// Copyright (c) the project owner

/** Evaluate exact-trigger selection on bounded, synthetic local fixtures. */
import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { SKILL_REVIEW_CHECKS, SkillLifecycleCatalog } from "../packages/skill-lab/dist/index.js";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const DEFAULT_FIXTURE = path.join(ROOT, "bench", "skill-trigger-selection-round29-fixtures.json");

function rate(hits, total) {
  return total === 0 ? null : Number((hits / total).toFixed(4));
}

function selectPair(skillId, version) {
  return skillId === null ? null : { skillId, version };
}

function sameSelection(left, right) {
  return left?.skillId === right?.skillId && left?.version === right?.version;
}

function prepareClaimant(catalog, claimant) {
  const { skillId, version, tags, activatedAtMs, lastUsedAtMs, state } = claimant;
  if (!Number.isSafeInteger(activatedAtMs) || activatedAtMs < 4) throw new TypeError(`Invalid activation time: ${skillId}`);
  if (!["active", "deprecated", "retired"].includes(state)) throw new TypeError(`Invalid fixture state: ${skillId}`);
  catalog.registerDraft({
    skillId,
    version,
    title: `Synthetic ${skillId} v${version}`,
    summary: "Invented local trigger-selection fixture.",
    instructions: "Use only this synthetic record; perform no external action.",
    tags,
  }, activatedAtMs - 3);
  for (const check of SKILL_REVIEW_CHECKS) {
    catalog.setReviewCheck(skillId, version, check.id, true, activatedAtMs - 2, `Synthetic fixture: ${check.id} passed.`);
  }
  catalog.reviewSkill(skillId, version, activatedAtMs - 1);
  catalog.activateSkill(skillId, version, activatedAtMs);
  if (lastUsedAtMs !== undefined) catalog.markUsed(skillId, version, lastUsedAtMs);
  if (state === "deprecated") catalog.deprecateSkill(skillId, version, activatedAtMs + 1);
  if (state === "retired") catalog.retireSkill(skillId, version, activatedAtMs + 1);
}

function confusion(rows, field) {
  const tp = rows.filter(row => row.expected.conflict && row[field].conflict).length;
  const fp = rows.filter(row => !row.expected.conflict && row[field].conflict).length;
  const fn = rows.filter(row => row.expected.conflict && !row[field].conflict).length;
  const tn = rows.filter(row => !row.expected.conflict && !row[field].conflict).length;
  return {
    truePositives: tp,
    falsePositives: fp,
    falseNegatives: fn,
    trueNegatives: tn,
    precision: tp + fp === 0 ? null : rate(tp, tp + fp),
    recall: tp + fn === 0 ? null : rate(tp, tp + fn),
  };
}

function sourceState() {
  const git = (...args) => spawnSync("git", args, { cwd: ROOT, encoding: "utf8" });
  const commit = git("rev-parse", "HEAD");
  const branch = git("rev-parse", "--abbrev-ref", "HEAD");
  const dirty = git("status", "--porcelain");
  return {
    branch: commit.status === 0 ? branch.stdout.trim() : "unknown",
    commit: commit.status === 0 ? commit.stdout.trim() : "unknown",
    workingTreeClean: dirty.status === 0 && dirty.stdout.length === 0,
  };
}

/** Run both the declared first-match control and the compiled resolver on one fixture. */
export function evaluateSkillTriggerSelection(fixturePath = DEFAULT_FIXTURE) {
  const fixture = JSON.parse(fs.readFileSync(fixturePath, "utf8"));
  if (fixture.format !== "oi-skill-trigger-selection-round29-v1" || fixture.provider !== "local-fake-fixtures" ||
      !Array.isArray(fixture.cases) || fixture.cases.length < 1 || fixture.cases.length > 100) {
    throw new TypeError("Invalid or oversized skill trigger-selection fixture");
  }

  const rows = fixture.cases.map(testCase => {
    if (!testCase || typeof testCase.trigger !== "string" || !Number.isSafeInteger(testCase.atMs) ||
        !Array.isArray(testCase.claimants) || testCase.claimants.length > 20 || !testCase.expected) {
      throw new TypeError(`Invalid trigger-selection case: ${testCase?.id ?? "unknown"}`);
    }
    const catalog = new SkillLifecycleCatalog();
    for (const claimant of testCase.claimants) prepareClaimant(catalog, claimant);

    const normalizedTrigger = testCase.trigger.trim().toLowerCase();
    const firstActive = testCase.claimants.find(claimant => claimant.state === "active" &&
      claimant.tags.some(tag => tag.trim().toLowerCase() === normalizedTrigger));
    const baselineSelection = firstActive ? selectPair(firstActive.skillId, firstActive.version) : null;
    const resolution = catalog.resolveTrigger(testCase.trigger, testCase.atMs, testCase.versionPin);
    const resolverSelection = resolution.selection
      ? selectPair(resolution.selection.skill.skillId, resolution.selection.skill.version)
      : null;
    const expectedSelection = selectPair(testCase.expected.skillId, testCase.expected.version);
    const baseline = { selection: baselineSelection, conflict: false, correct: sameSelection(baselineSelection, expectedSelection) };
    const resolver = {
      selection: resolverSelection,
      conflict: Boolean(resolution.conflict),
      candidates: resolution.conflict?.candidates ?? (resolverSelection ? [resolverSelection] : []),
      correct: sameSelection(resolverSelection, expectedSelection) && Boolean(resolution.conflict) === testCase.expected.conflict,
    };
    return {
      id: testCase.id,
      expected: { selection: expectedSelection, conflict: testCase.expected.conflict },
      baseline,
      resolver,
    };
  });

  const expectedCount = rows.length;
  const baselineHits = rows.filter(row => row.baseline.correct).length;
  const resolverTop1Hits = rows.filter(row => sameSelection(row.resolver.selection, row.expected.selection)).length;
  const resolverHits = rows.filter(row => row.resolver.correct).length;
  return {
    measuredAgainst: { ...sourceState(), runtime: `Node ${process.version}`, command: "node tools/eval-skill-trigger-selection.mjs" },
    fixture: {
      name: fixture.name,
      format: fixture.format,
      cases: rows.length,
      claimants: fixture.cases.reduce((sum, row) => sum + row.claimants.length, 0),
      control: fixture.control,
    },
    metrics: {
      firstMatchControl: {
        top1Accuracy: { hits: baselineHits, total: expectedCount, rate: rate(baselineHits, expectedCount) },
        conflictDetection: confusion(rows, "baseline"),
      },
      currentResolver: {
        top1Accuracy: { hits: resolverTop1Hits, total: expectedCount, rate: rate(resolverTop1Hits, expectedCount) },
        combinedTop1AndConflictAccuracy: { hits: resolverHits, total: expectedCount, rate: rate(resolverHits, expectedCount) },
        conflictDetection: confusion(rows, "resolver"),
      },
    },
    results: rows,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = evaluateSkillTriggerSelection();
  console.log(JSON.stringify(result, null, 2));
  if (result.metrics.currentResolver.combinedTop1AndConflictAccuracy.hits !== result.metrics.currentResolver.combinedTop1AndConflictAccuracy.total) {
    process.exitCode = 1;
  }
}
