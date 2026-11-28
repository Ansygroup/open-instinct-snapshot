#!/usr/bin/env node
// Copyright (c) the project owner
import { readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { spawnPnpm } from "./run-pnpm.mjs";
import { workspaceBuildEnvironment } from "./workspace-build-env.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const packageRoot = path.join(root, "packages");
function latestSourceTime(dir) {
  let latest = 0;
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const file = path.join(dir, entry.name);
    if (entry.isDirectory()) latest = Math.max(latest, latestSourceTime(file));
    else latest = Math.max(latest, statSync(file).mtimeMs);
  }
  return latest;
}
function needsBuild(pkg, dir) {
  if (typeof pkg.scripts?.build !== "string") return false;
  const main = pkg.main ?? pkg.module ?? pkg.types;
  if (!main) return true;
  const output = path.resolve(dir, main);
  try {
    const builtAt = statSync(output).mtimeMs;
    const inputs = [path.join(dir, "package.json"), ...["tsconfig.json", "tsconfig.build.json"].map(name => path.join(dir, name)).filter(file => { try { statSync(file); return true; } catch { return false; } })];
    const src = path.join(dir, "src");
    inputs.push(src);
    const newest = Math.max(...inputs.map(file => { try { return statSync(file).mtimeMs; } catch { return 0; } }), (() => { try { return latestSourceTime(src); } catch { return 0; } })());
    return newest > builtAt;
  } catch { return true; }
}

const workspace = readdirSync(packageRoot, { withFileTypes: true })
  .filter(entry => entry.isDirectory())
  .map(entry => {
    const dir = path.join(packageRoot, entry.name);
    return { dir, pkg: JSON.parse(readFileSync(path.join(dir, "package.json"), "utf8")) };
  });
const names = new Set(workspace.map(({ pkg }) => pkg.name));
const staleNames = new Set(workspace.filter(({ dir, pkg }) => needsBuild(pkg, dir)).map(({ pkg }) => pkg.name));
// Rebuild dependents too: a dependency's changed public declarations can invalidate them.
let expanded;
do {
  expanded = false;
  for (const { pkg } of workspace) {
    if (!pkg.scripts?.build || staleNames.has(pkg.name)) continue;
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.optionalDependencies, ...pkg.peerDependencies }).filter(name => names.has(name));
    if (deps.some(name => staleNames.has(name))) { staleNames.add(pkg.name); expanded = true; }
  }
} while (expanded);
const stale = workspace.filter(({ pkg }) => staleNames.has(pkg.name));
if (!stale.length) {
  console.log("Workspace build prerequisite satisfied: package outputs are present and current.");
  process.exit(0);
}
console.log(`Building stale workspace packages: ${stale.map(({ pkg }) => pkg.name).join(", ")}`);
const args = ["-r", "--workspace-concurrency=1", ...stale.map(({ pkg }) => `--filter=${pkg.name}`), "run", "build"];
const result = spawnPnpm(args, { cwd: root, env: workspaceBuildEnvironment(), stdio: "inherit", timeout: 600_000 });
if (result.error) { console.error(result.error.message); process.exitCode = 1; }
else if (result.status !== 0) process.exitCode = result.status ?? 1;
