// Copyright (c) the project owner

import type {
  BranchOutcome,
  ExecutionMode,
  OrchestraEvent,
  OrchestraEventKind,
  OrchestraProjectedState,
  TraceSpanRecord,
} from "./types.js";

/**
 * Append-only event stream for a single orchestration run (or hydrated from an existing log).
 * Every event receives a strictly monotonic 1-based sequence number (`seq`).
 */
export const DEFAULT_EVENT_LOG_MAX_EVENTS = 4_096;
const HARD_MAX_EVENT_LOG_EVENTS = 65_536;

export class OrchestraEventLog {
  public readonly runId: string;
  private readonly eventsList: OrchestraEvent[] = [];
  private readonly listeners: Array<(ev: OrchestraEvent) => void> = [];
  private readonly maxEvents: number;
  private lastSequence = 0;
  private head = 0;

  constructor(runId: string, initialEvents: readonly OrchestraEvent[] = [], options: { maxEvents?: number } = {}) {
    this.runId = runId;
    this.maxEvents = options.maxEvents ?? DEFAULT_EVENT_LOG_MAX_EVENTS;
    if (!Number.isSafeInteger(this.maxEvents) || this.maxEvents < 1 || this.maxEvents > HARD_MAX_EVENT_LOG_EVENTS) {
      throw new RangeError(`maxEvents must be an integer from 1 to ${HARD_MAX_EVENT_LOG_EVENTS}`);
    }
    const retained = initialEvents.slice(-this.maxEvents);
    for (const ev of retained) this.eventsList.push(structuredClone(ev));
    this.lastSequence = initialEvents.at(-1)?.seq ?? 0;
  }

  append(input: {
    timestampMs: number;
    kind: OrchestraEventKind;
    agentId?: string;
    branchId?: string;
    spanId?: string;
    payload?: Record<string, unknown>;
  }): OrchestraEvent {
    const seq = ++this.lastSequence;
    const event: OrchestraEvent = {
      seq,
      runId: this.runId,
      timestampMs: input.timestampMs,
      kind: input.kind,
      ...(input.agentId ? { agentId: input.agentId } : {}),
      ...(input.branchId ? { branchId: input.branchId } : {}),
      ...(input.spanId ? { spanId: input.spanId } : {}),
      payload: input.payload ? structuredClone(input.payload) : {},
    };
    if (this.eventsList.length < this.maxEvents) this.eventsList.push(event);
    else {
      this.eventsList[this.head] = event;
      this.head = (this.head + 1) % this.maxEvents;
    }
    for (const fn of [...this.listeners]) {
      try { fn(structuredClone(event)); } catch { /* Observers are best-effort and cannot abort a committed append. */ }
    }
    return structuredClone(event);
  }

  subscribe(listener: (ev: OrchestraEvent) => void): () => void {
    this.listeners.push(listener);
    return () => {
      const idx = this.listeners.indexOf(listener);
      if (idx !== -1) this.listeners.splice(idx, 1);
    };
  }

  events(): readonly OrchestraEvent[] {
    return structuredClone(this.retainedEvents());
  }

  lastSeq(): number {
    return this.lastSequence;
  }

  project(): OrchestraProjectedState {
    return replayEventLog(this.retainedEvents(), this.runId);
  }

  private retainedEvents(): OrchestraEvent[] {
    if (this.head === 0) return this.eventsList;
    return Array.from({ length: this.eventsList.length }, (_, i) => this.eventsList[(this.head + i) % this.maxEvents]!);
  }
}

/**
 * Pure deterministic fold reconstructing the full `OrchestraProjectedState` solely from
 * an append-only sequence of `OrchestraEvent` records.
 */
export function replayEventLog(
  events: readonly OrchestraEvent[],
  fallbackRunId = "unknown-run",
): OrchestraProjectedState {
  const runId = events[0]?.runId ?? fallbackRunId;
  const state: OrchestraProjectedState = {
    runId,
    status: "idle",
    handoffChain: [],
    scratchpad: Object.create(null) as OrchestraProjectedState["scratchpad"],
    branches: Object.create(null) as OrchestraProjectedState["branches"],
    joinedOutputs: [],
    totalUsage: { tokens: 0, toolCalls: 0, wallTimeMs: 0, costUsd: 0 },
    spans: Object.create(null) as OrchestraProjectedState["spans"],
    lastSeq: 0,
    eventsTruncated: events.length > 0 && events[0]!.seq !== 1,
  };

  for (const ev of events) {
    state.lastSeq = ev.seq;

    switch (ev.kind) {
      case "run.started": {
        state.status = "running";
        if (typeof ev.payload.initialAgentId === "string") {
          state.activeAgentId = ev.payload.initialAgentId;
          state.handoffChain.push(ev.payload.initialAgentId);
        }
        break;
      }

      case "router.decided": {
        state.mode = ev.payload.mode as ExecutionMode;
        break;
      }

      case "span.started": {
        const spanId = ev.spanId ?? String(ev.payload.spanId ?? "");
        if (spanId) {
          const span: TraceSpanRecord = {
            spanId,
            ...(typeof ev.payload.parentSpanId === "string" ? { parentSpanId: ev.payload.parentSpanId } : {}),
            name: String(ev.payload.name ?? spanId),
            kind: (ev.payload.spanKind as TraceSpanRecord["kind"]) ?? "agent",
            ...(ev.branchId ? { branchId: ev.branchId } : {}),
            ...(ev.agentId ? { agentId: ev.agentId } : {}),
            startMs: ev.timestampMs,
            status: "running",
            ...(ev.payload.attributes ? { attributes: structuredClone(ev.payload.attributes as Record<string, unknown>) } : {}),
          };
          state.spans[spanId] = span;
        }
        break;
      }

      case "span.ended": {
        const spanId = ev.spanId ?? String(ev.payload.spanId ?? "");
        const existing = state.spans[spanId];
        if (existing) {
          existing.endMs = ev.timestampMs;
          existing.durationMs = Math.max(0, ev.timestampMs - existing.startMs);
          existing.status = (ev.payload.status as TraceSpanRecord["status"]) ?? "ok";
        }
        break;
      }

      case "agent.started": {
        if (ev.agentId && !ev.branchId) {
          state.activeAgentId = ev.agentId;
        }
        break;
      }

      case "model.responded": {
        const tokens = Number(ev.payload.tokensUsed ?? 0);
        const cost = Number(ev.payload.costUsd ?? 0);
        state.totalUsage.tokens += tokens;
        state.totalUsage.costUsd = Number((state.totalUsage.costUsd + cost).toFixed(6));
        break;
      }

      case "tool.called": {
        state.totalUsage.toolCalls += 1;
        break;
      }

      case "scratchpad.updated": {
        const key = String(ev.payload.key ?? "");
        if (key) {
          state.scratchpad[key] = structuredClone(ev.payload.value);
        }
        break;
      }

      case "agent.handoff": {
        const toAgent = String(ev.payload.toAgentId ?? "");
        if (toAgent) {
          state.activeAgentId = toAgent;
          state.handoffChain.push(toAgent);
        }
        break;
      }

      case "guardrail.tripped": {
        state.trippedGuardrailId = String(ev.payload.guardrailId ?? "");
        if (!ev.branchId) {
          state.status = "guardrail_tripped";
          state.errorReason = String(ev.payload.reason ?? "Guardrail tripped");
        }
        break;
      }

      case "branch.completed": {
        const outcome = ev.payload.outcome as BranchOutcome | undefined;
        if (outcome) {
          state.branches[outcome.branchId] = structuredClone(outcome);
        }
        break;
      }

      case "fanout.joined": {
        const outputs = ev.payload.orderedOutputs as string[] | undefined;
        if (Array.isArray(outputs)) {
          state.joinedOutputs = [...outputs];
        }
        break;
      }

      case "budget.exhausted": {
        if (!ev.branchId) {
          state.status = "budget_exhausted";
          state.errorReason = String(ev.payload.reason ?? "Budget exhausted");
        }
        break;
      }

      case "run.cancelled": {
        state.status = "cancelled";
        state.errorReason = String(ev.payload.reason ?? "Cancelled");
        break;
      }

      case "run.completed": {
        state.status = "completed";
        if (typeof ev.payload.finalOutput === "string") {
          state.finalOutput = ev.payload.finalOutput;
        }
        if (typeof ev.payload.wallTimeMs === "number") {
          state.totalUsage.wallTimeMs = ev.payload.wallTimeMs;
        }
        break;
      }

      case "run.failed": {
        if (state.status === "running" || state.status === "idle") {
          state.status = "failed";
        }
        state.errorReason = String(ev.payload.reason ?? "Run failed");
        break;
      }

      default:
        break;
    }
  }

  return state;
}

// ---------------------------------------------------------------------------
// Typed Shared Scratchpad
// ---------------------------------------------------------------------------

export interface ScratchpadSlotValidator<T> {
  validate(value: unknown): value is T;
  description?: string;
}

export type ScratchpadSchema<S extends Record<string, unknown>> = {
  [K in keyof S]: ScratchpadSlotValidator<S[K]>;
};

/**
 * Shared typed scratchpad enforcing runtime slot validation and emitting `scratchpad.updated`
 * events onto the run's `OrchestraEventLog` on every write.
 */
export class TypedScratchpad<S extends Record<string, unknown> = Record<string, unknown>> {
  private readonly schema: ScratchpadSchema<S>;
  private readonly store = new Map<keyof S, unknown>();
  private onWrite?: (key: string, value: unknown) => void;

  constructor(schema: ScratchpadSchema<S>, initialValues?: Partial<S>) {
    this.schema = schema;
    if (initialValues) {
      for (const [k, v] of Object.entries(initialValues)) {
        if (v !== undefined) {
          this.set(k as keyof S, v as S[keyof S]);
        }
      }
    }
  }

  bindLogger(fn: (key: string, value: unknown) => void): void {
    this.onWrite = fn;
  }

  set<K extends keyof S>(key: K, value: S[K]): void {
    const validator = this.schema[key];
    if (!validator) {
      throw new Error(`Unknown scratchpad slot '${String(key)}'`);
    }
    if (!validator.validate(value)) {
      throw new TypeError(`Invalid value written to scratchpad slot '${String(key)}'`);
    }
    const cloned = structuredClone(value);
    this.store.set(key, cloned);
    this.onWrite?.(String(key), cloned);
  }

  setUntypedFromModel(key: string, value: unknown): void {
    if (!(key in this.schema)) {
      throw new Error(`Unknown scratchpad slot '${key}'`);
    }
    this.set(key as keyof S, value as S[keyof S]);
  }

  get<K extends keyof S>(key: K): S[K] | undefined {
    const val = this.store.get(key);
    return val === undefined ? undefined : structuredClone(val as S[K]);
  }

  snapshot(): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of this.store.entries()) {
      out[String(k)] = structuredClone(v);
    }
    return out;
  }

  hydrate(raw: Record<string, unknown>): void {
    this.store.clear();
    for (const [k, v] of Object.entries(raw)) {
      if (k in this.schema) {
        const validator = this.schema[k as keyof S];
        if (validator && validator.validate(v)) {
          this.store.set(k as keyof S, structuredClone(v));
        }
      }
    }
  }
}

export const SlotTypes = {
  string: (): ScratchpadSlotValidator<string> => ({
    validate: (v): v is string => typeof v === "string",
    description: "string",
  }),
  number: (): ScratchpadSlotValidator<number> => ({
    validate: (v): v is number => typeof v === "number" && Number.isFinite(v),
    description: "finite number",
  }),
  boolean: (): ScratchpadSlotValidator<boolean> => ({
    validate: (v): v is boolean => typeof v === "boolean",
    description: "boolean",
  }),
  stringArray: (): ScratchpadSlotValidator<string[]> => ({
    validate: (v): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string"),
    description: "string[]",
  }),
  record: (): ScratchpadSlotValidator<Record<string, unknown>> => ({
    validate: (v): v is Record<string, unknown> => typeof v === "object" && v !== null && !Array.isArray(v),
    description: "Record<string, unknown>",
  }),
};
