#!/usr/bin/env node
// Copyright (c) the project owner

import fs from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { spawnPnpm } from "./run-pnpm.mjs";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const OUTPUT_LIMIT = 32 * 1024 * 1024;

function parseArgs(args) {
  if (args.length === 1 && (args[0] === "--help" || args[0] === "-h")) return { help: true };
  if (!args.length) return { scanBase: "super/round-30" };
  if (args.length === 2 && args[0] === "--base" && /^[A-Za-z0-9._/-]+$/.test(args[1]) && !args[1].includes("..")) {
    return { scanBase: args[1] };
  }
  throw new TypeError("Usage: corepack pnpm run verify-all [--base LOCAL_REF]");
}

function lastLines(text, count) {
  const lines = String(text ?? "").trimEnd().split(/\r?\n/);
  return lines.length <= count ? lines.join("\n") : `… ${lines.length - count} earlier lines omitted …\n${lines.slice(-count).join("\n")}`;
}

function execute(step) {
  const started = process.hrtime.bigint();
  const options = {
    cwd: ROOT,
    env: process.env,
    encoding: "utf8",
    maxBuffer: OUTPUT_LIMIT,
    timeout: step.timeout,
    windowsHide: true,
  };
  const result = step.kind === "pnpm"
    ? spawnPnpm(step.args, options)
    : spawnSync(process.execPath, step.args, options);
  const seconds = Number(process.hrtime.bigint() - started) / 1e9;
  const code = result.status ?? (result.error ? 1 : 0);
  const stdout = result.stdout ?? "";
  const stderr = result.stderr ?? "";
  const combined = `${stdout}\n${stderr}`;
  const detail = summarize(step.label, combined, code);

  console.log(`\n=== ${step.label} (${step.kind === "pnpm" ? `corepack pnpm ${step.args.join(" ")}` : `node ${step.args.join(" ")}`}) ===`);
  const shown = lastLines(stdout, code === 0 ? step.passLines : 120);
  if (shown) console.log(shown);
  if (stderr.trim()) console.error(lastLines(stderr, code === 0 ? 12 : 120));
  if (result.error) console.error(result.error.message);

  return { label: step.label, status: code === 0 ? "PASS" : "FAIL", seconds, detail, code };
}

function summarize(label, output, code) {
  if (label === "tests") {
    const root = output.match(/# tests\s+(\d+)[\s\S]*?# pass\s+(\d+)[\s\S]*?# fail\s+(\d+)/);
    const workspace = output.match(/FULL SUITE:\s+(\d+)\/(\d+) tests passed,\s+(\d+) failed,\s+(\d+) pending;\s+(\d+)\/(\d+) suites passed;\s+(\d+)\/(\d+) package commands failed\./);
    if (root && workspace) return `root tooling ${root[2]}/${root[1]} passed (${root[3]} failed); workspace ${workspace[1]} passed, ${workspace[3]} failed, ${workspace[4]} pending; ${workspace[5]}/${workspace[6]} suites; ${workspace[7]}/${workspace[8]} package commands failed`;
    return code === 0 ? "Tests passed; inspect output for individual counts." : "Test command failed; see output.";
  }
  if (label === "skills gate") {
    const match = output.match(/Skill quality gate: (\d+) skills, (\d+) errors, (\d+) warnings\./);
    return match ? `${match[1]} skills; ${match[2]} errors; ${match[3]} warnings` : code === 0 ? "Gate passed; inspect output." : "Gate failed; see output.";
  }
  if (label === "changed-file secret scan") {
    const match = output.match(/text files=(\d+); binary files skipped=(\d+); heuristic rules=(\d+)\./);
    const clean = output.includes("No configured patterns matched changed text files");
    return match ? `${match[1]} text files; ${match[2]} binary skipped; ${match[3]} rules; ${clean ? "0 matches" : "review output"}` : code === 0 ? "Scan completed; inspect output." : "Scan failed/incomplete; see output.";
  }
  if (label === "quickstart health") {
    const match = output.match(/(\d+) passed, (\d+) failed, (\d+) skipped/);
    return match ? `${match[1]} passed; ${match[2]} failed; ${match[3]} skipped` : code === 0 ? "Health check passed; inspect output." : "Health check failed; see output.";
  }
  if (label === "build:serial") return code === 0 ? "All workspace build commands completed serially." : "Serialized workspace build failed; see output.";
  return code === 0 ? "Completed." : "Failed.";
}

function runtimeRow() {
  const pinned = fs.readFileSync(path.join(ROOT, ".nvmrc"), "utf8").trim().replace(/^v/, "");
  const actual = process.versions.node;
  const status = actual === pinned ? "PASS" : "WARN";
  return {
    label: "Node runtime",
    status,
    seconds: 0,
    detail: `using v${actual}; .nvmrc pins v${pinned}${actual === pinned ? " (match)" : " (mismatch; results apply only to the runtime shown)"}`,
  };
}

function printSummary(rows) {
  console.log("\nVERIFY-ALL SUMMARY");
  console.log("| Check | Status | Seconds | Detail |");
  console.log("|---|---:|---:|---|");
  for (const row of rows) {
    const detail = row.detail.replaceAll("|", "\\|");
    console.log(`| ${row.label} | ${row.status} | ${row.seconds.toFixed(1)} | ${detail} |`);
  }
}

function main() {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    console.log("Usage: corepack pnpm run verify-all [--base LOCAL_REF]");
    console.log("Runs, serially: build:serial; root and workspace tests; skills gate; changed-file secret-pattern scan; loopback fake-model quickstart health.");
    console.log("The scan base defaults to super/round-30. --base overrides only the changed-file scan and must name an existing local ref.");
    return;
  }
  const scanBase = options.scanBase;
  const runtime = runtimeRow();
  console.log(`Open Instinct verify-all · Node v${process.versions.node} · pnpm ${JSON.parse(fs.readFileSync(path.join(ROOT, "package.json"), "utf8")).packageManager.split("@")[1]} · secret scan base ${scanBase}`);

  const steps = [
    { label: "build:serial", kind: "pnpm", args: ["run", "build:serial"], timeout: 900_000, passLines: 18 },
    { label: "tests", kind: "pnpm", args: ["test"], timeout: 1_500_000, passLines: 54 },
    { label: "skills gate", kind: "node", args: ["tools/check-skills.mjs"], timeout: 120_000, passLines: 80 },
    { label: "changed-file secret scan", kind: "node", args: ["tools/scan-changed-secrets.mjs", "--base", scanBase], timeout: 120_000, passLines: 80 },
    { label: "quickstart health", kind: "node", args: ["tools/health-check-quickstart.mjs"], timeout: 90_000, passLines: 80 },
  ];
  const results = [];
  for (const step of steps) results.push(execute(step));
  printSummary([runtime, ...results]);
  if (results.some(result => result.status === "FAIL")) process.exitCode = 1;
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 2;
}
