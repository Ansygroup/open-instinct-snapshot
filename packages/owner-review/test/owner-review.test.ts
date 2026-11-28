import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, it } from "vitest";
import { OwnerPolicyStore } from "@open-instinct/owner-policy";
import { OutcomeLedger } from "@open-instinct/outcome-ledger";
import { reviewOwnerScopedPaths } from "../src/index.js";

const repo = fileURLToPath(new URL("../../../", import.meta.url));
const scopeFile = "packages/owner-review/fixtures/security-review/scope.json";
const allowedPath = "packages/owner-review/fixtures/security-review/weak-query.ts";

function fixturePolicy(nowMs = 10_000) {
  const policy = new OwnerPolicyStore({ nowMs: () => nowMs });
  policy.addScopedRule({
    ruleId: "fixture-owner-path-review",
    label: "Fixture review scope only",
    effect: "allow_autonomous",
    scope: { toolName: "owner-path-review", action: "read", principalId: "owner-fixture", targetPrefix: allowedPath },
    expiresAtMs: nowMs + 60_000,
    actor: "owner-fixture",
  });
  return policy;
}

it("reviews only explicitly scoped owner paths and records severity, redacted evidence, fixes, and a ledger entry", () => {
  const ownerPolicy = fixturePolicy();
  const ledger = new OutcomeLedger({ nowMs: () => 10_000, ownerPolicy });
  const report = reviewOwnerScopedPaths({ repositoryRoot: repo, scopeFile, expectedOwnerId: "owner-fixture", ownerPolicy, ledger, atMs: 10_000 });
  expect(report.scannedFiles).toEqual([allowedPath]);
  expect(report.findings).toHaveLength(1);
  expect(report.findings[0]).toMatchObject({
    severity: "high",
    title: "SQL statement uses template interpolation",
    file: allowedPath,
    line: 3,
  });
  expect(report.findings[0]?.evidence).toContain("raw source text suppressed");
  expect(report.findings[0]?.evidence).not.toContain("userId");
  expect(report.findings[0]?.evidence).not.toContain("synthetic-fixture-value");
  expect(report.findings[0]?.evidence).not.toContain("api_key");
  expect(report.findings[0]?.fix).toContain("parameterized query");
  expect(report.severityCounts.high).toBe(1);
  const audit = ledger.auditRecords().find(row => "kind" in row && row.kind === report.ledgerEntry);
  expect(audit).toMatchObject({ actor: "owner-fixture", details: { scannedPaths: [allowedPath], findingCount: 1 } });
  expect(report.scannedFiles).not.toContain("packages/owner-review/fixtures/security-review/out-of-scope.txt");
});

it("fails closed without owner policy permission and does not create a ledger entry", () => {
  const ownerPolicy = new OwnerPolicyStore({ nowMs: () => 10_000 });
  const ledger = new OutcomeLedger({ nowMs: () => 10_000, ownerPolicy });
  expect(() => reviewOwnerScopedPaths({ repositoryRoot: repo, scopeFile, expectedOwnerId: "owner-fixture", ownerPolicy, ledger, atMs: 10_000 })).toThrow(/does not allow scoped read/);
  expect(ledger.auditRecords()).toEqual([]);
});

it("rejects an owner mismatch, traversal, and credential-file paths before source reads", () => {
  const ownerPolicy = fixturePolicy();
  const ledger = new OutcomeLedger({ nowMs: () => 10_000, ownerPolicy });
  expect(() => reviewOwnerScopedPaths({ repositoryRoot: repo, scopeFile, expectedOwnerId: "different-owner", ownerPolicy, ledger, atMs: 10_000 })).toThrow(/does not match/);
  expect(ledger.auditRecords()).toEqual([]);

  const temporaryRoot = mkdtempSync(join(tmpdir(), "oi-owner-review-scope-"));
  try {
    for (const unsafePath of ["../outside.ts", ".env", "secrets/private.pem"]) {
      writeFileSync(join(temporaryRoot, "scope.json"), JSON.stringify({
        format: "oi-owner-review-scope-v1", ownerId: "owner-fixture", paths: [unsafePath],
      }));
      expect(() => reviewOwnerScopedPaths({ repositoryRoot: temporaryRoot, scopeFile: "scope.json", expectedOwnerId: "owner-fixture", ownerPolicy, ledger, atMs: 10_000 })).toThrow(/Unsafe/);
    }
    expect(ledger.auditRecords()).toEqual([]);
  } finally {
    rmSync(temporaryRoot, { recursive: true, force: true });
  }
});

it("scans every vendored Strix file for the prohibited vocabulary", () => {
  const directory = join(repo, "third_party/strix");
  const files: string[] = [];
  const walk = (current: string) => {
    for (const entry of readdirSync(current, { withFileTypes: true })) {
      const path = join(current, entry.name);
      if (entry.isDirectory()) walk(path);
      else if (entry.isFile()) files.push(path);
      else throw new Error(`Unexpected non-file in vendored Strix tree: ${relative(directory, path)}`);
    }
  };
  walk(directory);
  expect(files.length).toBeGreaterThan(0);
  const prohibited = [/\bexploit\b/i, /\bpayload\b/i, /\bPoC\b/i, /\bshell\b/i, /\bsqlmap\b/i, /\bnmap\b/i, /\bbrute\s+force\b/i];
  for (const path of files) {
    const content = readFileSync(path, "utf8");
    for (const term of prohibited) expect(content, `${relative(repo, path)} contains a prohibited term`).not.toMatch(term);
  }
});

it("records a pinned disposition and source hash for every Strix tree path", () => {
  const dispositionPath = join(repo, "docs/vendor-dispositions/strix-aa66dc2.json");
  const record = JSON.parse(readFileSync(dispositionPath, "utf8")) as {
    format: string;
    repository: string;
    pinnedCommit: string;
    treeFileCount: number;
    retainedPaths: string[];
    files: { path: string; sha256: string; disposition: string }[];
  };
  expect(record).toMatchObject({
    format: "oi-vendor-path-dispositions-v1",
    repository: "https://github.com/usestrix/strix",
    pinnedCommit: "aa66dc203809235d11a3d117a9f8d524a1d741ee",
    treeFileCount: 564,
    retainedPaths: ["LICENSE"],
  });
  expect(record.files).toHaveLength(record.treeFileCount);
  expect(record.files.map(item => item.path)).toEqual([...record.files.map(item => item.path)].sort());
  expect(new Set(record.files.map(item => item.path)).size).toBe(record.treeFileCount);
  expect(record.files.every(item => /^[a-f0-9]{64}$/.test(item.sha256))).toBe(true);
  expect(record.files.filter(item => item.disposition === "retained-license").map(item => item.path)).toEqual(["LICENSE"]);
  expect(record.files.filter(item => item.disposition !== "retained-license").every(item => item.disposition === "excluded-not-retained")).toBe(true);
  const licenseRecord = record.files.find(item => item.path === "LICENSE")!;
  expect(createHash("sha256").update(readFileSync(join(repo, "third_party/strix/LICENSE"))).digest("hex")).toBe(licenseRecord.sha256);
});
