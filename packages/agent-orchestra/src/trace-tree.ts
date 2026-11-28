// Copyright (c) the project owner
import { createHash } from "node:crypto";
import { replayEventLog } from "./event-stream.js";
import type { OrchestraEvent, OrchestraEventKind, OrchestraProjectedState, TraceSpanRecord } from "./types.js";

export interface TraceSpanNode extends TraceSpanRecord { readonly children: readonly TraceSpanNode[] }
export interface ReplayedTraceBundle {
  readonly format: "oi-orchestra-trace-v1";
  readonly runId: string;
  readonly digest: string;
  readonly events: readonly OrchestraEvent[];
  readonly state: OrchestraProjectedState;
  readonly tree: readonly TraceSpanNode[];
}

const MAX_EVENTS = 65_536;
const MAX_SPANS = 32_768;
const MAX_BUNDLE_BYTES = 16 * 1024 * 1024;
const EVENT_KINDS = new Set<OrchestraEventKind>([
  "run.started", "router.decided", "span.started", "span.ended", "agent.started", "agent.completed", "model.requested", "model.responded",
  "tool.called", "tool.observed", "guardrail.checked", "guardrail.tripped", "agent.handoff", "fanout.started", "branch.completed", "fanout.joined",
  "budget.exhausted", "scratchpad.updated", "checkpoint.saved", "run.cancelled", "run.completed", "run.failed",
]);
const SPAN_KINDS = new Set<TraceSpanRecord["kind"]>(["run", "agent", "model", "tool", "guardrail", "fanout", "branch"]);
const SPAN_STATUSES = new Set<TraceSpanRecord["status"]>(["running", "ok", "error", "cancelled"]);

function record(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new TypeError(`Invalid ${label}`);
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) throw new TypeError(`Invalid ${label}`);
  return value as Record<string, unknown>;
}
function boundedString(value: unknown, label: string, max = 2_000): string {
  if (typeof value !== "string" || !value.trim() || value.length > max) throw new TypeError(`Invalid ${label}`);
  return value;
}
function jsonValue(value: unknown, label: string, depth = 0): unknown {
  if (depth > 32) throw new RangeError(`Trace ${label} is too deeply nested`);
  if (value === null || typeof value === "boolean") return value;
  if (typeof value === "string") {
    if (value.length > 32_000) throw new RangeError(`Trace ${label} contains oversized text`);
    return value;
  }
  if (typeof value === "number") {
    if (!Number.isFinite(value)) throw new TypeError(`Trace ${label} has a non-finite number`);
    return value;
  }
  if (Array.isArray(value)) {
    if (value.length > 10_000) throw new RangeError(`Trace ${label} array is too large`);
    return value.map(child => jsonValue(child, label, depth + 1));
  }
  const source = record(value, label);
  if (Object.keys(source).length > 10_000) throw new RangeError(`Trace ${label} object is too large`);
  const result: Record<string, unknown> = Object.create(null) as Record<string, unknown>;
  for (const key of Object.keys(source).sort()) {
    if (key.length > 512 || source[key] === undefined || typeof source[key] === "function" || typeof source[key] === "symbol") throw new TypeError(`Trace ${label} is not JSON data`);
    result[key] = jsonValue(source[key], label, depth + 1);
  }
  return result;
}
function canonical(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(",")}]`;
  const row = record(value, "canonical trace");
  return `{${Object.keys(row).sort().map(key => `${JSON.stringify(key)}:${canonical(row[key])}`).join(",")}}`;
}
function digest(value: unknown): string { return `sha256:${createHash("sha256").update(canonical(value), "utf8").digest("hex")}`; }
function cloneEvent(value: unknown, expectedRunId?: string): OrchestraEvent {
  const row = record(value, "trace event");
  for (const key of Object.keys(row)) if (!["seq", "runId", "timestampMs", "kind", "agentId", "branchId", "spanId", "payload"].includes(key)) throw new TypeError("Unknown trace event field");
  if (!Number.isSafeInteger(row.seq) || Number(row.seq) < 1 || typeof row.timestampMs !== "number" || !Number.isFinite(row.timestampMs) || row.timestampMs < 0) throw new TypeError("Invalid trace event sequence or time");
  const runId = boundedString(row.runId, "run ID", 200);
  if (expectedRunId !== undefined && runId !== expectedRunId) throw new Error("Trace bundle contains an event from a different run");
  if (typeof row.kind !== "string" || !EVENT_KINDS.has(row.kind as OrchestraEventKind)) throw new TypeError("Invalid trace event kind");
  const payload = jsonValue(row.payload, "event payload");
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) throw new TypeError("Trace event payload must be an object");
  return {
    seq: Number(row.seq), runId, timestampMs: row.timestampMs, kind: row.kind as OrchestraEventKind,
    ...(row.agentId === undefined ? {} : { agentId: boundedString(row.agentId, "agent ID", 200) }),
    ...(row.branchId === undefined ? {} : { branchId: boundedString(row.branchId, "branch ID", 200) }),
    ...(row.spanId === undefined ? {} : { spanId: boundedString(row.spanId, "span ID", 200) }),
    payload: payload as Record<string, unknown>,
  };
}
function validateEvents(runId: string, input: readonly OrchestraEvent[]): OrchestraEvent[] {
  if (!Array.isArray(input) || input.length > MAX_EVENTS) throw new RangeError("Trace event count exceeds the bundle limit");
  const events = input.map(event => cloneEvent(event, runId));
  for (let i = 1; i < events.length; i++) if (events[i]!.seq !== events[i - 1]!.seq + 1) throw new Error("Trace event sequence is not contiguous");
  const startedSpanIds = new Set<string>();
  for (const event of events) {
    if (event.kind !== "span.started") continue;
    const payloadId = event.payload.spanId;
    const spanId = event.spanId ?? (typeof payloadId === "string" ? payloadId : undefined);
    if (!spanId || spanId.length > 200) throw new TypeError("Trace span.started event has no valid span ID");
    if (startedSpanIds.has(spanId)) throw new Error(`Duplicate span ID '${spanId}' in trace events`);
    startedSpanIds.add(spanId);
  }
  return events;
}
function cloneSpan(value: TraceSpanRecord): TraceSpanNode {
  const row = record(value, "trace span");
  const spanId = boundedString(row.spanId, "span ID", 200);
  const name = boundedString(row.name, "span name", 500);
  const kind = row.kind as TraceSpanRecord["kind"];
  const status = row.status as TraceSpanRecord["status"];
  if (!SPAN_KINDS.has(kind) || !SPAN_STATUSES.has(status)) throw new TypeError("Invalid trace span kind or status");
  if (typeof row.startMs !== "number" || !Number.isFinite(row.startMs) || row.startMs < 0) throw new TypeError("Invalid trace span start time");
  const endMs = row.endMs;
  const durationMs = row.durationMs;
  if (endMs !== undefined && (typeof endMs !== "number" || !Number.isFinite(endMs) || endMs < row.startMs)) throw new TypeError("Invalid trace span end time");
  if (durationMs !== undefined && (typeof durationMs !== "number" || !Number.isFinite(durationMs) || durationMs < 0)) throw new TypeError("Invalid trace span duration");
  let attributes: Record<string, unknown> | undefined;
  if (row.attributes !== undefined) {
    const copied = jsonValue(row.attributes, "span attributes");
    if (!copied || typeof copied !== "object" || Array.isArray(copied)) throw new TypeError("Trace span attributes must be an object");
    attributes = copied as Record<string, unknown>;
  }
  const children: TraceSpanNode[] = [];
  return {
    spanId, name, kind, startMs: row.startMs,
    status,
    ...(row.parentSpanId === undefined ? {} : { parentSpanId: boundedString(row.parentSpanId, "parent span ID", 200) }),
    ...(row.branchId === undefined ? {} : { branchId: boundedString(row.branchId, "branch ID", 200) }),
    ...(row.agentId === undefined ? {} : { agentId: boundedString(row.agentId, "agent ID", 200) }),
    ...(endMs === undefined ? {} : { endMs: Number(endMs) }), ...(durationMs === undefined ? {} : { durationMs: Number(durationMs) }),
    ...(attributes === undefined ? {} : { attributes }), children,
  };
}
function freezeTree(node: TraceSpanNode): TraceSpanNode {
  for (const child of node.children) freezeTree(child);
  if (node.attributes) Object.freeze(node.attributes);
  Object.freeze(node.children);
  return Object.freeze(node);
}

/** Stable, validated tree projection. Missing parents remain explicit top-level orphan spans. */
export function buildSpanTree(spans: readonly TraceSpanRecord[]): readonly TraceSpanNode[] {
  if (!Array.isArray(spans) || spans.length > MAX_SPANS) throw new RangeError("Trace span count exceeds the tree limit");
  const nodes = new Map<string, TraceSpanNode>();
  for (const raw of spans) {
    const node = cloneSpan(raw);
    if (nodes.has(node.spanId)) throw new Error(`Duplicate trace span ID '${node.spanId}'`);
    nodes.set(node.spanId, node);
  }
  const roots: TraceSpanNode[] = [];
  for (const node of nodes.values()) {
    const parent = node.parentSpanId ? nodes.get(node.parentSpanId) : undefined;
    if (parent) (parent.children as TraceSpanNode[]).push(node);
    else roots.push(node);
  }
  const compare = (a: TraceSpanNode, b: TraceSpanNode) => a.startMs - b.startMs || a.spanId.localeCompare(b.spanId);
  for (const node of nodes.values()) (node.children as TraceSpanNode[]).sort(compare);
  roots.sort(compare);
  const visiting = new Set<string>(), visited = new Set<string>();
  const checkAcyclic = (node: TraceSpanNode, depth: number) => {
    if (depth > 256) throw new RangeError("Trace span tree depth exceeds 256");
    if (visiting.has(node.spanId)) throw new Error("Trace span parent cycle detected");
    if (visited.has(node.spanId)) return;
    visiting.add(node.spanId);
    for (const child of node.children) checkAcyclic(child, depth + 1);
    visiting.delete(node.spanId);
    visited.add(node.spanId);
  };
  for (const node of nodes.values()) checkAcyclic(node, 0);
  for (const root of roots) freezeTree(root);
  return Object.freeze(roots);
}

/** Deterministic checksummed event bundle. It contains no executable code or credentials. */
export function serializeTraceBundle(runId: string, input: readonly OrchestraEvent[]): string {
  const safeRunId = boundedString(runId, "run ID", 200);
  const events = validateEvents(safeRunId, input);
  const projection = replayEventLog(events, safeRunId);
  buildSpanTree(Object.values(projection.spans));
  const body = { format: "oi-orchestra-trace-v1" as const, runId: safeRunId, events };
  const envelope = { ...body, digest: digest(body) };
  const serialized = canonical(envelope);
  if (Buffer.byteLength(serialized, "utf8") > MAX_BUNDLE_BYTES) throw new RangeError("Trace bundle exceeds 16 MiB");
  return serialized;
}

/** Verify the bundle digest and canonical encoding before replaying the exact event fold. */
export function replayTraceBundle(serialized: string): ReplayedTraceBundle {
  if (typeof serialized !== "string" || Buffer.byteLength(serialized, "utf8") > MAX_BUNDLE_BYTES) throw new RangeError("Invalid or oversized trace bundle");
  const parsed = record(JSON.parse(serialized), "trace bundle");
  if (Object.keys(parsed).sort().join(",") !== "digest,events,format,runId" || parsed.format !== "oi-orchestra-trace-v1") throw new Error("Unsupported trace bundle format");
  const runId = boundedString(parsed.runId, "run ID", 200);
  const events = validateEvents(runId, parsed.events as readonly OrchestraEvent[]);
  const body = { format: "oi-orchestra-trace-v1" as const, runId, events };
  if (typeof parsed.digest !== "string" || parsed.digest !== digest(body)) throw new Error("Trace bundle checksum mismatch");
  const normalized = canonical({ ...body, digest: parsed.digest });
  if (normalized !== serialized) throw new Error("Trace bundle is not canonical JSON");
  const state = replayEventLog(events, runId);
  const tree = buildSpanTree(Object.values(state.spans));
  return Object.freeze({ format: "oi-orchestra-trace-v1" as const, runId, digest: parsed.digest, events: Object.freeze(events), state, tree });
}
