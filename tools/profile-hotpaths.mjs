#!/usr/bin/env node
// Copyright (c) the project owner
import { Session } from "node:inspector";
import { runCoreBenchSuite } from "./check-bench.mjs";

// Top five by measured mean in the accepted Round 6 snapshot.
const targets = ["outcomeLedger.journal.replay", "perf.parallelTools.8x_concurrency4_overhead", "outcomeLedger.replay.snapshot_plus_5", "webConsole.refresh.20_agents", "perf.backpressureStream.256_tokens"];
const tasks = new Map();
const session = new Session(); session.connect();
const post = (method, params = {}) => new Promise((resolve, reject) => session.post(method, params, (error, result) => error ? reject(error) : resolve(result)));
try {
  await post("Profiler.enable"); await post("Profiler.setSamplingInterval", { interval: 500 });
  await runCoreBenchSuite({
    add(name, run) { if (targets.includes(name)) tasks.set(name, run); return this; },
    async run() {
      for (const name of targets) {
        const run = tasks.get(name); if (!run) throw new Error(`Missing profile fixture ${name}`);
        for (let i = 0; i < 120; i++) await run();
        await post("Profiler.start");
        const start = performance.now();
        let count = 0;
        while (performance.now() - start < 350) { await run(); count++; }
        const elapsed = performance.now() - start;
        const { profile } = await post("Profiler.stop");
        const locations = new Map(profile.nodes.map(n => [n.id, n.callFrame]));
        const total = new Map();
        for (const id of profile.samples ?? []) {
          const frame = locations.get(id);
          const label = `${frame?.functionName || "(anonymous)"} ${frame?.url?.split("/").at(-1) ?? ""}`.trim();
          total.set(label, (total.get(label) ?? 0) + 1);
        }
        console.log(`${name}: ${count} iterations in ${elapsed.toFixed(1)}ms, ${profile.samples?.length ?? 0} CPU samples; ${[...total].sort((a,b) => b[1]-a[1]).slice(0,4).map(([k,v]) => `${k}=${v}`).join(", ")}`);
      }
    },
  });
} finally { session.disconnect(); }
