// Copyright (c) the project owner
import { Worker } from "node:worker_threads";

/**
 * Clock interface compatible with SystemClock, performance.now(), and deterministic FakeClock.
 */
const settledAbort = Object.freeze(new DOMException("Tool operation settled", "AbortError"));
// Successful tool completion cancels its timer; reuse only this internal reason.
const abortError = (signal?: AbortSignal) => signal?.reason === settledAbort
  ? settledAbort : new DOMException("Aborted", "AbortError");

export interface PerfClock {
  nowMs(): number;
  sleep(ms: number, signal?: AbortSignal, opts?: { unref?: boolean }): Promise<void>;
}

export class HighResSystemClock implements PerfClock {
  nowMs(): number {
    return performance.now();
  }

  sleep(ms: number, signal?: AbortSignal, opts?: { unref?: boolean }): Promise<void> {
    if (ms <= 0) return Promise.resolve();
    return new Promise<void>((resolve, reject) => {
      if (signal?.aborted) {
        reject(abortError(signal));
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
        reject(abortError(signal));
      };
      signal?.addEventListener("abort", onAbort, { once: true });
    });
  }
}

interface FakeTimer {
  id: number;
  wakeAtMs: number;
  unref: boolean;
  resolve: () => void;
  reject: (err: unknown) => void;
  signal?: AbortSignal;
  onAbort?: () => void;
}

/**
 * Deterministic auto-advancing fake clock so parallel timeouts, concurrency limiters,
 * and TTL expirations run in microseconds with zero real wall-clock sleep.
 */
export class FakePerfClock implements PerfClock {
  private currentMs: number;
  private nextId = 1;
  private timers: FakeTimer[] = [];
  private pumping = false;
  private readonly autoAdvance: boolean;

  constructor(initialMs = 0, opts: { autoAdvance?: boolean } = {}) {
    this.currentMs = initialMs;
    this.autoAdvance = opts.autoAdvance ?? true;
  }

  nowMs(): number {
    return this.currentMs;
  }

  advanceBy(deltaMs: number): void {
    if (deltaMs < 0) throw new Error("Cannot rewind FakePerfClock");
    this.advanceTo(this.currentMs + deltaMs);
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
      return Promise.reject(abortError(signal));
    }
    const clamped = Math.max(0, ms);
    return new Promise<void>((resolve, reject) => {
      const id = this.nextId++;
      const entry: FakeTimer = {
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
          reject(abortError(signal));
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
    let depth = 0;
    const drain = () => {
      depth += 1;
      if (depth < 8) {
        queueMicrotask(drain);
        return;
      }
      this.pumping = false;
      if (!this.timers.some((t) => !t.unref) || this.timers.length === 0) return;
      this.timers.sort((a, b) => a.wakeAtMs - b.wakeAtMs || a.id - b.id);
      this.advanceTo(this.timers[0]!.wakeAtMs);
      if (this.timers.some((t) => !t.unref)) {
        this.schedulePump();
      }
    };
    queueMicrotask(drain);
  }
}

function linkAbortSignal(parent?: AbortSignal): { controller: AbortController; cleanup: () => void } {
  const controller = new AbortController();
  if (!parent) return { controller, cleanup: () => {} };
  if (parent.aborted) {
    controller.abort(parent.reason);
    return { controller, cleanup: () => {} };
  }
  const onAbort = () => controller.abort(parent.reason);
  parent.addEventListener("abort", onAbort, { once: true });
  return {
    controller,
    cleanup: () => parent.removeEventListener("abort", onAbort),
  };
}

/**
 * Bounded semaphore / concurrency limiter tracking peak in-flight tasks and supporting
 * immediate queue eviction if a caller's `AbortSignal` fires while waiting for a slot.
 */
export class ConcurrencyLimiter {
  public readonly concurrency: number;
  private active = 0;
  private peakActiveCount = 0;
  private readonly maxQueue: number;
  private readonly queue: Array<{
    grant: () => void;
    reject: (err: unknown) => void;
    signal?: AbortSignal;
    onAbort?: () => void;
  }> = [];

  constructor(concurrency: number, options: { maxQueue?: number } = {}) {
    if (!Number.isInteger(concurrency) || concurrency < 1) throw new RangeError(`concurrency must be an integer >= 1, got ${concurrency}`);
    const maxQueue = options.maxQueue ?? 1_024;
    if (!Number.isSafeInteger(maxQueue) || maxQueue < 0 || maxQueue > 65_536) throw new RangeError("maxQueue must be an integer from 0 to 65536");
    this.concurrency = concurrency;
    this.maxQueue = maxQueue;
  }

  activeCount(): number {
    return this.active;
  }

  pendingCount(): number {
    return this.queue.length;
  }

  peakActive(): number {
    return this.peakActiveCount;
  }

  async run<T>(fn: () => Promise<T>, signal?: AbortSignal): Promise<T> {
    await this.acquire(signal);
    try {
      return await fn();
    } finally {
      this.release();
    }
  }

  private acquire(signal?: AbortSignal): Promise<void> {
    if (signal?.aborted) {
      return Promise.reject(abortError(signal));
    }
    if (this.active < this.concurrency) {
      this.active += 1;
      if (this.active > this.peakActiveCount) this.peakActiveCount = this.active;
      return Promise.resolve();
    }

    if (this.queue.length >= this.maxQueue) return Promise.reject(new RangeError("ConcurrencyLimiter waiter limit reached"));
    return new Promise<void>((resolve, reject) => {
      const waiter: {
        grant: () => void;
        reject: (err: unknown) => void;
        signal?: AbortSignal;
        onAbort?: () => void;
      } = {
        grant: () => {
          if (waiter.signal && waiter.onAbort) {
            waiter.signal.removeEventListener("abort", waiter.onAbort);
          }
          this.active += 1;
          if (this.active > this.peakActiveCount) this.peakActiveCount = this.active;
          resolve();
        },
        reject,
        signal,
      };

      if (signal) {
        const onAbort = () => {
          const idx = this.queue.indexOf(waiter);
          if (idx !== -1) this.queue.splice(idx, 1);
          reject(abortError(signal));
        };
        waiter.onAbort = onAbort;
        signal.addEventListener("abort", onAbort, { once: true });
      }

      this.queue.push(waiter);
    });
  }

  private release(): void {
    this.active -= 1;
    while (this.queue.length > 0 && this.active < this.concurrency) {
      const next = this.queue.shift()!;
      if (next.signal?.aborted) continue;
      next.grant();
      break;
    }
  }
}

export interface IsolatedToolWorker {
  /** Absolute file: URL of a trusted module containing the tool implementation. */
  moduleUrl: string;
  /** Named export called with the structured-cloneable input in the worker thread. */
  exportName: string;
  input?: unknown;
}

interface ParallelToolTaskBase {
  id: string;
  toolName: string;
  timeoutMs?: number;
}

/** Callback tasks are cooperative; module-backed tasks run in a disposable worker that can be hard-terminated. */
export type ParallelToolTask<T = unknown> = ParallelToolTaskBase & (
  | { execute: (ctx: { signal: AbortSignal }) => Promise<T>; worker?: never }
  | { worker: IsolatedToolWorker; execute?: never }
);

const isolatedWorkerBootstrap = `
const { parentPort, workerData } = require("node:worker_threads");
(async () => {
  try {
    const module = await import(workerData.moduleUrl);
    const execute = module[workerData.exportName];
    if (typeof execute !== "function") throw new TypeError("Isolated tool export is not callable");
    const value = await execute(workerData.input);
    parentPort.postMessage({ ok: true, value });
  } catch (error) {
    parentPort.postMessage({ ok: false, error: {
      name: error && typeof error.name === "string" ? error.name : "Error",
      message: error && typeof error.message === "string" ? error.message : String(error),
    } });
  }
})();
`;

function executeIsolatedTool<T>(task: IsolatedToolWorker, signal: AbortSignal): Promise<T> {
  if (signal.aborted) return Promise.reject(abortError(signal));
  let moduleUrl: string;
  try {
    const url = new URL(task.moduleUrl);
    if (url.protocol !== "file:") throw new TypeError("Isolated tool modules must use a file: URL");
    if (!task.exportName) throw new TypeError("Isolated tool export name is required");
    moduleUrl = url.href;
  } catch (error) { return Promise.reject(error); }

  const worker = new Worker(isolatedWorkerBootstrap, {
    eval: true,
    workerData: { moduleUrl, exportName: task.exportName, input: task.input },
  });
  return new Promise<T>((resolve, reject) => {
    let settled = false;
    const cleanup = () => {
      signal.removeEventListener("abort", onAbort);
      worker.removeListener("message", onMessage);
      worker.removeListener("error", onError);
      worker.removeListener("exit", onExit);
    };
    const terminateThen = (settle: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener("abort", onAbort);
      void worker.terminate().then(() => { cleanup(); settle(); }, error => { cleanup(); reject(error); });
    };
    const fail = (error: Error) => terminateThen(() => reject(error));
    const onMessage = (message: unknown) => {
      if (!message || typeof message !== "object" || !("ok" in message) || typeof message.ok !== "boolean") {
        fail(new Error("Invalid isolated tool worker response"));
        return;
      }
      const reply = message as { ok: boolean; value?: T; error?: { name?: unknown; message?: unknown } };
      if (reply.ok) terminateThen(() => resolve(reply.value as T));
      else {
        const error = new Error(typeof reply.error?.message === "string" ? reply.error.message : "Isolated tool failed");
        if (typeof reply.error?.name === "string") error.name = reply.error.name;
        fail(error);
      }
    };
    const onError = (error: Error) => fail(error);
    const onExit = (code: number) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Isolated tool worker exited without a result (code ${code})`));
    };
    const onAbort = () => fail(abortError(signal));
    worker.on("message", onMessage);
    worker.once("error", onError);
    worker.once("exit", onExit);
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
  });
}

export type ParallelToolItemResult<T = unknown> =
  | { id: string; toolName: string; status: "ok"; value: T; durationMs: number }
  | { id: string; toolName: string; status: "timed_out"; error: string; durationMs: number }
  | { id: string; toolName: string; status: "cancelled"; error: string; durationMs: number }
  | { id: string; toolName: string; status: "error"; error: string; durationMs: number };

export interface RunParallelToolsOptions {
  concurrency?: number;
  defaultTimeoutMs?: number;
  signal?: AbortSignal;
  clock?: PerfClock;
}

/**
 * Execute multiple tool calls in parallel under a `ConcurrencyLimiter`, with independent
 * per-tool timeouts and parent `AbortSignal` propagation. Preserves input array order.
 */
export async function runParallelTools<T = unknown>(
  tasks: readonly ParallelToolTask<T>[],
  opts: RunParallelToolsOptions = {},
): Promise<{
  results: ParallelToolItemResult<T>[];
  wallTimeMs: number;
  peakConcurrency: number;
}> {
  const clock = opts.clock ?? new HighResSystemClock();
  const limiter = new ConcurrencyLimiter(opts.concurrency ?? Math.max(1, tasks.length));
  const batchStart = clock.nowMs();

  const results = await Promise.all(
    tasks.map((task): Promise<ParallelToolItemResult<T>> =>
      limiter
        .run<ParallelToolItemResult<T>>(async (): Promise<ParallelToolItemResult<T>> => {
          const start = clock.nowMs();
          const timeoutMs = task.timeoutMs ?? opts.defaultTimeoutMs;
          const { controller, cleanup } = linkAbortSignal(opts.signal);
          let timedOut = false;

          const hasDeadline = timeoutMs !== undefined && timeoutMs > 0;
          const expire = () => {
            if (!controller.signal.aborted) {
              timedOut = true;
              controller.abort(new Error(`Tool '${task.toolName}' timed out after ${timeoutMs}ms`));
            }
          };
          if (hasDeadline) void clock.sleep(timeoutMs, controller.signal, { unref: true }).then(expire).catch(() => {});

          try {
            const value = task.worker
              ? await executeIsolatedTool<T>(task.worker, controller.signal)
              : await task.execute({ signal: controller.signal });
            // The timer callback can be delayed or the task can ignore its signal.
            if (hasDeadline && clock.nowMs() - start >= timeoutMs) expire();
            controller.signal.throwIfAborted();
            cleanup();
            if (!controller.signal.aborted) controller.abort(settledAbort);
            return {
              id: task.id,
              toolName: task.toolName,
              status: "ok",
              value,
              durationMs: Math.max(0, clock.nowMs() - start),
            };
          } catch (err) {
            if (hasDeadline && clock.nowMs() - start >= timeoutMs) expire();
            cleanup();
            if (!controller.signal.aborted) controller.abort(settledAbort);
            const durationMs = Math.max(0, clock.nowMs() - start);
            if (timedOut) {
              return {
                id: task.id,
                toolName: task.toolName,
                status: "timed_out",
                error: `Timed out after ${timeoutMs}ms`,
                durationMs,
              };
            }
            if (opts.signal?.aborted || (err instanceof DOMException && err.name === "AbortError")) {
              return {
                id: task.id,
                toolName: task.toolName,
                status: "cancelled",
                error: "Cancelled",
                durationMs,
              };
            }
            return {
              id: task.id,
              toolName: task.toolName,
              status: "error",
              error: err instanceof Error ? err.message : String(err),
              durationMs,
            };
          }
        }, opts.signal)
        .catch((_err): ParallelToolItemResult<T> => ({
          id: task.id,
          toolName: task.toolName,
          status: "cancelled",
          error: "Cancelled while queued",
          durationMs: 0,
        })),
    ),
  );

  return {
    results,
    wallTimeMs: Math.max(0, clock.nowMs() - batchStart),
    peakConcurrency: limiter.peakActive(),
  };
}

// ---------------------------------------------------------------------------
// Fan-Out / Fan-In with Partial Results
// ---------------------------------------------------------------------------

export interface FanOutBranchTask<T> {
  branchId: string;
  timeoutMs?: number;
  run: (ctx: { signal: AbortSignal }) => Promise<T>;
}

export interface PartialFanOutResult<T> {
  status: "all_succeeded" | "partial" | "all_failed" | "cancelled";
  /** Values from succeeded branches in declaration order (`branchId` + `value`). */
  succeeded: Array<{ branchId: string; index: number; value: T; durationMs: number }>;
  /** Failures / timeouts / cancellations with reasons. */
  failed: Array<{
    branchId: string;
    index: number;
    reason: string;
    kind: "error" | "timed_out" | "cancelled";
    durationMs: number;
  }>;
  /** Declaration-ordered union across all branches. */
  ordered: Array<
    | { branchId: string; index: number; ok: true; value: T; durationMs: number }
    | { branchId: string; index: number; ok: false; kind: "error" | "timed_out" | "cancelled"; reason: string; durationMs: number }
  >;
  wallTimeMs: number;
}

/**
 * Execute branches in parallel and fan-in partial results cleanly even when some branches
 * throw or time out, never discarding healthy sibling results.
 */
export async function fanOutWithPartialResults<T>(
  branches: readonly FanOutBranchTask<T>[],
  opts: { concurrency?: number; defaultTimeoutMs?: number; signal?: AbortSignal; clock?: PerfClock } = {},
): Promise<PartialFanOutResult<T>> {
  const batch = await runParallelTools<T>(
    branches.map((b) => ({
      id: b.branchId,
      toolName: b.branchId,
      timeoutMs: b.timeoutMs,
      execute: b.run,
    })),
    opts,
  );

  const succeeded: PartialFanOutResult<T>["succeeded"] = [];
  const failed: PartialFanOutResult<T>["failed"] = [];
  const ordered: PartialFanOutResult<T>["ordered"] = [];

  batch.results.forEach((r, index) => {
    if (r.status === "ok") {
      succeeded.push({ branchId: r.id, index, value: r.value, durationMs: r.durationMs });
      ordered.push({ branchId: r.id, index, ok: true, value: r.value, durationMs: r.durationMs });
    } else {
      failed.push({
        branchId: r.id,
        index,
        reason: r.error,
        kind: r.status,
        durationMs: r.durationMs,
      });
      ordered.push({
        branchId: r.id,
        index,
        ok: false,
        kind: r.status,
        reason: r.error,
        durationMs: r.durationMs,
      });
    }
  });

  let status: PartialFanOutResult<T>["status"];
  if (opts.signal?.aborted && succeeded.length === 0) {
    status = "cancelled";
  } else if (failed.length === 0) {
    status = "all_succeeded";
  } else if (succeeded.length > 0) {
    status = "partial";
  } else {
    status = "all_failed";
  }

  return {
    status,
    succeeded,
    failed,
    ordered,
    wallTimeMs: batch.wallTimeMs,
  };
}
