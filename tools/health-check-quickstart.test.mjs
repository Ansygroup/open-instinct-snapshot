import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { isLoopbackAddress, makeIsolatedChildEnv } from "./health-check-quickstart.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("the quickstart fake model accepts loopback addresses only", () => {
  for (const address of ["127.0.0.1", "127.15.22.1", "::1", "::ffff:127.0.0.1"]) {
    assert.equal(isLoopbackAddress(address), true, address);
  }
  for (const address of ["8.8.8.8", "192.168.1.2", "::ffff:8.8.8.8", undefined]) {
    assert.equal(isLoopbackAddress(address), false, String(address));
  }
});

test("the CLI child environment does not inherit real provider or deployment credentials", () => {
  const env = makeIsolatedChildEnv({
    PATH: "/safe/bin",
    HOME: "/tmp/safe-home",
    ANTHROPIC_API_KEY: "must-not-pass",
    OPENAI_API_KEY: "real-key-must-not-pass",
    INKBOX_ADMIN_API_KEY: "must-not-pass",
    MARITIME_API_KEY: "must-not-pass",
    COMPOSIO_API_KEY: "must-not-pass",
    STRIPE_SECRET_KEY: "must-not-pass",
    AWS_ACCESS_KEY_ID: "must-not-pass",
  }, { dataDir: "/tmp/round32-data", modelBaseUrl: "http://127.0.0.1:43127/v1" });

  assert.deepEqual(Object.keys(env).sort(), [
    "CI", "HOME", "INSTINCT_COMPUTER", "INSTINCT_DATA_DIR", "INSTINCT_MODEL",
    "NO_COLOR", "OPENAI_API_KEY", "OPENAI_BASE_URL", "PATH",
  ].sort());
  assert.equal(env.PATH, "/safe/bin");
  assert.equal(env.OPENAI_API_KEY, "round32-local-fake-not-a-secret");
  assert.equal(env.OPENAI_BASE_URL, "http://127.0.0.1:43127/v1");
  assert.equal(env.INSTINCT_COMPUTER, "none");
  for (const key of ["ANTHROPIC_API_KEY", "INKBOX_ADMIN_API_KEY", "MARITIME_API_KEY", "COMPOSIO_API_KEY", "STRIPE_SECRET_KEY", "AWS_ACCESS_KEY_ID"]) {
    assert.equal(Object.hasOwn(env, key), false, `${key} must not be forwarded`);
  }
});

test("the 10-minute QUICKSTART commands complete against the loopback fake model", () => {
  const guide = readFileSync(path.join(ROOT, "docs/QUICKSTART.md"), "utf8");
  assert.match(guide, /node tools\/health-check-quickstart\.mjs/);
  for (const step of ["instinct init", "round32-fake", "--skip-inkbox", "instinct dev", "GET /health", "instinct chat", "remember that I like window seats"]) {
    assert.ok(guide.includes(step), `QUICKSTART missing '${step}'`);
  }

  const safeEnv = {};
  for (const key of ["PATH", "HOME", "TMPDIR", "TMP", "TEMP", "LANG", "LC_ALL", "SystemRoot", "WINDIR"]) {
    if (process.env[key]) safeEnv[key] = process.env[key];
  }
  const result = spawnSync(process.execPath, [path.join(ROOT, "tools/health-check-quickstart.mjs")], {
    cwd: ROOT,
    env: safeEnv,
    encoding: "utf8",
    timeout: 45_000,
    maxBuffer: 2 * 1024 * 1024,
  });
  const output = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  assert.equal(result.error, undefined, result.error?.message ?? output);
  assert.equal(result.status, 0, output);
  for (const step of [
    "PASS instinct init (fictional owner; no provisioning)",
    "PASS instinct dev and GET /health",
    "PASS instinct chat through the fake model",
    "PASS no real credential/provisioning side effects",
    "PASS temporary state and local processes cleaned up",
  ]) assert.ok(output.includes(step), `walkthrough did not execute '${step}':\n${output}`);
  assert.match(output, /\d+ passed, 0 failed, 1 skipped/);
});
