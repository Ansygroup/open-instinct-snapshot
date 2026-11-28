<!-- Copyright (c) the project owner -->
# ADR 0001: Append-Only Event Stream as the Single Source of Truth for Multi-Agent Orchestration

- **Status:** Accepted (Round 3)
- **Date:** 2026-11-27
- **Package:** `@open-instinct/agent-orchestra`

## Context

Single-loop personal agents stall when a turn requires parallel research, multi-role delegation (`planner`, `researcher`, `executor`, `critic`), mid-flight safety guardrails, strict per-branch cost/latency ceilings, and deterministic replay for regression evaluation and skill learning.

Mutable in-memory state scattered across promises makes it impossible to:
1. Resume an interrupted workflow from a crash or pending human approval without re-running completed branches.
2. Replay historical runs deterministically to evaluate prompt, router, or skill changes (`skill-lab` in Round 4).
3. Audit exact causality, wall-clock timings, token/cost usage, and cancellation propagation across concurrent sub-agents.

## Decision

`@open-instinct/agent-orchestra` models every multi-agent run as an **append-only, monotonically sequenced event stream** (`OrchestraEventLog`) of actions and observations:

1. **Single Source of Truth (`seq: 1..N`):**
   - Every user input, routing choice, agent step, model request/response, tool invocation/observation, guardrail check/trip, agent-to-agent handoff, fan-out branch spawn, branch budget breach, cancellation signal, scratchpad mutation, span start/end, and checkpoint is recorded as an immutable `OrchestraEvent`.
   - Current state (`OrchestraProjectedState`: active agent, final output, scratchpad values, branch outcomes, cumulative budgets, open/closed tracing spans) is a pure fold (`replayEventLog(events)`) over the event log.

2. **Checkpoints & Deterministic Resume:**
   - A `CheckpointSnapshot` captures the event cursor (`lastSeq`), serialized typed scratchpad slots, remaining run/branch budgets, and pending work queue.
   - Resuming from a checkpoint replays events `1..lastSeq` (or hydrates the snapshot directly), skips already-settled branches/steps, and continues execution identically to an uninterrupted run.

3. **Parallel Input/Output Guardrails:**
   - Input guardrails execute concurrently (`Promise.all`) alongside the primary model call; if any input guardrail trips, an `AbortController` cancels the in-flight model call immediately before side effects or output emission. Output guardrails run in parallel on model output before accepting a step.

4. **Fan-Out / Join with Per-Branch Budgets & Cancellation:**
   - Parallel branches execute with isolated child `AbortSignal`s and independent `BranchBudget` envelopes (`maxTokens`, `maxToolCalls`, `maxWallTimeMs`, `maxCostUsd`).
   - Exceeding any ceiling emits `budget.exhausted` and aborts that branch cleanly without corrupting sibling branches (or aborts siblings when `failFast: true`).

5. **Virtual Clock & `FakeModel` Harness:**
   - All timestamps and timeouts flow through an injected `Clock` port (`SystemClock` in production, `VirtualClock` in tests), enabling deterministic testing of parallel latency, timeouts, and span durations in milliseconds without real `sleep` delays.

## Prior Art & Idea Citations (Zero Code Copied)

- **Append-only action/observation event stream:** Inspired by OpenHands (`https://github.com/All-Hands-AI/OpenHands`, MIT License).
- **Checkpoints, state projection, and resumable graph execution:** Inspired by LangGraph.js (`https://github.com/langchain-ai/langgraphjs`, MIT License).
- **Agent handoffs, parallel input/output guardrails, and structured tracing spans:** Inspired by OpenAI Agents JS (`https://github.com/openai/openai-agents-js`, MIT License).
- **Role-driven multi-agent decomposition (`planner`, `researcher`, `executor`, `critic`):** Inspired by CrewAI (`https://github.com/crewAIInc/crewAI`, MIT License).

## Consequences

- **Positive:** 100% deterministic state reconstruction (`replayEventLog`), zero-flake virtual-time tests, exact cost/token attribution per branch, and a clean event substrate for Round 4's `eval-harness`, `skill-lab`, and live web console graph.
- **Negative / Trade-off:** Every state transition must be serializable as JSON; large binary payloads belong in external artifact references rather than inline event payloads.
