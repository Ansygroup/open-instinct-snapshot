// Copyright (c) the project owner
// Regression checks for the value-blind privacy scanner.

import assert from "node:assert/strict";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import {
  collectPrivacyTargets,
  findPrivacyContentMatches,
  scanPrivacyContent,
  summarizePrivacyFindings,
} from "./scan-privacy-content.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function findingsFor(text, file = "src/sample.mjs") {
  return findPrivacyContentMatches(text, file);
}

test("finds non-placeholder email-like values without returning their text", () => {
  const reservedEmail = ["owner@private-mail", ".invalid.example"].join("");
  const privateEmail = ["owner@private-mail", ".net"].join("");
  const findings = findingsFor(`const contact = "${reservedEmail}";`);
  assert.equal(findings.length, 0, "reserved example domains are allowed");

  const privateDomainFindings = findingsFor(`const contact = "${privateEmail}";`);
  assert.equal(privateDomainFindings.length, 1);
  assert.equal(privateDomainFindings[0].category, "email");
  assert.equal(Object.hasOwn(privateDomainFindings[0], "value"), false);
  assert.equal(JSON.stringify(privateDomainFindings).includes("owner@private-mail"), false);
});

test("does not misclassify phone-based WhatsApp JIDs as emails", () => {
  const address = ["12025550100", "@s.whatsapp.net"].join("");
  assert.deepEqual(findingsFor(`const jid = ${JSON.stringify(address)};`), []);
});

test("finds unreserved phone candidates while allowing reserved synthetic test numbers", () => {
  const fake = "+1-202-555-0100";
  const unprefixed = ["212", "867", "5309"].join("-");
  const suspicious = ["+1-212-", "867-5309"].join("");
  const international = ["+44", "20", "7946", "0958"].join(" ");
  const findings = findingsFor([
    `const fake = ${JSON.stringify(fake)};`,
    `const unprefixed = ${JSON.stringify(unprefixed)};`,
    `const suspicious = ${JSON.stringify(suspicious)};`,
    `const international = ${JSON.stringify(international)};`,
  ].join("\n"));
  assert.equal(findings.length, 3);
  assert.ok(findings.every(item => item.category === "phone"));
  assert.ok(findings.every(item => !Object.hasOwn(item, "value")));
  assert.equal(JSON.stringify(findings).includes("212"), false);
  assert.equal(JSON.stringify(findings).includes("+44"), false);
});

test("finds person-shaped identity-field values but allows clearly synthetic labels", () => {
  const privateName = ["Private", "Person"].join(" ");
  const findings = findingsFor([
    `const fake = { displayName: ${JSON.stringify(["Synthetic", "User 001"].join(" "))} };`,
    `const suspicious = { fullName: ${JSON.stringify(privateName)} };`,
    `const first = { firstName: ${JSON.stringify(["Confi", "dential"].join(""))} };`,
  ].join("\n"));
  assert.equal(findings.filter(item => item.category === "name").length, 2);
  assert.equal(JSON.stringify(findings).includes("Private Person"), false);
  assert.equal(JSON.stringify(findings).includes("Confidential"), false);
});

test("delegates credential-like material to the existing credential detector", () => {
  const token = ["ghp_", "A".repeat(40)].join("");
  const findings = findingsFor(`const token = ${JSON.stringify(token)};`);
  assert.ok(findings.some(item => item.category === "credential"));
  assert.equal(JSON.stringify(findings).includes("ghp_"), false);
});

test("targets test, fixture, and documentation paths without scanning unrelated source paths", () => {
  const paths = collectPrivacyTargets(ROOT);
  assert.ok(paths.some(file => file === "tools/scan-privacy-content.test.mjs"));
  assert.ok(paths.some(file => file === "README.md"));
  assert.ok(!paths.includes("packages/core/src/principal.ts"));
});

test("all in-scope content is clear and readable", () => {
  const result = scanPrivacyContent(ROOT);
  assert.equal(result.unreadable.length, 0, "every in-scope file must be readable as UTF-8 text");
  assert.equal(result.binarySkipped, result.binarySkippedFiles.length);
  assert.ok(
    result.binarySkippedFiles.every(file => file.split("/").some(part => /^(?:docs|documentation)$/i.test(part))),
    "binary files under tests and fixtures must not be silently skipped",
  );
  assert.deepEqual(
    summarizePrivacyFindings(result.findings),
    {
      total: 0,
      byCategory: { email: 0, phone: 0, name: 0, credential: 0 },
      filesByCategory: { email: 0, phone: 0, name: 0, credential: 0 },
    },
    "unresolved email, phone, identity-name, or credential patterns fail the regression test",
  );

});
