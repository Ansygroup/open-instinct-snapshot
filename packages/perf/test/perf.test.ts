// Copyright (c) the project owner

import { Worker } from "node:worker_threads";
import { describe, expect, it, vi } from "vitest";
import {
  BackpressureStream,
  ConcurrencyLimiter,
  evaluateBenchBudgets,
  FakePerfClock,
  fanOutWithPartialResults,
  MicroBench,
  runParallelTools,
  RuntimeCacheLayer,
  SpeculativePrefetcher,
  TtlCache,
} from "../src/index.js";

describe("ConcurrencyLimiter & runParallelTools", () => {
  it("caps peak active tasks strictly at concurrency limit and finishes in exact simulated time", async () => {
    const clock = new FakePerfClock(0);
    // 6 tasks each taking 100ms, concurrency=2 -> 3 waves = 300ms total
    const tasks = Array.from({ length: 6 }, (_, i) => ({
      id: `call-${i + 1}`,
      toolName: "web.fetch",
      execute: async ({ signal }: { signal: AbortSignal }) => {
        await clock.sleep(100, signal);
        return `body-${i + 1}`;
      },
    }));

    const batch = await runParallelTools(tasks, { concurrency: 2, clock });
    expect(batch.peakConcurrency).toBe(2);
    expect(batch.wallTimeMs).toBe(300);
    expect(batch.results.every((r) => r.status === "ok")).toBe(true);
    expect(batch.results.map((r) => (r.status === "ok" ? r.value : ""))).toEqual([
      "body-1",
      "body-2",
      "body-3",
      "body-4",
      "body-5",
      "body-6",
    ]);
  });

  it("enforces independent per-tool timeouts without aborting faster sibling tools", async () => {
    const clock = new FakePerfClock(0);
    const batch = await runParallelTools(
      [
        {
          id: "fast",
          toolName: "fast_tool",
          timeoutMs: 200,
          execute: async ({ signal }) => {
            await clock.sleep(40, signal);
            return "fast-ok";
          },
        },
        {
          id: "slow",
          toolName: "slow_tool",
          timeoutMs: 100,
          execute: async ({ signal }) => {
            await clock.sleep(900, signal);
            return "never";
          },
        },
      ],
      { concurrency: 4, clock },
    );

    expect(batch.results[0]).toEqual({
      id: "fast",
      toolName: "fast_tool",
      status: "ok",
      value: "fast-ok",
      durationMs: 40,
    });
    expect(batch.results[1]?.status).toBe("timed_out");
    expect(batch.wallTimeMs).toBe(100);
  });

  it("cancels both active and queued tasks immediately when parent AbortSignal fires", async () => {
    const clock = new FakePerfClock(0);
    const abort = new AbortController();

    void clock.sleep(50).then(() => abort.abort(new Error("User cancelled turn")));

    const batch = await runParallelTools(
      Array.from({ length: 5 }, (_, i) => ({
        id: `t-${i}`,
        toolName: "search",
        execute: async ({ signal }) => {
          await clock.sleep(300, signal);
          return i;
        },
      })),
      { concurrency: 2, signal: abort.signal, clock },
    );

    expect(batch.results.every((r) => r.status === "cancelled")).toBe(true);
    expect(batch.wallTimeMs).toBe(50);
  });

  it("rejects invalid ConcurrencyLimiter settings", () => {
    expect(() => new ConcurrencyLimiter(0)).toThrow(RangeError);
  });
});

describe("fanOutWithPartialResults", () => {
  it("returns partial results cleanly in declaration order when some branches fail or time out", async () => {
    const clock = new FakePerfClock(0);
    const res = await fanOutWithPartialResults(
      [
        {
          branchId: "b-ok-1",
          run: async ({ signal }) => {
            await clock.sleep(80, signal);
            return { airline: "BA", price: 620 };
          },
        },
        {
          branchId: "b-boom",
          run: async ({ signal }) => {
            await clock.sleep(30, signal);
            throw new Error("Upstream 503");
          },
        },
        {
          branchId: "b-timeout",
          timeoutMs: 60,
          run: async ({ signal }) => {
            await clock.sleep(500, signal);
            return { airline: "AF", price: 700 };
          },
        },
        {
          branchId: "b-ok-2",
          run: async ({ signal }) => {
            await clock.sleep(20, signal);
            return { airline: "LH", price: 590 };
          },
        },
      ],
      { clock },
    );

    expect(res.status).toBe("partial");
    expect(res.succeeded.map((s) => s.branchId)).toEqual(["b-ok-1", "b-ok-2"]);
    expect(res.failed.map((f) => ({ id: f.branchId, kind: f.kind }))).toEqual([
      { id: "b-boom", kind: "error" },
      { id: "b-timeout", kind: "timed_out" },
    ]);
    expect(res.ordered.map((o) => o.branchId)).toEqual(["b-ok-1", "b-boom", "b-timeout", "b-ok-2"]);
    expect(res.wallTimeMs).toBe(80);
  });
});

describe("BackpressureStream (token & event streaming)", () => {
  it("suspends fast producers when buffer hits highWaterMark and delivers 100% of items in order", async () => {
    const stream = new BackpressureStream<number>({ highWaterMark: 3 });

    // Push 2 items (< 3) -> resolves synchronously/microtask without blocking
    await stream.push(1);
    await stream.push(2);
    expect(stream.bufferedCount()).toBe(2);
    expect(stream.backpressurePauses()).toBe(0);

    // 3rd push hits highWaterMark (3) -> pauses producer!
    let thirdResolved = false;
    const p3 = stream.push(3).then(() => {
      thirdResolved = true;
    });
    await Promise.resolve();
    expect(thirdResolved).toBe(false);
    expect(stream.backpressurePauses()).toBe(1);

    // Consumer pulls item 1 -> buffer drops to 2 (< 3) -> p3 unblocks!
    const first = await stream.next();
    expect(first).toEqual({ value: 1, done: false });
    await p3;
    expect(thirdResolved).toBe(true);

    stream.close();
    const rest: number[] = [];
    for await (const item of stream) {
      rest.push(item);
    }
    expect(rest).toEqual([2, 3]);
  });

  it("propagates stream.abort(err) to both waiting consumers and blocked producers", async () => {
    const stream = new BackpressureStream<string>({ highWaterMark: 1 });
    const blockedPush = stream.push("first");

    await expect(
      Promise.all([
        blockedPush,
        (async () => {
          stream.abort(new Error("Upstream connection reset"));
        })(),
      ]),
    ).rejects.toThrow(/Upstream connection reset/);
  });
});

describe("TtlCache, RuntimeCacheLayer, and SpeculativePrefetcher", () => {
  it("expires entries strictly at TTL, evicts LRU entries at maxEntries, and deduplicates concurrent getOrCompute", async () => {
    const clock = new FakePerfClock(1_000, { autoAdvance: false });
    const cache = new TtlCache<string>({ maxEntries: 2, defaultTtlMs: 500, clock });

    cache.set("a", "alpha");
    cache.set("b", "beta");
    // Touch "a" so "b" becomes LRU
    expect(cache.get("a")).toBe("alpha");
    // Insert "c" -> evicts "b"
    cache.set("c", "gamma");
    expect(cache.get("b")).toBeUndefined();
    expect(cache.get("a")).toBe("alpha");

    // Advance past 500ms TTL -> "a" and "c" expire
    clock.advanceBy(500);
    expect(cache.get("a")).toBeUndefined();

    // Concurrent getOrCompute deduplicates to a single underlying call
    let computeCalls = 0;
    const [r1, r2, r3] = await Promise.all([
      cache.getOrCompute("shared", async () => {
        computeCalls += 1;
        return "computed-once";
      }),
      cache.getOrCompute("shared", async () => {
        computeCalls += 1;
        return "should-not-run";
      }),
      cache.getOrCompute("shared", async () => {
        computeCalls += 1;
        return "should-not-run-either";
      }),
    ]);
    expect(computeCalls).toBe(1);
    expect([r1, r2, r3]).toEqual(["computed-once", "computed-once", "computed-once"]);
  });

  it("invalidates by key, prefix, and tag in RuntimeCacheLayer", () => {
    const layer = new RuntimeCacheLayer();
    layer.memoryLookups.set("owner:diet", "no peanuts", { tags: ["allergy"] });
    layer.memoryLookups.set("owner:seat", "window");
    layer.memoryLookups.set("contact:syntheticname005:tz", "America/Los_Angeles");

    expect(layer.onMemoryMutated("owner")).toBe(2);
    expect(layer.memoryLookups.get("owner:diet")).toBeUndefined();
    expect(layer.memoryLookups.get("contact:syntheticname005:tz")).toBe("America/Los_Angeles");

    layer.toolResults.set("calendar:2026-11-27", ["Standup"], { tags: ["calendar"] });
    expect(layer.toolResults.invalidateTag("calendar")).toBe(1);
  });

  it("warms cache via SpeculativePrefetcher and cancels in-flight prefetches cleanly when superseded", async () => {
    const clock = new FakePerfClock(0, { autoAdvance: false });
    const cache = new TtlCache<string>({ clock });
    const prefetcher = new SpeculativePrefetcher(cache);

    // 1. Successful speculative warm-up
    await prefetcher.prefetch([
      {
        key: "locale:greeting",
        loader: async () => "en",
      },
    ]);
    expect(cache.get("locale:greeting")).toBe("en");

    // 2. Slow speculative load superseded before finishing
    const pSlow = prefetcher.prefetch([
      {
        key: "mem:slow-query",
        loader: async (signal) => {
          await clock.sleep(200, signal);
          return "stale";
        },
      },
    ]);
    expect(prefetcher.stats().inFlight).toBe(1);
    expect(prefetcher.cancelAll()).toBe(1);
    await pSlow;
    expect(cache.get("mem:slow-query")).toBeUndefined();
    expect(prefetcher.stats().cancelled).toBe(1);
  });
});

describe("MicroBench & evaluateBenchBudgets", () => {
  it("computes statistical latency percentiles and detects budget regressions beyond tolerance", async () => {
    let fakeNow = 0;
    const stepDurations = [1, 1, 2, 2, 3, 4, 5, 10];
    let idx = 0;

    const bench = new MicroBench({ iterations: 8, warmupIterations: 0 });
    bench.add(
      "synthetic.op",
      () => {
        fakeNow += stepDurations[idx % stepDurations.length]!;
        idx += 1;
      },
      { nowMs: () => fakeNow },
    );

    const results = await bench.run();
    expect(results).toHaveLength(1);
    expect(results[0]!.samples).toBe(8);
    expect(results[0]!.meanMs).toBe(3.5);
    expect(results[0]!.p50Ms).toBe(2);
    expect(results[0]!.p99Ms).toBe(10);

    // Within budget (3.5 <= 4.0 * 1.1)
    const pass = evaluateBenchBudgets(results, {
      toleranceFractionDefault: 0.1,
      metrics: { "synthetic.op": { maxMeanMs: 4.0, maxP99Ms: 10.0 } },
    });
    expect(pass).toEqual([]);

    // Regression beyond tolerance (3.5 > 2.0 * 1.1 = 2.2)
    const fail = evaluateBenchBudgets(results, {
      toleranceFractionDefault: 0.1,
      metrics: {
        "synthetic.op": { maxMeanMs: 2.0 },
        "missing.op": { maxMeanMs: 1.0 },
      },
    });
    expect(fail).toHaveLength(2);
    expect(fail.map((v) => v.field)).toEqual(["meanMs", "missing"]);
  });
});

it("executes module-backed tools in a disposable worker and returns structured-clone results", async () => {
  const task = {
    id: "echo",
    toolName: "fixture.echo",
    worker: { moduleUrl: new URL("./fixtures/isolation-tools.mjs", import.meta.url).href, exportName: "echo", input: { value: 42 } },
    execute: async () => { throw new Error("module worker was not used"); },
  } as unknown as Parameters<typeof runParallelTools>[0][number];
  const batch = await runParallelTools([task], { concurrency: 1 });
  expect(batch.results[0]).toMatchObject({ id: "echo", toolName: "fixture.echo", status: "ok", value: { value: 42 } });
});

it("hard-terminates a hung tool worker at its timeout", async () => {
  const terminate = vi.spyOn(Worker.prototype, "terminate");
  const task = {
    id: "hung-worker",
    toolName: "fixture.hang",
    timeoutMs: 100,
    worker: { moduleUrl: new URL("./fixtures/isolation-tools.mjs", import.meta.url).href, exportName: "hang", input: null },
    execute: async () => { throw new Error("module worker was not used"); },
  } as unknown as Parameters<typeof runParallelTools>[0][number];
  try {
    const batch = await runParallelTools([task], { concurrency: 1 });
    expect(batch.results[0]).toMatchObject({ id: "hung-worker", toolName: "fixture.hang", status: "timed_out" });
    expect(terminate).toHaveBeenCalledTimes(1);
  } finally { terminate.mockRestore(); }
});

it("does not accept late noncooperative tool results or release their concurrency slot early", async () => {
  const clock = new FakePerfClock(0);
  const nextStarted: number[] = [];
  const batch = await runParallelTools([
    { id: "late", toolName: "fixture", timeoutMs: 10, execute: async () => { await clock.sleep(40); return "late fixture"; } },
    { id: "next", toolName: "fixture", execute: async () => { nextStarted.push(clock.nowMs()); return "healthy sibling"; } },
  ], { clock, concurrency: 1 });
  expect(batch.results.map(r => r.status)).toEqual(["timed_out", "ok"]);
  expect(batch.results[0]).not.toHaveProperty("value");
  expect(nextStarted).toEqual([40]);
  expect(batch.peakConcurrency).toBe(1);
});

it("does not accept a tool result after a parent cancellation ignored by the tool", async () => {
  const abort = new AbortController();
  const batch = await runParallelTools([
    { id: "cancelled", toolName: "fixture", execute: async () => { abort.abort(); return "do not use"; } },
  ], { signal: abort.signal });
  expect(batch.results[0]).toMatchObject({ status: "cancelled" });
});

it("caps stream producer/consumer waiters and concurrency-limiter queue memory", async () => {
  const consumersStream = new BackpressureStream<number>({ highWaterMark: 1, maxPendingConsumers: 8 });
  const consumers = Array.from({ length: 40 }, () => consumersStream.next());
  expect(consumersStream.pendingConsumerCount()).toBe(8);
  consumersStream.abort(new Error("fixture cleanup"));
  await Promise.allSettled(consumers);

  const producerStream = new BackpressureStream<number>({ highWaterMark: 2, maxBlockedProducers: 8 });
  const producers = Array.from({ length: 40 }, (_, i) => producerStream.push(i));
  expect(producerStream.blockedProducerCount()).toBe(8);
  expect(producerStream.bufferedCount()).toBeLessThanOrEqual(10);
  producerStream.abort(new Error("fixture cleanup"));
  await Promise.allSettled(producers);

  const limiter = new ConcurrencyLimiter(1, { maxQueue: 8 });
  let release!: () => void;
  const active = limiter.run(() => new Promise<void>(resolve => { release = resolve; }));
  await Promise.resolve();
  const queued = Array.from({ length: 40 }, () => limiter.run(async () => undefined));
  expect(limiter.pendingCount()).toBe(8);
  release();
  await active;
  const outcomes = await Promise.allSettled(queued);
  expect(outcomes.filter(result => result.status === "rejected")).toHaveLength(32);
  expect(limiter.pendingCount()).toBe(0);
});
