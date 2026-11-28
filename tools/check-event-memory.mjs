#!/usr/bin/env node
// Copyright (c) the project owner
import assert from "node:assert/strict";
import { OrchestraEventLog } from "../packages/agent-orchestra/dist/index.js";

if (typeof globalThis.gc !== "function") throw new Error("Run with node --expose-gc tools/check-event-memory.mjs");
function heap() { for (let i = 0; i < 3; i++) globalThis.gc(); return process.memoryUsage().heapUsed; }
const add = (log, low, high) => {
  for (let i = low; i < high; i++) log.append({ timestampMs: i, kind: "scratchpad.updated", payload: { key: "fixture", value: i } });
};
for (let i = 0; i < 3; i++) { const warm = new OrchestraEventLog("warm"); add(warm, 0, 1500); warm.project(); }
const base = heap();
let log = new OrchestraEventLog("growth-fixture");
const milestones = [10_000, 20_000, 40_000];
const retained = [];
let previous = 0;
for (const n of milestones) {
  add(log, previous, n);
  assert.equal(log.project().lastSeq, n);
  const bytes = Math.max(0, heap() - base);
  retained.push(bytes);
  console.log(`${n} events: ${bytes} retained heap bytes (${(bytes / n).toFixed(1)} bytes/event)`);
  assert.ok(bytes / n < 2048, "Retained heap exceeded 2048 bytes per synthetic event");
  previous = n;
}
for (let i = 1; i < retained.length; i++) assert.ok(retained[i] <= retained[i - 1] * 2.6 + 524288, "Event log growth exceeded the linear envelope");
log = undefined;
const residual = Math.max(0, heap() - base);
console.log(`After dropping the log: ${residual} residual heap bytes`);
assert.ok(residual < 2 * 1024 * 1024, "Heap did not return within 2 MiB of its pre-log measurement");
