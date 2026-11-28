// Copyright (c) the project owner

import { HighResSystemClock, type PerfClock } from "./parallel.js";

/**
 * Bounded async-iterable stream (`BackpressureStream<T>`) for token and event streaming.
 *
 * - `push(item)` resolves immediately while buffered count < `highWaterMark`, and returns a
 *   pending Promise (applying true backpressure to the producer!) once the buffer reaches
 *   `highWaterMark`, resuming as soon as the consumer pulls items.
 * - Zero dropped tokens/events; clean `close()` and `abort(err)` propagation.
 */
export class BackpressureStream<T> implements AsyncIterable<T> {
  public readonly highWaterMark: number;
  private readonly buffer: T[] = [];
  private readonly maxPendingConsumers: number;
  private readonly maxBlockedProducers: number;
  private readonly pendingConsumers: Array<{
    resolve: (res: IteratorResult<T>) => void;
    reject: (err: unknown) => void;
  }> = [];
  private readonly blockedProducers: Array<{
    resolve: () => void;
    reject: (err: unknown) => void;
  }> = [];
  private closed = false;
  private abortError: unknown = undefined;
  private pauseCount = 0;

  constructor(opts: { highWaterMark?: number; maxPendingConsumers?: number; maxBlockedProducers?: number } = {}) {
    const hwm = opts.highWaterMark ?? 16;
    const consumers = opts.maxPendingConsumers ?? 1_024;
    const producers = opts.maxBlockedProducers ?? 1_024;
    if (!Number.isInteger(hwm) || hwm < 1) throw new RangeError(`highWaterMark must be an integer >= 1, got ${hwm}`);
    if (!Number.isSafeInteger(consumers) || consumers < 0 || consumers > 65_536) throw new RangeError("maxPendingConsumers must be an integer from 0 to 65536");
    if (!Number.isSafeInteger(producers) || producers < 0 || producers > 65_536) throw new RangeError("maxBlockedProducers must be an integer from 0 to 65536");
    this.highWaterMark = hwm;
    this.maxPendingConsumers = consumers;
    this.maxBlockedProducers = producers;
  }

  bufferedCount(): number {
    return this.buffer.length;
  }

  pendingConsumerCount(): number { return this.pendingConsumers.length; }
  blockedProducerCount(): number { return this.blockedProducers.length; }

  backpressurePauses(): number {
    return this.pauseCount;
  }

  isClosed(): boolean {
    return this.closed;
  }

  async push(item: T): Promise<void> {
    if (this.abortError !== undefined) {
      throw this.abortError;
    }
    if (this.closed) {
      throw new Error("Cannot push to a closed BackpressureStream");
    }

    // Direct handoff if a consumer is already awaiting next()
    if (this.pendingConsumers.length > 0) {
      const waiter = this.pendingConsumers.shift()!;
      waiter.resolve({ value: item, done: false });
      return;
    }

    if (this.buffer.length >= this.highWaterMark && this.blockedProducers.length >= this.maxBlockedProducers) {
      throw new RangeError("BackpressureStream blocked-producer limit reached");
    }
    this.buffer.push(item);
    if (this.buffer.length < this.highWaterMark) return;
    if (this.blockedProducers.length >= this.maxBlockedProducers) {
      this.buffer.pop();
      throw new RangeError("BackpressureStream blocked-producer limit reached");
    }

    // The item remains inside the capped buffer while this producer waits for a drain.
    this.pauseCount += 1;
    return new Promise<void>((resolve, reject) => {
      this.blockedProducers.push({ resolve, reject });
    });
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    while (this.pendingConsumers.length > 0) {
      this.pendingConsumers.shift()!.resolve({ value: undefined as unknown as T, done: true });
    }
    while (this.blockedProducers.length > 0) {
      this.blockedProducers.shift()!.resolve();
    }
  }

  abort(reason: unknown = new Error("Stream aborted")): void {
    if (this.abortError !== undefined || this.closed) return;
    this.abortError = reason;
    this.closed = true;
    this.buffer.length = 0;
    while (this.pendingConsumers.length > 0) {
      this.pendingConsumers.shift()!.reject(reason);
    }
    while (this.blockedProducers.length > 0) {
      this.blockedProducers.shift()!.reject(reason);
    }
  }

  next(): Promise<IteratorResult<T>> {
    if (this.buffer.length > 0) {
      const item = this.buffer.shift()!;
      // Unblock one waiting producer if buffer dropped below highWaterMark
      if (this.buffer.length < this.highWaterMark && this.blockedProducers.length > 0) {
        this.blockedProducers.shift()!.resolve();
      }
      return Promise.resolve({ value: item, done: false });
    }

    if (this.abortError !== undefined) {
      return Promise.reject(this.abortError);
    }

    if (this.closed) {
      return Promise.resolve({ value: undefined as unknown as T, done: true });
    }

    if (this.pendingConsumers.length >= this.maxPendingConsumers) {
      return Promise.reject(new RangeError("BackpressureStream pending-consumer limit reached"));
    }
    return new Promise<IteratorResult<T>>((resolve, reject) => {
      this.pendingConsumers.push({ resolve, reject });
    });
  }

  [Symbol.asyncIterator](): AsyncIterator<T> {
    return {
      next: () => this.next(),
      return: async () => {
        this.close();
        return { value: undefined as unknown as T, done: true };
      },
    };
  }
}

// ---------------------------------------------------------------------------
// TTL + LRU Cache Layer (Tool Results, Memory Lookups, Language Detection)
// ---------------------------------------------------------------------------

interface CacheRecord<V> {
  value: V;
  expiresAtMs: number;
  tags: readonly string[];
}

export interface TtlCacheStats {
  hits: number;
  misses: number;
  evictions: number;
  invalidations: number;
  size: number;
}

/**
 * Bounded LRU + TTL cache with single-flight `getOrCompute`, namespace/prefix/tag invalidation,
 * and deterministic clock injection.
 */
export class TtlCache<V = unknown> {
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly clock: PerfClock;
  /** JavaScript `Map` preserves insertion order -> delete+set moves key to MRU tail in O(1). */
  private readonly map = new Map<string, CacheRecord<V>>();
  private readonly inflight = new Map<string, Promise<V>>();

  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private invalidations = 0;

  constructor(opts: { maxEntries?: number; defaultTtlMs?: number; clock?: PerfClock } = {}) {
    this.maxEntries = opts.maxEntries ?? 512;
    this.defaultTtlMs = opts.defaultTtlMs ?? 30_000;
    this.clock = opts.clock ?? new HighResSystemClock();
  }

  get(key: string): V | undefined {
    const rec = this.map.get(key);
    if (!rec) {
      this.misses += 1;
      return undefined;
    }
    if (this.clock.nowMs() >= rec.expiresAtMs) {
      this.map.delete(key);
      this.misses += 1;
      return undefined;
    }
    // Refresh LRU position
    this.map.delete(key);
    this.map.set(key, rec);
    this.hits += 1;
    return rec.value;
  }

  set(key: string, value: V, opts?: { ttlMs?: number; tags?: readonly string[] }): void {
    const ttl = opts?.ttlMs ?? this.defaultTtlMs;
    if (ttl <= 0) {
      this.map.delete(key);
      return;
    }
    if (this.map.has(key)) {
      this.map.delete(key);
    } else if (this.map.size >= this.maxEntries) {
      // Evict LRU head
      const oldestKey = this.map.keys().next().value;
      if (oldestKey !== undefined) {
        this.map.delete(oldestKey);
        this.evictions += 1;
      }
    }
    this.map.set(key, {
      value,
      expiresAtMs: this.clock.nowMs() + ttl,
      tags: opts?.tags ?? [],
    });
  }

  /**
   * Lookup key or compute once (deduplicating concurrent callers requesting the same key).
   */
  async getOrCompute(
    key: string,
    compute: () => Promise<V>,
    opts?: { ttlMs?: number; tags?: readonly string[] },
  ): Promise<V> {
    const cached = this.get(key);
    if (cached !== undefined) return cached;

    const existingFlight = this.inflight.get(key);
    if (existingFlight) {
      this.hits += 1;
      return existingFlight;
    }

    const p = compute()
      .then((val) => {
        this.inflight.delete(key);
        this.set(key, val, opts);
        return val;
      })
      .catch((err) => {
        this.inflight.delete(key);
        throw err;
      });

    this.inflight.set(key, p);
    return p;
  }

  invalidate(key: string): boolean {
    const existed = this.map.delete(key);
    if (existed) this.invalidations += 1;
    return existed;
  }

  invalidatePrefix(prefix: string): number {
    let count = 0;
    for (const k of [...this.map.keys()]) {
      if (k.startsWith(prefix)) {
        this.map.delete(k);
        count += 1;
      }
    }
    this.invalidations += count;
    return count;
  }

  invalidateTag(tag: string): number {
    let count = 0;
    for (const [k, rec] of [...this.map.entries()]) {
      if (rec.tags.includes(tag)) {
        this.map.delete(k);
        count += 1;
      }
    }
    this.invalidations += count;
    return count;
  }

  clear(): void {
    this.invalidations += this.map.size;
    this.map.clear();
  }

  stats(): TtlCacheStats {
    return {
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      invalidations: this.invalidations,
      size: this.map.size,
    };
  }
}

/**
 * Pre-configured multi-domain runtime cache layer for tool results, memory lookups,
 * and language detection results, with targeted invalidation on memory/tool writes.
 */
export class RuntimeCacheLayer {
  public readonly toolResults: TtlCache<unknown>;
  public readonly memoryLookups: TtlCache<unknown>;
  public readonly languageDetections: TtlCache<unknown>;

  constructor(opts: { clock?: PerfClock } = {}) {
    this.toolResults = new TtlCache({ maxEntries: 256, defaultTtlMs: 30_000, clock: opts.clock });
    this.memoryLookups = new TtlCache({ maxEntries: 256, defaultTtlMs: 60_000, clock: opts.clock });
    this.languageDetections = new TtlCache({ maxEntries: 512, defaultTtlMs: 300_000, clock: opts.clock });
  }

  onMemoryMutated(subject = "owner"): number {
    return this.memoryLookups.invalidatePrefix(`${subject}:`);
  }

  onSideEffectingToolExecuted(namespace: string): number {
    return this.toolResults.invalidatePrefix(`${namespace}:`);
  }
}

// ---------------------------------------------------------------------------
// Speculative Prefetch Hook
// ---------------------------------------------------------------------------

export interface PrefetchCandidate<V = unknown> {
  key: string;
  ttlMs?: number;
  tags?: readonly string[];
  loader: (signal: AbortSignal) => Promise<V>;
}

/**
 * Non-blocking speculative prefetcher warming a `TtlCache` ahead of anticipated lookups
 * (e.g. prefetching `owner` memory digest & language detection as soon as typing/STT begins),
 * with automatic cancellation of stale speculative tasks when `cancelAll()` or `supersede()` runs.
 */
export class SpeculativePrefetcher<V = unknown> {
  private readonly cache: TtlCache<V>;
  private readonly activeControllers = new Map<string, AbortController>();
  private triggeredCount = 0;
  private completedCount = 0;
  private cancelledCount = 0;

  constructor(cache: TtlCache<V>) {
    this.cache = cache;
  }

  /**
   * Fire-and-forget speculative warm-up; returns a Promise that resolves when all non-cached
   * candidates settle (never throws into the caller's critical path).
   */
  prefetch(candidates: readonly PrefetchCandidate<V>[]): Promise<void> {
    const tasks = candidates.map(async (c) => {
      if (this.cache.get(c.key) !== undefined) return;
      if (this.activeControllers.has(c.key)) return;

      const controller = new AbortController();
      this.activeControllers.set(c.key, controller);
      this.triggeredCount += 1;

      try {
        const val = await c.loader(controller.signal);
        if (!controller.signal.aborted) {
          this.cache.set(c.key, val, { ttlMs: c.ttlMs, tags: c.tags });
          this.completedCount += 1;
        } else {
          this.cancelledCount += 1;
        }
      } catch {
        if (controller.signal.aborted) {
          this.cancelledCount += 1;
        }
      } finally {
        this.activeControllers.delete(c.key);
      }
    });

    return Promise.all(tasks).then(() => undefined);
  }

  cancelAll(): number {
    const count = this.activeControllers.size;
    for (const ctrl of this.activeControllers.values()) {
      ctrl.abort(new Error("Speculative prefetch superseded"));
    }
    this.activeControllers.clear();
    return count;
  }

  stats(): { triggered: number; completed: number; cancelled: number; inFlight: number } {
    return {
      triggered: this.triggeredCount,
      completed: this.completedCount,
      cancelled: this.cancelledCount,
      inFlight: this.activeControllers.size,
    };
  }
}
