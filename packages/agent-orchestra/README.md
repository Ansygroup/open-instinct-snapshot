<!-- Copyright (c) the project owner -->
# @open-instinct/agent-orchestra

Event-sourced multi-agent orchestration engine for Open Instinct (see [ADR 0001](../../docs/adr/0001-orchestra-event-stream.md)):

- **Append-only event stream (`OrchestraEventLog` + `replayEventLog`)** as the single source of truth for replay, tracing, and evaluations.
- **Checkpoints & deterministic resume** (`OrchestraCheckpoint`) producing the exact same final state as an uninterrupted run.
- **Agent handoffs** across structured roles (`planner`, `researcher`, `executor`, `critic`) and custom agents.
- **Parallel input & output guardrails** racing alongside model calls with immediate cancellation on trip.
- **Parallel fan-out & join** with deterministic branch ordering, cancellation propagation, and strict per-branch budgets (`maxTokens`, `maxToolCalls`, `maxWallTimeMs`, `maxCostUsd`).
- **Tracing spans** with parent-child IDs and exact durations under `SystemClock` or deterministic `VirtualClock`.
- **Replayable trace bundles** (`buildSpanTree`, `serializeTraceBundle`, `replayTraceBundle`) provide deterministic parent/child ordering, canonical JSON with a SHA-256 corruption checksum, exact event-fold replay, and bounded event/span/byte validation. Duplicate span IDs and cycles fail closed. The checksum is unkeyed (not an authenticity signature); export only data approved for the local trace.
- **Typed shared scratchpad** (`ScratchpadSchema` + `TypedScratchpad`).
- **Router** (`TaskRouter`) choosing parallel fan-out vs. sequential pipeline based on task structure.
- **Deterministic `FakeModel` + `VirtualClock`** test harness with scripted responses, tool calls, handoffs, and simulated latency.
