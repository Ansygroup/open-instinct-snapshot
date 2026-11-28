// Copyright (c) the project owner

import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GUIDE = readFileSync(path.join(ROOT, "CONTRIBUTING.md"), "utf8");
const VERIFY_HEADER = "## Verify changes";
const verifyStart = GUIDE.indexOf(VERIFY_HEADER);
const afterVerifyHeader = verifyStart < 0 ? "" : GUIDE.slice(verifyStart + VERIFY_HEADER.length);
const nextHeading = afterVerifyHeader.search(/\n## /);
const VERIFY_SECTION = nextHeading < 0 ? afterVerifyHeader : afterVerifyHeader.slice(0, nextHeading);

test("the contributor guide documents the serial verify-all flow and recovery steps", () => {
  assert.ok(VERIFY_SECTION, "CONTRIBUTING.md must have a Verify changes section");
  for (const required of [
    "corepack pnpm run verify-all --help",
    "corepack pnpm run verify-all",
    "--base LOCAL_REF",
    "super/round-30",
    "changed-file heuristic secret-pattern scan",
    "loopback fake-model quickstart health check",
    "nvm use",
    "corepack enable",
    "git branch --all",
    "serialized by default",
  ]) assert.ok(VERIFY_SECTION.includes(required), `Verify changes section is missing '${required}'`);
});

test("the documented verify-all help command executes without running the checks", () => {
  const env = { COREPACK_ENABLE_NETWORK: "0", COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" };
  for (const key of ["PATH", "HOME", "USERPROFILE", "COREPACK_HOME", "TMPDIR", "TMP", "TEMP", "SystemRoot", "WINDIR"]) {
    if (process.env[key]) env[key] = process.env[key];
  }
  const result = spawnSync("corepack", ["pnpm", "run", "verify-all", "--help"], {
    cwd: ROOT,
    env,
    encoding: "utf8",
    timeout: 15_000,
    maxBuffer: 1024 * 1024,
    windowsHide: true,
    ...(process.platform === "win32" ? { shell: true } : {}),
  });
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  assert.equal(result.error, undefined, result.error?.message ?? output);
  assert.equal(result.status, 0, output);
  assert.match(output, /Usage: corepack pnpm run verify-all \[--base LOCAL_REF\]/);
  assert.match(output, /Runs, serially: build:serial; root and workspace tests; skills gate; changed-file secret-pattern scan; loopback fake-model quickstart health\./);
  assert.match(output, /defaults to super\/round-30/);
});
