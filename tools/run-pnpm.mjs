#!/usr/bin/env node
// Copyright (c) the project owner
import { existsSync } from "node:fs";
import path from "node:path";
import { spawnSync } from "node:child_process";

function findCorepack(pathValue = process.env.PATH ?? "") {
  const names = process.platform === "win32" ? ["corepack.cmd", "corepack.exe", "corepack"] : ["corepack"];
  for (const directory of pathValue.split(path.delimiter)) {
    if (!directory) continue;
    for (const name of names) {
      const candidate = path.join(directory, name);
      if (existsSync(candidate)) return candidate;
    }
  }
  return undefined;
}

/** Resolve the pinned package-manager command for both synchronous and supervised child processes. */
export function pnpmInvocation(args, env = process.env) {
  const corepack = findCorepack(env.PATH);
  if (corepack && process.platform !== "win32") {
    return { command: process.execPath, args: [corepack, "pnpm", ...args] };
  }
  if (corepack) return { command: "corepack", args: ["pnpm", ...args], shell: true };
  return { command: "pnpm", args };
}

/** Run the package.json-pinned pnpm through the current Node runtime when only Corepack is available. */
export function spawnPnpm(args, options = {}) {
  const invocation = pnpmInvocation(args, options.env ?? process.env);
  return spawnSync(invocation.command, invocation.args, {
    ...options,
    ...(invocation.shell ? { shell: true } : {}),
  });
}
