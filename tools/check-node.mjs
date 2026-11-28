#!/usr/bin/env node
// Copyright (c) the project owner
import { readFileSync } from "node:fs";

const { engines } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
const range = engines?.node;
const minimum = /^>=\s*(\d+)\.(\d+)\.(\d+)$/.exec(range ?? "");
const running = /^(\d+)\.(\d+)\.(\d+)(-.*)?$/.exec(process.versions.node);
const strict = process.argv.includes("--strict");
if (!minimum || !running) {
  if (strict) process.exitCode = 1;
  console.warn(`Node version check could not compare Node ${process.version} to repository engines.node (${range ?? "missing"}). Check the runtime manually.`);
} else {
  const difference = [1, 2, 3].map(i => Number(running[i]) - Number(minimum[i])).find(n => n !== 0) ?? 0;
  if (difference < 0 || (difference === 0 && running[4])) {
    if (strict) process.exitCode = 1;
    console.warn(`Warning: running Node ${process.version}; the repository requires Node ${range}. Switch runtimes before accepting results.`);
  } else {
    console.log(`Node ${process.version} satisfies the repository requirement (${range}).`);
  }
}
