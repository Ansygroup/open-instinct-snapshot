#!/usr/bin/env node
// Copyright (c) the project owner
// Pattern-based privacy guard for test, fixture and documentation text.
// It is intentionally value-blind: findings contain rule IDs and locations only.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { findCredentialPatternMatches } from "./scan-changed-secrets.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SKIP_DIRECTORIES = new Set([
  ".git", "node_modules", "dist", "build", "coverage", "out", "target", ".next", ".cache", ".turbo",
]);
const DOCUMENT_EXTENSION = /\.(?:md|markdown|mdx|rst|adoc|html|txt)$/i;
const EMAIL_PATTERN = /(?<![A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}(?![A-Z0-9.-])/ig;
const NANP_PHONE_PATTERN = /(?<![A-Z0-9])(?:\+\s?1[ .()-]*)?(?:\(\d{3}\)|\d{3})[ .-]+\d{3}[ .-]+\d{4}(?![A-Z0-9])/g;
const INTERNATIONAL_FORMATTED_PHONE_PATTERN = /(?<![A-Z0-9])\+\s?\d{1,3}(?:[ .()-]+\d{1,4}){2,4}(?![A-Z0-9])/g;
const E164_PHONE_PATTERN = /(?<![A-Z0-9])\+\d{10,15}(?![A-Z0-9])/g;
const IDENTITY_FIELD_PATTERN = /(["'`])?(displayName|display_name|fullName|full_name|personName|person_name|contactName|contact_name|ownerName|owner_name|userName|user_name|customerName|customer_name|firstName|first_name|lastName|last_name)\1?\s*:\s*(["'`])([^"'`\r\n]{1,100})\3/g;
const SYNTHETIC_NAME_PREFIX = /^(?:synthetic|test|fixture|fake|sample|example|placeholder|redacted|unknown|anonymous|demo)\b/i;

function normalizeRelative(filePath) {
  return filePath.split(path.sep).join("/");
}

function isTestFixturePath(relativePath) {
  const parts = relativePath.split("/");
  const base = parts.at(-1) ?? "";
  return parts.some(part => /^(?:test|tests|__tests__|fixture|fixtures)$/i.test(part)) ||
    /(?:^|[.-])(?:test|spec)(?:[.-]|$)/i.test(base) || /fixture/i.test(base);
}

function isInScope(relativePath) {
  const documentationPath = relativePath.split("/").some(part => /^(?:docs|documentation)$/i.test(part));
  return isTestFixturePath(relativePath) || documentationPath || DOCUMENT_EXTENSION.test(path.basename(relativePath));
}

export function collectPrivacyTargets(root = ROOT) {
  const files = [];
  function walk(directory) {
    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
      if (entry.isDirectory() && SKIP_DIRECTORIES.has(entry.name)) continue;
      const absolutePath = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        walk(absolutePath);
      } else if (entry.isFile()) {
        const relativePath = normalizeRelative(path.relative(root, absolutePath));
        if (isInScope(relativePath)) files.push(relativePath);
      }
    }
  }
  walk(root);
  return files.sort();
}

function isReservedExampleDomain(domain) {
  const normalized = domain.toLowerCase().replace(/\.$/, "");
  const labels = normalized.split(".");
  return labels.some(label => ["example", "test", "invalid", "localhost", "local"].includes(label));
}

function isWhatsAppPhoneJid(address) {
  const at = address.lastIndexOf("@");
  if (at < 0) return false;
  const local = address.slice(0, at);
  const domain = address.slice(at + 1).toLowerCase();
  if (domain === "s.whatsapp.net") return /^\d+(?::\d+)?$/.test(local);
  if (domain === "g.us" || domain === "c.us") return /^\d+(?:-\d+)?$/.test(local);
  return false;
}

function isReservedSyntheticPhone(value) {
  const digits = value.replace(/\D/g, "");
  if (digits.length < 10 || digits.length > 15) return true;
  const nanpDigits = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (/^[2-9]\d{2}55501\d{2}$/.test(nanpDigits)) return true;
  // Deliberately unallocated-looking test-only values used to preserve country-code parsing coverage.
  if (/^20(?:0{6,})\d{1,2}$/.test(digits)) return true;
  if (/^10{9,14}$/.test(digits)) return true;
  return /^0+$/.test(digits);
}

function isPersonLikeValue(fieldName, value) {
  const trimmed = value.trim();
  if (!trimmed || SYNTHETIC_NAME_PREFIX.test(trimmed)) return false;
  const tokens = trimmed.split(/\s+/);
  const isCapitalizedToken = token => /^\p{Lu}[\p{L}'’.-]*$/u.test(token);
  const multiwordName = tokens.length >= 2 && tokens.length <= 4 && tokens.every(isCapitalizedToken);
  const singleNameField = /^(?:firstName|first_name|lastName|last_name)$/i.test(fieldName) &&
    tokens.length === 1 && /^\p{Lu}[\p{L}'’.-]{2,}$/u.test(trimmed);
  return multiwordName || singleNameField;
}

function addFinding(findings, category, rule, line) {
  findings.push(Object.freeze({ category, rule, line }));
}

/** Returns only category/rule/line metadata; no matched text or captured values are retained. */
function analyzePrivacyContent(text, relativePath = "") {
  const findings = [];
  const lines = String(text).split(/\r?\n/);
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    EMAIL_PATTERN.lastIndex = 0;
    for (const match of line.matchAll(EMAIL_PATTERN)) {
      const domain = match[0].slice(match[0].lastIndexOf("@") + 1);
      if (!isReservedExampleDomain(domain) && !isWhatsAppPhoneJid(match[0])) {
        addFinding(findings, "email", "non-placeholder-email", index + 1);
      }
    }

    // These two test contexts are known non-phone formats: a synthetic request identifier and
    // locale-digit conversion coverage. Other high-confidence NANP, international-plus and E.164
    // patterns fail in every scope, including tests and fixtures, unless they use a reserved fake.
    const nonPhoneContext = /requestKey|normalizeLocaleDigits/.test(line);
    if (!nonPhoneContext) {
      const seenPhoneMatches = new Set();
      for (const pattern of [NANP_PHONE_PATTERN, INTERNATIONAL_FORMATTED_PHONE_PATTERN, E164_PHONE_PATTERN]) {
        pattern.lastIndex = 0;
        for (const match of line.matchAll(pattern)) {
          const positionKey = `${match.index}:${match[0].length}`;
          if (seenPhoneMatches.has(positionKey)) continue;
          seenPhoneMatches.add(positionKey);
          if (!isReservedSyntheticPhone(match[0])) addFinding(findings, "phone", "non-placeholder-phone", index + 1);
        }
      }
    }

    IDENTITY_FIELD_PATTERN.lastIndex = 0;
    for (const match of line.matchAll(IDENTITY_FIELD_PATTERN)) {
      const fieldName = match[2];
      const value = match[4];
      if (isPersonLikeValue(fieldName, value)) addFinding(findings, "name", "identity-field-name", index + 1);
    }
  }

  for (const match of findCredentialPatternMatches(text)) {
    addFinding(findings, "credential", match.rule, match.line);
  }

  const seen = new Set();
  const uniqueFindings = findings.filter(finding => {
    const key = `${finding.category}:${finding.rule}:${finding.line}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map(finding => Object.freeze({ ...finding, file: relativePath }));
  return Object.freeze(uniqueFindings);
}

export function findPrivacyContentMatches(text, relativePath = "") {
  return analyzePrivacyContent(text, relativePath);
}

export function scanPrivacyContent(root = ROOT) {
  const files = collectPrivacyTargets(root);
  const findings = [];
  const unreadable = [];
  const binarySkippedFiles = [];
  let binarySkipped = 0;
  let scannedTextFiles = 0;

  for (const relativePath of files) {
    let bytes;
    try {
      bytes = fs.readFileSync(path.join(root, relativePath));
    } catch {
      unreadable.push(relativePath);
      continue;
    }
    if (bytes.includes(0)) {
      binarySkipped++;
      binarySkippedFiles.push(relativePath);
      continue;
    }
    let contents;
    try {
      contents = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      unreadable.push(relativePath);
      continue;
    }
    scannedTextFiles++;
    findings.push(...analyzePrivacyContent(contents, relativePath));
  }
  return { files, scannedTextFiles, binarySkipped, binarySkippedFiles, unreadable, findings };
}

export function summarizePrivacyFindings(findings) {
  const byCategory = { email: 0, phone: 0, name: 0, credential: 0 };
  const filesByCategory = { email: new Set(), phone: new Set(), name: new Set(), credential: new Set() };
  for (const finding of findings) {
    byCategory[finding.category]++;
    filesByCategory[finding.category].add(finding.file);
  }
  return {
    total: findings.length,
    byCategory,
    filesByCategory: Object.fromEntries(Object.entries(filesByCategory).map(([key, values]) => [key, values.size])),
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));
if (isMain) {
  try {
    const result = scanPrivacyContent();
    const summary = summarizePrivacyFindings(result.findings);
    console.log(`Privacy pattern scan: ${result.scannedTextFiles} text files inspected; ${result.binarySkipped} binary files skipped; ${result.unreadable.length} unreadable; findings=${summary.total} (email=${summary.byCategory.email}, phone=${summary.byCategory.phone}, identity-name=${summary.byCategory.name}, credential=${summary.byCategory.credential}). Matched values are never emitted.`);
    for (const file of result.unreadable) console.error(`Unscanned in-scope file: ${file}`);
    for (const finding of result.findings) {
      console.error(`Potential ${finding.category} pattern: ${finding.file}:${finding.line} [${finding.rule}]; value withheld.`);
    }
    if (result.unreadable.length || summary.total) process.exitCode = 1;
  } catch {
    console.error("Privacy scan failed; file contents and matched values are withheld.");
    process.exitCode = 2;
  }
}
