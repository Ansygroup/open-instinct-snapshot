// Copyright (c) the project owner
import assert from "node:assert/strict";
import test from "node:test";
import { findCredentialPatternMatches } from "./scan-changed-secrets.mjs";

test("detects a synthetic AWS-style key ID without returning its value", () => {
  const syntheticKeyId = "AKIA" + "0".repeat(16);
  const findings = findCredentialPatternMatches(`header\nexample_key=${syntheticKeyId}\n`);
  assert.deepEqual(findings, [{ rule: "aws-access-key-id", line: 2 }]);
  assert.equal(JSON.stringify(findings).includes(syntheticKeyId), false);
});

test("detects a synthetic credential assignment without printing its value", () => {
  const syntheticSecret = "Q" + "7".repeat(31);
  const input = "api_token=\"" + syntheticSecret + "\"";
  const findings = findCredentialPatternMatches(input);
  assert.deepEqual(findings, [{ rule: "credential-assignment", line: 1 }]);
  assert.equal(JSON.stringify(findings).includes(syntheticSecret), false);
});

test("ignores clearly marked fake/test values", () => {
  const fakeProviderKey = "sk-" + "test-" + "0".repeat(30);
  const findings = findCredentialPatternMatches(`provider_key=\"${fakeProviderKey}\"`);
  assert.deepEqual(findings, []);
});

test("does not suppress a credential just because a placeholder word is an incidental substring", () => {
  const syntheticPassword = "contest" + "Q".repeat(24);
  const input = "password=\"" + syntheticPassword + "\"";
  assert.deepEqual(findCredentialPatternMatches(input), [{ rule: "credential-assignment", line: 1 }]);
});

test("detects a synthetic private-key marker", () => {
  const marker = "-----BEGIN " + "PRIVATE KEY-----";
  assert.deepEqual(findCredentialPatternMatches(marker), [{ rule: "private-key-marker", line: 1 }]);
});
