// Copyright (c) the project owner
import { createHash } from "node:crypto";
import { closeSync, constants, fstatSync, openSync, readSync, realpathSync } from "node:fs";
import { isAbsolute, relative, resolve } from "node:path";
import type { OwnerPolicyStore } from "@open-instinct/owner-policy";
import type { OutcomeLedger } from "@open-instinct/outcome-ledger";

export type ReviewSeverity = "critical" | "high" | "medium" | "low" | "info";
export interface OwnerScopeFile {
  readonly format: "oi-owner-review-scope-v1";
  readonly ownerId: string;
  readonly paths: readonly string[];
}
export interface OwnerPathFinding {
  readonly id: string;
  readonly severity: ReviewSeverity;
  readonly title: string;
  readonly file: string;
  readonly line: number;
  readonly evidence: string;
  readonly fix: string;
}
export interface OwnerPathReviewReport {
  readonly scopeFile: string;
  readonly ownerId: string;
  readonly scannedFiles: readonly string[];
  readonly findings: readonly OwnerPathFinding[];
  readonly severityCounts: Readonly<Record<ReviewSeverity, number>>;
  readonly ledgerEntry: "owner_path_security_review.completed";
}

const MAX_SCOPE_BYTES = 16 * 1024;
const MAX_FILE_BYTES = 256 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;
const MAX_PATHS = 50;
const BLOCKED_SEGMENTS = new Set([".git", "node_modules", "third_party", "dist", "build", "coverage", ".cache"]);
const SQL_INTERPOLATION = /\b(?:SELECT|UPDATE|DELETE|INSERT)\b[^\n;]{0,240}\$\{[^}]+\}/i;
const SEVERITIES: readonly ReviewSeverity[] = ["critical", "high", "medium", "low", "info"];

function plainRecord(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.getPrototypeOf(value) !== Object.prototype) throw new TypeError(`Invalid ${label}`);
  return value as Record<string, unknown>;
}
function within(root: string, target: string): boolean {
  const rel = relative(root, target);
  return rel !== "" && rel !== ".." && !rel.startsWith(`..${process.platform === "win32" ? "\\" : "/"}`) && !isAbsolute(rel);
}
function assertSafeRelativePath(value: unknown, label: string): string {
  if (typeof value !== "string" || !value || value.length > 500 || value.includes("\\") || value.includes("\0") || isAbsolute(value)) {
    throw new TypeError(`Invalid ${label}`);
  }
  const segments = value.split("/");
  const sensitiveFile = /^(?:\.env(?:\..*)?|id_rsa|id_ed25519|credentials(?:\..*)?|secrets(?:\..*)?|.*\.(?:pem|key|p12|pfx|jks|keystore))$/i;
  if (segments.some(segment => !/^[A-Za-z0-9._-]+$/.test(segment) || segment === "." || segment === ".." || BLOCKED_SEGMENTS.has(segment) || sensitiveFile.test(segment))) {
    throw new TypeError(`Unsafe ${label}`);
  }
  return value;
}
function readRegularFile(filePath: string, maxBytes: number): Buffer {
  const flags = constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK;
  const fd = openSync(filePath, flags);
  try {
    const stats = fstatSync(fd);
    if (!stats.isFile() || stats.nlink !== 1 || stats.size < 0 || stats.size > maxBytes) throw new Error("Scoped file is not a singly linked regular file or exceeds its size limit");
    const buffer = Buffer.allocUnsafe(maxBytes + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const count = readSync(fd, buffer, offset, Math.min(8_192, buffer.length - offset), null);
      if (count === 0) break;
      offset += count;
      if (offset > maxBytes) throw new Error("Scoped file exceeds its size limit");
    }
    return buffer.subarray(0, offset);
  } finally {
    closeSync(fd);
  }
}
function localPath(root: string, relativePath: string): string {
  const candidate = resolve(root, relativePath);
  if (!within(root, candidate)) throw new Error("Scope path escaped repository root");
  const real = realpathSync(candidate);
  if (real !== candidate || !within(root, real)) throw new Error("Symlinked review path is not allowed");
  return candidate;
}
function parseScope(bytes: Buffer, expectedOwnerId: string): OwnerScopeFile {
  const decoded = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  const raw = plainRecord(JSON.parse(decoded), "scope file");
  const keys = Object.keys(raw).sort();
  if (keys.join(",") !== "format,ownerId,paths" || raw.format !== "oi-owner-review-scope-v1") throw new Error("Unsupported owner review scope format");
  if (typeof raw.ownerId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(raw.ownerId) || raw.ownerId !== expectedOwnerId) {
    throw new Error("Scope owner does not match the expected owner");
  }
  if (!Array.isArray(raw.paths) || raw.paths.length < 1 || raw.paths.length > MAX_PATHS) throw new Error("Invalid scoped path list");
  const paths = raw.paths.map(path => assertSafeRelativePath(path, "scoped repository path"));
  if (new Set(paths).size !== paths.length) throw new Error("Duplicate scoped repository path");
  return Object.freeze({ format: "oi-owner-review-scope-v1", ownerId: raw.ownerId, paths: Object.freeze(paths) });
}
function findingsFor(file: string, source: string): OwnerPathFinding[] {
  const findings: OwnerPathFinding[] = [];
  const lines = source.split(/\r?\n/);
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index]!;
    if (SQL_INTERPOLATION.test(line)) {
      findings.push(Object.freeze({
        id: `sql-interpolation-${index + 1}`,
        severity: "high",
        title: "SQL statement uses template interpolation",
        file,
        line: index + 1,
        evidence: `${/\b(?:SELECT|UPDATE|DELETE|INSERT)\b/i.exec(line)?.[0].toUpperCase() ?? "SQL-like"} statement includes template interpolation; raw source text suppressed to avoid exposing literals.`,
        fix: "Bind the value through a parameterized query; add fake tests for quotes, delimiters, and empty input.",
      }));
    }
  }
  return findings;
}

/**
 * Read only files explicitly named in an owner scope file. A matching owner-policy allow rule is
 * required for every path. This function performs static local reads only and records redacted ledger evidence.
 */
export function reviewOwnerScopedPaths(input: {
  readonly repositoryRoot: string;
  readonly scopeFile: string;
  readonly expectedOwnerId: string;
  readonly ownerPolicy: OwnerPolicyStore;
  readonly ledger: OutcomeLedger;
  readonly atMs?: number;
}): OwnerPathReviewReport {
  const root = realpathSync(input.repositoryRoot);
  const expectedOwnerId = input.expectedOwnerId;
  if (typeof expectedOwnerId !== "string" || !/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/.test(expectedOwnerId)) throw new TypeError("Invalid expected owner ID");
  const scopeRelative = assertSafeRelativePath(input.scopeFile, "scope file path");
  const scopeAbsolute = localPath(root, scopeRelative);
  const scopeBytes = readRegularFile(scopeAbsolute, MAX_SCOPE_BYTES);
  const scope = parseScope(scopeBytes, expectedOwnerId);
  const authorized = scope.paths.map(path => {
    const absolute = localPath(root, path);
    const decision = input.ownerPolicy.evaluate({
      toolName: "owner-path-review",
      action: "read",
      principalId: scope.ownerId,
      target: path,
      subsystemDefault: "require_approval",
    });
    if (decision.effect !== "allow_autonomous") throw new Error(`Owner policy does not allow scoped read '${path}' (${decision.effect})`);
    return { path, absolute };
  });
  let totalBytes = 0;
  const findings: OwnerPathFinding[] = [];
  for (const item of authorized) {
    const bytes = readRegularFile(item.absolute, MAX_FILE_BYTES);
    totalBytes += bytes.byteLength;
    if (totalBytes > MAX_TOTAL_BYTES) throw new Error("Owner review scope exceeds its total size limit");
    const source = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    findings.push(...findingsFor(item.path, source));
  }
  const severityCounts = Object.fromEntries(SEVERITIES.map(severity => [severity, findings.filter(row => row.severity === severity).length])) as Record<ReviewSeverity, number>;
  const ledgerAtMs = input.atMs ?? Date.now();
  if (!Number.isSafeInteger(ledgerAtMs) || ledgerAtMs < 0) throw new TypeError("Invalid review timestamp");
  input.ledger.recordAudit({
    kind: "owner_path_security_review.completed",
    atMs: ledgerAtMs,
    actor: scope.ownerId,
    details: {
      scopeFile: scopeRelative,
      scopeSha256: createHash("sha256").update(scopeBytes).digest("hex"),
      scannedPaths: authorized.map(item => item.path),
      findingCount: findings.length,
      severityCounts,
    },
  });
  return Object.freeze({
    scopeFile: scopeRelative,
    ownerId: scope.ownerId,
    scannedFiles: Object.freeze(authorized.map(item => item.path)),
    findings: Object.freeze(findings),
    severityCounts: Object.freeze(severityCounts),
    ledgerEntry: "owner_path_security_review.completed",
  });
}
