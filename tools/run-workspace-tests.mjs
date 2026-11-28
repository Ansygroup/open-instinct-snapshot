#!/usr/bin/env node
// Copyright (c) the project owner
import { existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { pnpmInvocation } from "./run-pnpm.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const packageRoot = path.join(root, "packages");
const packages = readdirSync(packageRoot, { withFileTypes: true })
  .filter((entry) => entry.isDirectory())
  .map((entry) => JSON.parse(readFileSync(path.join(packageRoot, entry.name, "package.json"), "utf8")))
  .filter((pkg) => typeof pkg.name === "string" && typeof pkg.scripts?.test === "string")
  .sort((a, b) => a.name.localeCompare(b.name));

function boundedIntegerEnv(name, fallback, min, max) {
  const raw = process.env[name];
  if (raw === undefined || raw.trim() === "") return fallback;
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} must be an integer from ${min} to ${max}`);
  }
  return value;
}

// Serialize packages by default; allow at most two only when an owner explicitly opts in.
const concurrency = boundedIntegerEnv("OI_TEST_CONCURRENCY", 1, 1, 2);
const packageTimeoutMs = boundedIntegerEnv("OI_TEST_PACKAGE_TIMEOUT_MS", 180_000, 10_000, 600_000);
const maxOldSpaceMb = boundedIntegerEnv("OI_TEST_MAX_OLD_SPACE_MB", 768, 512, 4_096);
const tailLimitBytes = 16 * 1024;
const reportDir = mkdtempSync(path.join(os.tmpdir(), "open-instinct-vitest-"));
const childNodeOptions = `${process.env.NODE_OPTIONS ?? ""} --max-old-space-size=${maxOldSpaceMb}`.trim();
const childEnv = { ...process.env, NODE_OPTIONS: childNodeOptions };

function appendTail(current, chunk) {
  const combined = Buffer.concat([current, chunk]);
  return combined.length <= tailLimitBytes ? combined : combined.subarray(combined.length - tailLimitBytes);
}

function signalProcessGroup(child, signal) {
  if (!child.pid) return;
  try {
    if (process.platform !== "win32") process.kill(-child.pid, signal);
    else child.kill(signal);
  } catch (error) {
    if (error?.code !== "ESRCH") {
      try { child.kill(signal); } catch { /* already exited */ }
    }
  }
}

function readJsonReport(file) {
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

function failureText(result) {
  const lines = [];
  for (const suite of result?.testResults ?? []) {
    for (const test of suite.assertionResults ?? []) {
      if (test.status !== "failed") continue;
      lines.push(`${suite.name}: ${test.fullName ?? test.title ?? "failed test"}`);
      for (const message of test.failureMessages ?? []) lines.push(message);
    }
  }
  return lines.join("\n").slice(-8_000);
}

function runPackage(pkg, index) {
  return new Promise((resolve) => {
    const reportFile = path.join(reportDir, `package-${index}.json`);
    const stdoutTail = { value: Buffer.alloc(0) };
    const stderrTail = { value: Buffer.alloc(0) };
    let timedOut = false;
    let spawnError;
    let killTimer;
    const invocation = pnpmInvocation(
      ["--filter", pkg.name, "run", "test", "--reporter=json", "--maxWorkers=1", `--outputFile=${reportFile}`],
      childEnv,
    );
    const child = spawn(invocation.command, invocation.args, {
      cwd: root,
      env: childEnv,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      ...(invocation.shell ? { shell: true } : {}),
    });
    child.stdout.on("data", (chunk) => { stdoutTail.value = appendTail(stdoutTail.value, chunk); });
    child.stderr.on("data", (chunk) => { stderrTail.value = appendTail(stderrTail.value, chunk); });

    const timer = setTimeout(() => {
      timedOut = true;
      signalProcessGroup(child, "SIGTERM");
      killTimer = setTimeout(() => signalProcessGroup(child, "SIGKILL"), 5_000);
      killTimer.unref?.();
    }, packageTimeoutMs);
    timer.unref?.();

    child.on("error", (error) => { spawnError = error; });
    child.on("close", (status, signal) => {
      clearTimeout(timer);
      if (killTimer) clearTimeout(killTimer);
      resolve({
        pkg,
        index,
        status,
        signal,
        timedOut,
        spawnError,
        result: readJsonReport(reportFile),
        stdoutTail: stdoutTail.value.toString("utf8"),
        stderrTail: stderrTail.value.toString("utf8"),
      });
    });
  });
}

const total = { packages: 0, packageFailures: 0, suites: 0, passedSuites: 0, failedSuites: 0, tests: 0, passed: 0, failed: 0, pending: 0 };
let next = 0;
function record(report) {
  const { pkg, status, signal, spawnError, timedOut, result } = report;
  total.packages += 1;
  const failedCommand = Boolean(timedOut || spawnError || status !== 0 || !result?.success);
  if (failedCommand) total.packageFailures += 1;

  if (result) {
    total.suites += result.numTotalTestSuites ?? 0;
    total.passedSuites += result.numPassedTestSuites ?? 0;
    total.failedSuites += result.numFailedTestSuites ?? 0;
    total.tests += result.numTotalTests ?? 0;
    total.passed += result.numPassedTests ?? 0;
    total.failed += result.numFailedTests ?? 0;
    total.pending += (result.numPendingTests ?? 0) + (result.numTodoTests ?? 0);
    console.log(`${pkg.name}: ${result.numPassedTests}/${result.numTotalTests} passed; ${result.numFailedTests} failed; ${(result.numPendingTests ?? 0) + (result.numTodoTests ?? 0)} pending; ${result.numPassedTestSuites}/${result.numTotalTestSuites} suites passed${timedOut ? `; timed out after ${packageTimeoutMs} ms` : ""}`);
  } else {
    const reason = timedOut ? `timed out after ${packageTimeoutMs} ms` : `exit ${status ?? signal ?? spawnError?.message ?? "spawn-error"}`;
    console.error(`${pkg.name}: no valid Vitest JSON summary (${reason})`);
  }

  if (failedCommand) {
    const details = [failureText(result), report.stderrTail, report.stdoutTail].filter(Boolean).join("\n").slice(-8_000);
    if (details) console.error(details);
  }
}

async function worker() {
  while (next < packages.length) {
    const index = next++;
    record(await runPackage(packages[index], index));
  }
}

try {
  console.log(`Workspace test limits: concurrency=${concurrency}, maxWorkers/package=1, old-space/package=${maxOldSpaceMb} MB, timeout/package=${packageTimeoutMs} ms.`);
  await Promise.all(Array.from({ length: Math.min(concurrency, packages.length) }, worker));
  console.log(`\nFULL SUITE: ${total.passed}/${total.tests} tests passed, ${total.failed} failed, ${total.pending} pending; ${total.passedSuites}/${total.suites} suites passed; ${total.packageFailures}/${total.packages} package commands failed.`);
  if (total.packageFailures || total.failed) process.exitCode = 1;
} finally {
  rmSync(reportDir, { recursive: true, force: true });
}
