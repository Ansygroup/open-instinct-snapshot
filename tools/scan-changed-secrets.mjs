#!/usr/bin/env node
// Copyright (c) the project owner
// Small pattern-based heuristic for changed text files. This is NOT Gitleaks.
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const PLACEHOLDER = /^(?:\$\{[^}]+\}|<[^>]+>|\[REDACTED\]|(?:fake|dummy|placeholder|redacted|example|sample|fixture|test)(?:[-_:/\.\s]|$)|your[_ -]?(?:key|token|secret)(?:[-_:/\.\s]|$)|change[_ -]?me(?:[-_:/\.\s]|$)|(?:sk|rk)[_-](?:test|example|fake|dummy|placeholder)[_-])/i;
const DETECTORS = Object.freeze([
  { id: "private-key-marker", pattern: /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/g },
  { id: "aws-access-key-id", pattern: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g },
  { id: "github-token", pattern: /\b(?:gh[pousr]_[A-Za-z0-9]{30,255}|github_pat_[A-Za-z0-9_]{50,255})\b/g },
  { id: "google-api-key", pattern: /\bAIza[0-9A-Za-z_-]{35}\b/g },
  { id: "stripe-live-secret", pattern: /\b(?:sk|rk)_(?:live|prod)_[A-Za-z0-9]{16,}\b/g },
  { id: "llm-api-key", pattern: /\bsk-(?:proj-|ant-)?[A-Za-z0-9_-]{24,}\b/g },
  { id: "credential-assignment", pattern: /\b(?:api[_-]?(?:key|token)|client[_-]?secret|access[_-]?token|refresh[_-]?token|password|passwd)\b\s*[:=]\s*["'`]([A-Za-z0-9/+_.=-]{20,})["'`]/gi, valueGroup: 1 },
]);

function git(args, { encoding = "utf8", maxBuffer = 2 * 1024 * 1024 } = {}) {
  const result = spawnSync("git", args, { cwd: repo, encoding, maxBuffer });
  if (result.error) throw new Error(`git ${args[0]} could not start: ${result.error.message}`);
  if (result.status !== 0) throw new Error(`git ${args.join(" ")} failed (${result.status ?? result.signal})`);
  return result.stdout;
}

function validateBaseRef(value) {
  if (typeof value !== "string" || !/^[A-Za-z0-9._/-]+$/.test(value) || value.includes("..")) {
    throw new TypeError("Base must be a local branch or commit name using letters, digits, dot, underscore, slash, and hyphen");
  }
  const symbolic = git(["rev-parse", "--symbolic-full-name", "--verify", "--end-of-options", value]).trim();
  if (symbolic.startsWith("refs/remotes/")) throw new TypeError("Remote-tracking refs are not accepted as scan bases");
  return git(["rev-parse", "--verify", "--end-of-options", `${value}^{commit}`]).trim();
}

/** Return rule IDs and line numbers only; never return the matching credential text. */
export function findCredentialPatternMatches(text) {
  const findings = [];
  const lines = String(text).split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    for (const detector of DETECTORS) {
      detector.pattern.lastIndex = 0;
      for (const match of line.matchAll(detector.pattern)) {
        const candidate = detector.valueGroup ? match[detector.valueGroup] : match[0];
        if (candidate && PLACEHOLDER.test(candidate)) continue;
        findings.push(Object.freeze({ rule: detector.id, line: index + 1 }));
      }
    }
  }
  const seen = new Set();
  return Object.freeze(findings.filter((finding) => {
    const key = `${finding.rule}:${finding.line}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }));
}

function scanCommittedChanges(baseRef) {
  const base = validateBaseRef(baseRef);
  const head = git(["rev-parse", "HEAD"]).trim();
  const ancestor = spawnSync("git", ["merge-base", "--is-ancestor", base, head], { cwd: repo, stdio: "ignore" });
  if (ancestor.status !== 0) throw new Error(`Scan base ${baseRef} is not an ancestor of HEAD`);
  const changedBytes = git(["diff", "--name-only", "--diff-filter=ACMRTUXB", "-z", `${base}..${head}`], { encoding: null });
  const paths = changedBytes.toString("utf8").split("\0").filter(Boolean);
  const findings = [];
  const unreadable = [];
  let textFiles = 0;
  let binarySkipped = 0;

  for (const file of paths) {
    const result = spawnSync("git", ["show", `${head}:${file}`], { cwd: repo, encoding: null, maxBuffer: 2 * 1024 * 1024 });
    if (result.error || result.status !== 0 || !Buffer.isBuffer(result.stdout)) {
      unreadable.push(file);
      continue;
    }
    const bytes = result.stdout;
    if (bytes.includes(0)) { binarySkipped++; continue; }
    let contents;
    try { contents = new TextDecoder("utf-8", { fatal: true }).decode(bytes); }
    catch { unreadable.push(file); continue; }
    textFiles++;
    for (const match of findCredentialPatternMatches(contents)) findings.push({ file, ...match });
  }
  return { baseRef, base, head, paths, textFiles, binarySkipped, unreadable, findings };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    const args = process.argv.slice(2);
    let base = "super/round-20";
    if (args.length) {
      if (args.length !== 2 || args[0] !== "--base") throw new TypeError("Usage: node tools/scan-changed-secrets.mjs [--base LOCAL_REF]");
      base = args[1];
    }
    const result = scanCommittedChanges(base);
    console.log(`Pattern scan (NOT Gitleaks): base=${result.baseRef} head=${result.head}; text files=${result.textFiles}; binary files skipped=${result.binarySkipped}; heuristic rules=${DETECTORS.length}.`);
    if (result.unreadable.length) {
      for (const file of result.unreadable) console.error(`Unscanned/unreadable file: ${file}`);
      console.error("Scan incomplete: at least one changed file could not be inspected.");
      process.exitCode = 2;
    }
    if (result.findings.length) {
      for (const finding of result.findings) console.error(`Potential credential pattern: ${finding.file}:${finding.line} [${finding.rule}]`);
      console.error("Matching text is intentionally withheld from output. Review findings manually; this is a heuristic, not a full secret scanner.");
      process.exitCode = 1;
    } else if (!result.unreadable.length) {
      console.log("No configured patterns matched changed text files. This does not prove the absence of secrets.");
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : "Secret-pattern scan failed");
    process.exitCode = 2;
  }
}
