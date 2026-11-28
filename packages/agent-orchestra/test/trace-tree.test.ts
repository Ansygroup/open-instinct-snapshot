import { expect, it } from "vitest";
import { buildSpanTree, OrchestraEventLog, replayTraceBundle, serializeTraceBundle, type TraceSpanRecord } from "../src/index.js";

it("builds a deterministic hierarchical span tree and rejects duplicate IDs or cycles", () => {
  const spans: TraceSpanRecord[] = [
    { spanId: "tool-b", parentSpanId: "agent", name: "Tool B", kind: "tool", startMs: 20, status: "ok" },
    { spanId: "root", name: "Run", kind: "run", startMs: 0, status: "ok" },
    { spanId: "agent", parentSpanId: "root", name: "Researcher", kind: "agent", startMs: 10, status: "ok" },
    { spanId: "tool-a", parentSpanId: "agent", name: "Tool A", kind: "tool", startMs: 15, status: "ok" },
  ];
  const tree = buildSpanTree(spans);
  expect(tree.map(node => node.spanId)).toEqual(["root"]);
  expect(tree[0]?.children[0]?.children.map(node => node.spanId)).toEqual(["tool-a", "tool-b"]);
  expect(() => buildSpanTree([spans[0]!, spans[0]!])).toThrow(/Duplicate/);
  expect(() => buildSpanTree([
    { spanId: "a", parentSpanId: "b", name: "A", kind: "agent", startMs: 0, status: "running" },
    { spanId: "b", parentSpanId: "a", name: "B", kind: "tool", startMs: 1, status: "running" },
  ])).toThrow(/cycle/);
});

it("serializes event-sourced traces to a checksummed bundle and replays the same state and span tree", () => {
  const log = new OrchestraEventLog("trace-fixture");
  log.append({ timestampMs: 0, kind: "run.started", payload: { initialAgentId: "planner" } });
  log.append({ timestampMs: 0, kind: "span.started", spanId: "run", payload: { name: "Run", spanKind: "run", attributes: { fixture: true } } });
  log.append({ timestampMs: 2, kind: "span.started", spanId: "agent", agentId: "researcher", payload: { name: "Research", spanKind: "agent", parentSpanId: "run" } });
  log.append({ timestampMs: 5, kind: "span.started", spanId: "tool", agentId: "researcher", payload: { name: "docs.lookup", spanKind: "tool", parentSpanId: "agent" } });
  log.append({ timestampMs: 9, kind: "span.ended", spanId: "tool", payload: { status: "ok" } });
  log.append({ timestampMs: 10, kind: "run.completed", payload: { finalOutput: "fixture result", wallTimeMs: 10 } });
  const serialized = serializeTraceBundle(log.runId, log.events());
  const replayed = replayTraceBundle(serialized);
  expect(replayed.state).toEqual(log.project());
  expect(replayed.tree[0]?.spanId).toBe("run");
  expect(replayed.tree[0]?.children[0]?.children[0]).toMatchObject({ spanId: "tool", status: "ok", durationMs: 4 });
  expect(replayTraceBundle(serialized)).toEqual(replayed);
  expect(() => replayTraceBundle(serialized.replace("fixture result", "tampered"))).toThrow(/checksum/);

  const duplicateLog = new OrchestraEventLog("duplicate-span");
  duplicateLog.append({ timestampMs: 0, kind: "span.started", spanId: "same", payload: { name: "first", spanKind: "tool" } });
  duplicateLog.append({ timestampMs: 1, kind: "span.started", spanId: "same", payload: { name: "second", spanKind: "tool" } });
  expect(() => serializeTraceBundle(duplicateLog.runId, duplicateLog.events())).toThrow(/Duplicate span/);
});
