#!/usr/bin/env node
// Copyright (c) the project owner
import { fileURLToPath } from "node:url";
import { spawnPnpm } from "./run-pnpm.mjs";
import { workspaceBuildEnvironment } from "./workspace-build-env.mjs";

const root = fileURLToPath(new URL("../", import.meta.url));
const maxOldSpaceMb = process.env.OI_BUILD_MAX_OLD_SPACE_MB ?? "4096";
const args = ["-r", "--workspace-concurrency=1", "--filter=./packages/*", "run", "build"];
const env = workspaceBuildEnvironment();
console.log(`Building all workspace packages serially (concurrency 1; NODE_OPTIONS includes --max-old-space-size=${maxOldSpaceMb}).`);
const result = spawnPnpm(args, { cwd: root, env, stdio: "inherit" });
if (result.error) {
  console.error(result.error.message);
  process.exitCode = 1;
} else if (result.status !== 0) {
  process.exitCode = result.status ?? 1;
}
