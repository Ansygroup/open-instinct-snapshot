// Copyright (c) the project owner

import type {
  ModelPort,
  ModelTurnRequest,
  ModelTurnResponse,
  ToolCallInstruction,
  HandoffInstruction,
} from "./types.js";

/**
 * Abstract clock port for deterministic timing, span duration measurement, and virtual latency.
 */
export interface Clock {
  nowMs(): number;
  sleep(ms: number, signal?: AbortSignal, opts?: { unref?: boolean }): Promise<void>;
}

export class SystemClock implements Clock {
  nowMs(): number {
    return Date.now();
  }

  sleep(ms: number, signal?: AbortSignal, opts?: { unref?: boolean }): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(new DOMException("Aborted", "AbortError"));
        return;
      }
      const timer = setTimeout(() => {
        signal?.removeEventListener("abort", onAbort);
        resolve();
      }, ms);
      if (opts?.unref && typeof timer.unref === "function") {
        timer.unref();
      }
      const onAbort = () => {
        clearTimeout(timer);
        reject(new DOMException("Aborted", "AbortError"));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

interface ScheduledTimer {
  id: number;
  wakeAtMs: number;
  unref: boolean;
  resolve: () => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * Deterministic virtual clock with auto-advancing `sleep()` queues so concurrent parallel
 * tasks complete in exact simulated wall-clock order without real delays!
 *
 * When multiple concurrent tasks call `clock.sleep(latencyMs)`, a microtask pump advances
 * virtual time to the earliest pending timer step-by-step until all active timers settle
 * or abort.
 */
export class VirtualClock implements Clock {
  private currentMs: number;
  private nextTimerId = 1;
  private timers: ScheduledTimer[] = [];
  private pumping = false;
  private readonly autoAdvance: boolean;

  constructor(initialMs = 1_700_000_000_000, opts: { autoAdvance?: boolean } = {}) {
    this.currentMs = initialMs;
    this.autoAdvance = opts.autoAdvance ?? true;
  }

  nowMs(): number {
    return this.currentMs;
  }

  advanceBy(deltaMs: number): void {
    if (deltaMs < 0) throw new Error("Cannot rewind VirtualClock");
    const target = this.currentMs + deltaMs;
    this.advanceTo(target);
  }

  advanceTo(targetMs: number): void {
    while (true) {
      this.timers.sort((a, b) => a.wakeAtMs - b.wakeAtMs || a.id - b.id);
      const next = this.timers[0];
      if (!next || next.wakeAtMs > targetMs) break;
      this.timers.shift();
      this.currentMs = next.wakeAtMs;
      if (next.signal && next.onAbort) {
        next.signal.removeEventListener("abort", next.onAbort);
      }
      next.resolve();
    }
    if (targetMs > this.currentMs) {
      this.currentMs = targetMs;
    }
  }

  sleep(ms: number, signal?: AbortSignal, opts?: { unref?: boolean }): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(new DOMException("Aborted", "AbortError"));
    }
    const clamped = Math.max(0, ms);
    return new Promise<void>((resolve, reject) => {
      const id = this.nextTimerId++;
      const entry: ScheduledTimer = {
        id,
        wakeAtMs: this.currentMs + clamped,
        unref: Boolean(opts?.unref),
        resolve,
        reject,
        signal,
      };
      if (signal) {
        const onAbort = () => {
          const idx = this.timers.findIndex((t) => t.id === id);
          if (idx !== -1) this.timers.splice(idx, 1);
          reject(new DOMException("Aborted", "AbortError"));
        };
        entry.onAbort = onAbort;
        signal.addEventListener("abort", onAbort, { once: true });
      }
      this.timers.push(entry);
      if (this.autoAdvance) {
        this.schedulePump();
      }
    });
  }

  private schedulePump(): void {
    if (this.pumping) return;
    this.pumping = true;
    // Allow microtask chains from resolved promises (e.g. failFast aborting siblings or starting next step)
    // to settle completely before advancing virtual time to the next active timer!
    let depth = 0;
    const drain = () => {
      depth += 1;
      if (depth < 8) {
        queueMicrotask(drain);
        return;
      }
      this.pumping = false;
      const hasRefTimer = this.timers.some((t) => !t.unref);
      if (!hasRefTimer || this.timers.length === 0) return;
      this.timers.sort((a, b) => a.wakeAtMs - b.wakeAtMs || a.id - b.id);
      const earliest = this.timers[0]!;
      this.advanceTo(earliest.wakeAtMs);
      if (this.timers.some((t) => !t.unref)) {
        this.schedulePump();
      }
    };
    queueMicrotask(drain);
  }
}

export interface FakeModelScriptRule {
  matchAgentId?: string;
  matchBranchId?: string;
  matchInputIncludes?: string;
  /** Only match when toolObservations count equals this number (useful for tool-call -> final-answer 2-step scripts). */
  whenObservationCount?: number;
  latencyMs?: number;
  tokensUsed?: number;
  costUsd?: number;
  text: string | ((req: ModelTurnRequest) => string);
  toolCalls?: readonly ToolCallInstruction[];
  handoff?: HandoffInstruction;
  scratchpadWrites?: Record<string, unknown>;
}

/**
 * Deterministic `FakeModel` test harness supporting scripted responses, simulated latency
 * via `Clock`, tool calls, handoffs, scratchpad writes, and mid-call abort handling.
 */
export class FakeModel implements ModelPort {
  private readonly clock: Clock;
  private readonly rules: FakeModelScriptRule[];
  public readonly recordedRequests: ModelTurnRequest[] = [];

  constructor(clock: Clock, rules: readonly FakeModelScriptRule[] = []) {
    this.clock = clock;
    this.rules = [...rules];
  }

  addRule(rule: FakeModelScriptRule): void {
    this.rules.push(rule);
  }

  async generate(req: ModelTurnRequest): Promise<ModelTurnResponse> {
    this.recordedRequests.push(req);
    if (req.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    const matched = this.rules.find((r) => {
      if (r.matchAgentId && r.matchAgentId !== req.agentId) return false;
      if (r.matchBranchId && r.matchBranchId !== req.branchId) return false;
      if (r.matchInputIncludes && !req.input.includes(r.matchInputIncludes)) return false;
      if (r.whenObservationCount !== undefined && req.toolObservations.length !== r.whenObservationCount) {
        return false;
      }
      return true;
    });

    const latencyMs = matched?.latencyMs ?? 10;
    if (latencyMs > 0) {
      await this.clock.sleep(latencyMs, req.signal);
    }

    if (req.signal.aborted) {
      throw new DOMException("Aborted", "AbortError");
    }

    if (!matched) {
      return {
        text: `[${req.agentId}] processed: ${req.input}`,
        tokensUsed: 25,
        costUsd: 0.001,
      };
    }

    const text = typeof matched.text === "function" ? matched.text(req) : matched.text;
    return {
      text,
      tokensUsed: matched.tokensUsed ?? 40,
      costUsd: matched.costUsd ?? 0.002,
      ...(matched.toolCalls ? { toolCalls: matched.toolCalls } : {}),
      ...(matched.handoff ? { handoff: matched.handoff } : {}),
      ...(matched.scratchpadWrites ? { scratchpadWrites: matched.scratchpadWrites } : {}),
    };
  }
}
