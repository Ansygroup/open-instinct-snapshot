<!-- Copyright (c) the project owner -->
# @open-instinct/perf

High-throughput concurrency, streaming, caching, speculative prefetch, and micro-benchmarking primitives for Open Instinct:

- **`ConcurrencyLimiter` & `runParallelTools`**: Bounded parallel tool execution with per-tool timeouts, hierarchical `AbortSignal` cancellation, and simulated/wall-clock timing. Callback tasks remain cooperative; use the `worker` module descriptor for hard timeout/abort termination. Worker modules must be trusted local `file:` URLs and accept structured-cloneable input. This stops a wedged worker thread, but is not an OS permission or network sandbox.
- **`fanOutWithPartialResults`**: Parallel fan-out / fan-in returning partial results cleanly (`completed` + `failed` + `timed_out` + `cancelled`) when subsets of branches fail, preserving declaration order.
- **`BackpressureStream`**: Bounded async-iterable channel for token and event streams that suspends fast producers (`highWaterMark`) until consumers drain items, with zero dropped frames and clean abort/close semantics.
- **`TtlCache`**: Fast TTL + LRU bounded cache for tool results, memory lookups, and language detection with prefix/predicate invalidation, in-flight request deduplication (`getOrCompute`), and hit/miss telemetry.
- **`SpeculativePrefetcher`**: Non-blocking speculative prefetch hook warming caches ahead of predicted tool/memory/locale needs with automatic cancellation when superseded.
- **`MicroBench`**: Zero-dependency `tinybench`-inspired statistical runner computing `meanMs`, `p50Ms`, `p95Ms`, `p99Ms`, `opsPerSec`, and `samples` for `bench/budgets.json` and `tools/check-bench.mjs`.
