#!/usr/bin/env node
// Copyright (c) the project owner
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { delimiter, dirname } from "node:path";

const cwd = fileURLToPath(new URL("../", import.meta.url));
const env = { ...process.env, CI: "true", COREPACK_ENABLE_NETWORK: "0", PATH: `${dirname(process.execPath)}${delimiter}${process.env.PATH ?? ""}` };
function step(executable, args) {
  console.log(`> ${executable} ${args.join(" ")}`);
  const result = spawnSync(executable, args, { cwd, env, stdio: "inherit", timeout: 90_000, killSignal: "SIGKILL" });
  if (result.status !== 0) {
    if (result.error) console.error(result.error.message);
    process.exit(result.status ?? 1);
  }
}
step(process.execPath, ["tools/check-node.mjs", "--strict"]);
const packages = ["perf", "language-ux", "owner-policy", "outcome-ledger", "agent-orchestra", "voice-telephony",
  "eval-harness", "http-adapters", "regret-model", "skill-lab", "api-mcp", "web-console", "super-cli", "plugin-skills"];
for (const name of packages) {
  step("pnpm", ["--filter", `@open-instinct/${name}`, "build"]);
  step("pnpm", ["--filter", `@open-instinct/${name}`, "test"]);
}
for (const script of ["check-architecture", "check-bench", "build-docs-site"]) step(process.execPath, [`tools/${script}.mjs`]);
step(process.execPath, ["tools/build-docs-site.mjs", "--check"]);
