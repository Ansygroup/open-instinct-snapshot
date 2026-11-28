/** Local, read-only diagnostics for the selected workspace and data directory. */
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import type { CliContext } from "../context.js";
import { UsageError } from "../io.js";

type CheckStatus = "PASS" | "WARN" | "INFO" | "FAIL";

interface Check {
  label: string;
  status: CheckStatus;
  detail: string;
}

function parsePackage(root: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
    return parsed && typeof parsed === "object" ? parsed as Record<string, unknown> : undefined;
  } catch {
    return undefined;
  }
}

/** Find the nearest project pin, preferring a directory with .nvmrc. */
function findProjectRoot(start: string): string | undefined {
  let current = path.resolve(start);
  let packageManagerRoot: string | undefined;
  while (true) {
    if (fs.existsSync(path.join(current, ".nvmrc"))) return current;
    if (!packageManagerRoot && typeof parsePackage(current)?.packageManager === "string") packageManagerRoot = current;
    const parent = path.dirname(current);
    if (parent === current) return packageManagerRoot;
    current = parent;
  }
}

function nodeCheck(root: string | undefined): Check {
  const actual = process.version;
  if (!root) return { label: "Node / .nvmrc", status: "INFO", detail: `running ${actual}; no project .nvmrc found from the current directory` };
  let pin: string;
  try {
    pin = fs.readFileSync(path.join(root, ".nvmrc"), "utf8").trim().replace(/^v/, "");
  } catch (error) {
    const code = error && typeof error === "object" && "code" in error ? String(error.code) : "unreadable";
    return { label: "Node / .nvmrc", status: "WARN", detail: `running ${actual}; could not read .nvmrc (${code})` };
  }
  if (!/^\d+\.\d+\.\d+$/.test(pin)) {
    return { label: "Node / .nvmrc", status: "INFO", detail: `running ${actual}; .nvmrc contains "${pin || "empty"}" (not an exact version to compare)` };
  }
  const matches = actual.replace(/^v/, "") === pin;
  return {
    label: "Node / .nvmrc",
    status: matches ? "PASS" : "WARN",
    detail: `running ${actual}; .nvmrc pins v${pin} (${matches ? "match" : "mismatch"})`,
  };
}

function pnpmPin(root: string | undefined): string | undefined {
  if (!root) return undefined;
  const manager = parsePackage(root)?.packageManager;
  if (typeof manager !== "string") return undefined;
  return /^pnpm@(\d+\.\d+\.\d+)/.exec(manager)?.[1];
}

function safeProbeEnv(): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { COREPACK_ENABLE_NETWORK: "0", COREPACK_ENABLE_DOWNLOAD_PROMPT: "0" };
  for (const key of ["PATH", "HOME", "USERPROFILE", "COREPACK_HOME", "TMPDIR", "TMP", "TEMP", "SystemRoot", "WINDIR"]) {
    const value = process.env[key];
    if (value) env[key] = value;
  }
  return env;
}

function queryPnpmVersion(cwd: string): string | undefined {
  const options = {
    cwd,
    env: safeProbeEnv(),
    encoding: "utf8" as const,
    timeout: 5_000,
    windowsHide: true,
    ...(process.platform === "win32" ? { shell: true } : {}),
  };
  for (const [command, args] of [["pnpm", ["--version"]], ["corepack", ["pnpm", "--version"]]] as const) {
    const result = spawnSync(command, [...args], options);
    if (!result.error && result.status === 0) {
      const version = result.stdout.trim().split(/\s+/)[0];
      if (version) return version;
    }
  }
  return undefined;
}

function pnpmCheck(root: string | undefined, cwd: string, versionProbe: (() => string | undefined) | undefined): Check {
  const pin = pnpmPin(root);
  let actual: string | undefined;
  try {
    actual = versionProbe ? versionProbe() : queryPnpmVersion(cwd);
  } catch {
    actual = undefined;
  }
  if (!actual) {
    return {
      label: "pnpm",
      status: "WARN",
      detail: pin ? `version unavailable; project package.json pins ${pin} (offline check; no package was downloaded)` : "version unavailable (pnpm/Corepack not found or timed out; no package was downloaded)",
    };
  }
  if (!pin) return { label: "pnpm", status: "PASS", detail: `reported version ${actual}; no project packageManager pin found` };
  const matches = actual === pin;
  return { label: "pnpm", status: matches ? "PASS" : "WARN", detail: `reported ${actual}; project package.json pins ${pin} (${matches ? "match" : "mismatch"})` };
}

function errorCode(error: unknown): string {
  return error && typeof error === "object" && "code" in error ? String(error.code) : "error";
}

function writableCheck(dataDir: string): Check {
  const root = path.resolve(dataDir);
  const probe = path.join(root, `.doctor-write-probe-${process.pid}-${randomUUID()}`);
  let descriptor: number | undefined;
  try {
    fs.mkdirSync(root, { recursive: true });
    if (!fs.statSync(root).isDirectory()) throw new Error("data path is not a directory");
    descriptor = fs.openSync(probe, "wx", 0o600);
    fs.writeSync(descriptor, "Open Instinct doctor write probe\n", undefined, "utf8");
    fs.closeSync(descriptor);
    descriptor = undefined;
    fs.unlinkSync(probe);
    return { label: "Data directory", status: "PASS", detail: `${root} is writable; temporary probe removed` };
  } catch (error) {
    if (descriptor !== undefined) {
      try { fs.closeSync(descriptor); } catch { /* best-effort cleanup */ }
    }
    try { fs.unlinkSync(probe); } catch { /* probe may not have been created */ }
    return { label: "Data directory", status: "FAIL", detail: `${root} is not writable (${errorCode(error)}); probe cleanup attempted` };
  }
}

function lstatIfPresent(filePath: string): fs.Stats | undefined {
  try {
    return fs.lstatSync(filePath);
  } catch (error) {
    if (errorCode(error) === "ENOENT") return undefined;
    throw error;
  }
}

function inspectTextFile(filePath: string, relativeName: string): string | undefined {
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile()) return `${relativeName} is not a regular file`;
    const bytes = fs.readFileSync(filePath);
    if (bytes.includes(0)) return `${relativeName} contains a NUL byte`;
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return undefined;
  } catch (error) {
    const detail = error instanceof TypeError ? "invalid UTF-8" : errorCode(error);
    return `${relativeName} could not be verified (${detail})`;
  }
}

function memoryCheck(dataDir: string): Check {
  const memoryRoot = path.join(path.resolve(dataDir), "memory");
  let memoryStat: fs.Stats | undefined;
  try {
    memoryStat = lstatIfPresent(memoryRoot);
    if (!memoryStat) return { label: "Memory files", status: "INFO", detail: "no memory directory or memory files found yet" };
    if (!memoryStat.isDirectory()) return { label: "Memory files", status: "FAIL", detail: "memory path is not a directory" };

    const paths: Array<{ absolute: string; relative: string }> = [];
    const durable = path.join(memoryRoot, "MEMORY.md");
    if (lstatIfPresent(durable)) paths.push({ absolute: durable, relative: "memory/MEMORY.md" });

    const journalRoot = path.join(memoryRoot, "journal");
    const journalStat = lstatIfPresent(journalRoot);
    if (journalStat) {
      if (!journalStat.isDirectory()) return { label: "Memory files", status: "FAIL", detail: "memory/journal is not a directory" };
      for (const entry of fs.readdirSync(journalRoot, { withFileTypes: true })) {
        if (entry.name.toLowerCase().endsWith(".md")) {
          paths.push({ absolute: path.join(journalRoot, entry.name), relative: `memory/journal/${entry.name}` });
        }
      }
    }

    if (paths.length === 0) return { label: "Memory files", status: "INFO", detail: "no MEMORY.md or journal Markdown files found yet" };
    const problems = paths.map(file => inspectTextFile(file.absolute, file.relative)).filter((problem): problem is string => Boolean(problem));
    if (problems.length) {
      const shown = problems.slice(0, 5).join("; ");
      const rest = problems.length > 5 ? `; and ${problems.length - 5} more` : "";
      return { label: "Memory files", status: "FAIL", detail: `${problems.length}/${paths.length} file(s) need attention: ${shown}${rest}` };
    }
    return { label: "Memory files", status: "PASS", detail: `${paths.length} memory file(s) are readable UTF-8 text` };
  } catch (error) {
    return { label: "Memory files", status: "FAIL", detail: `could not inspect memory directory (${errorCode(error)})` };
  }
}

export async function runDoctor(ctx: CliContext, argv: string[]): Promise<number> {
  if (argv.length) throw new UsageError("doctor takes no arguments", "doctor");
  const cwd = path.resolve(ctx.io.cwd ?? process.cwd());
  const root = findProjectRoot(cwd);
  const checks = [
    nodeCheck(root),
    pnpmCheck(root, cwd, ctx.io.doctorPnpmVersion),
    writableCheck(ctx.dataDir),
    memoryCheck(ctx.dataDir),
  ];
  ctx.print(`Open Instinct doctor · data directory ${path.resolve(ctx.dataDir)}`);
  for (const check of checks) ctx.print(`${check.status} ${check.label}: ${check.detail}`);
  ctx.print("Memory integrity means readable UTF-8 plain text; it does not verify semantic accuracy or tamper resistance.");
  return checks.some(check => check.status === "FAIL") ? 1 : 0;
}
