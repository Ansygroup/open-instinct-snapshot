// Copyright (c) the project owner

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { pnpmInvocation } from "./run-pnpm.mjs";

function withTemporaryPath(callback) {
  const directory = mkdtempSync(path.join(os.tmpdir(), "oi-pnpm-invocation-test-"));
  try { callback(directory); }
  finally { rmSync(directory, { recursive: true, force: true }); }
}

test("uses the active Node binary to run Corepack pnpm when Corepack is on PATH", { skip: process.platform === "win32" }, () => {
  withTemporaryPath(directory => {
    const corepackPath = path.join(directory, "corepack");
    writeFileSync(corepackPath, "#!/bin/sh\nexit 0\n");
    const invocation = pnpmInvocation(["--version"], { PATH: directory });
    assert.equal(invocation.command, process.execPath);
    assert.deepEqual(invocation.args, [corepackPath, "pnpm", "--version"]);
  });
});

test("falls back to the pnpm shim when Corepack is not on PATH", () => {
  withTemporaryPath(directory => {
    const invocation = pnpmInvocation(["test"], { PATH: directory });
    assert.equal(invocation.command, "pnpm");
    assert.deepEqual(invocation.args, ["test"]);
  });
});
