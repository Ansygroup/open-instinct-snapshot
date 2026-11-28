<!-- Copyright (c) the project owner -->
# Super Open-Instinct Roadmap (`SUPER-ROADMAP.md`)

> **Mission (Global & English-First):** Evolve `open-instinct` into a **global, English-first autonomous personal platform** that decisively surpasses closed Instinct in **real tool execution, fast event-sourced multi-agent orchestration, self-improving memory, strict multilingual UX, performance, clean hexagonal architecture, and live visual observability**—while keeping every safety invariant of `PolicyEngine`, `ApprovalStore`, and `AuditLog` enforced in code.

---

## Core Architectural Principles

1. **Global & English-first, natively multilingual.** English is the primary language across code, documentation, prompts, ADRs, and console UI; global locale packs (`en`, `ar`, `es`, `fr`, `hi`, `pt`, `de`) provide first-class natural date/time parsing, strict approval safety, and RTL BiDi isolation without coupling `core` to any single locale.
2. **Hexagonal layering (`Ports & Adapters`) enforced as data.** Pure Layer 0 engines (`language-ux`, `memory-evolve`, `agent-orchestra`, `tool-runtime`) never import `core`, channels, or payment rails—verified automatically by `tools/check-architecture.mjs` (see [ADR 0002](./adr/0002-package-layering-ports-and-adapters.md)).
3. **Code-enforced safety never yields to self-modification.** Self-learned memories, regret predictions, self-authored skills, and parallel sub-agents cannot bypass `PolicyEngine`, `ApprovalStore`, or `@open-instinct/payments` boundaries.
4. **Append-only event sourcing & zero-network determinism.** Every multi-agent run, tool gate, and memory transition is backed by structured events and deterministic fakes (`FakeModel`, `VirtualClock`, `MockBrowserAdapter`, `MockExecAdapter`) so full test suites execute offline in milliseconds (see [ADR 0001](./adr/0001-orchestra-event-stream.md)).

---

## Delivery Summary Across Rounds 1–6

| Round | Branch | Status | Delivered Packages & Capabilities |
| :--- | :--- | :--- | :--- |
| **Round 1** | `super/round-1` | **Done** | Initial 6-track roadmap + `@open-instinct/memory-evolve` (`add`, `query`, `correct`, `decay`, `merge`, confidence scoring, atomic JSON persistence, 28 tests). |
| **Round 2** | `super/round-2` | **Done** | `@open-instinct/arabic-ux` (82 tests), owner-only `memory_query`/`memory_correct` + opt-in `learnMemoryAfterTurn` in `@open-instinct/core`, and `explain(factId)` why-trace + high-impact `needsReverify` scheduling in `@open-instinct/memory-evolve` (41 tests). |
| **Round 3** | `super/round-3` | **Done** | Global English-first pivot: `@open-instinct/language-ux` (7 locale packs, 174 tests) + `@open-instinct/arabic-ux` thin re-export; strict multilingual `ApprovalStore.matchReply` wiring in `core`; `@open-instinct/agent-orchestra` + ADR 0001 (32 tests); `@open-instinct/tool-runtime` skeleton & mock adapters (21 tests); `tools/check-architecture.mjs` + `ARCHITECTURE-RULES.md` + ADR 0002 (6 tests). |
| **Round 4a** | `super/round-4a` | **Done** | Speed & parallelism (`@open-instinct/perf` + `bench/budgets.json` + `tools/check-bench.mjs`, 11 + 1 tests; 22x/80x hot-path speedup in `language-ux`); `@open-instinct/eval-harness` (replay, content-hash artifact store, significance-free A/B delta JSON/Markdown reports, 4 tests); `@open-instinct/voice-telephony` (strict-gated STT/TTS/VAD/telephony ports, `CallSession`, token-bound owner approval, caller ID, per-locale recording consent OFF by default, DNC, callee quiet hours, emergency & voice-payment blocks, redacted audit log, kill switch, fake-clock turn-taking & barge-in latency tests, 8 tests); `FakeDecisionModel` `TaskRouter` fallback & token-bound `PermissionBroker` in `@open-instinct/agent-orchestra` (36 tests total). |
| **Round 4b** | `super/round-4b` | **Local implementation; fixtures only** | Autonomous-default owner policy, outcome ledger and verifier, trust and message controls, replay veto prediction and skill A/B, loopback catalog, and web-console skeleton. |
| **Round 5** | `super/round-5` | **Local implementation; fixtures and loopback only** | Verified managed completion, durable journal and wakes, opt-in HTTP adapters, shadow eval, calibration, audited skill decisions and live read-only console data. |
| **Round 6** | `super/round-6` | **Local fixtures; supported-runtime rerun pending** | Idempotent wake effects, policy and skill replay, authenticated owner decisions, local CLI and docs, versioned fixture plugins, and a design-only live evaluation plan. |

---

## Round 3 Status Report (Completed on `super/round-3`)

1. **`@open-instinct/language-ux` (`packages/language-ux`, 174/174 tests passing) + `@open-instinct/arabic-ux` Re-Export:**
   - **7 Global Locale Packs (`en`, `ar`, `es`, `fr`, `hi`, `pt`, `de`):** Unified `LocalePack` contract covering text direction (`ltr`/`rtl`), language & dialect cues (`egyptian`, `gulf`, `levantine`, `msa` for `ar`; `devanagari` & romanized `hinglish` for `hi`), digit systems, date-time phrase grammar, strict approval lexicons (`affirm`, `deny`, `casualNeverApprove`), reply-style presets (`concise`, `warm`, `formal`), and BiDi rules.
   - **`detectLanguage(text)`:** Tested across 48+ labeled global and code-switched sentences (plus 45 Arabic/English sentences in the relocated compatibility suite).
   - **`parseDateTime(text, now, tz, localeHint)`:** English-first (`"tomorrow at 7pm"`, `"next Friday morning"`, `"end of month"`, `"in 3 days"`, `"next weekend"`, IANA time zones) plus Spanish, French, and Arabic packs. Ambiguous expressions (`"tomorrow at 7"`, post-midnight relative days, multi-day weekends) always return explicit `candidates`—never silently guessing.
   - **`parseApprovalVerdict(text, token, localeHint)`:** Strict, token-bound multilingual verdict parser (`"approve K7P2"`, `"yes K7P2"`, `"apruebo K7P2"`, `"approuve K7P2"`, `"موافق K7P2"`, `"reject K7P2"`). Table-driven tests verify that casual words in every pack (`"ok"`, `"sure"`, `"sounds good"`, `"vale"`, `"dale"`, `"d'accord"`, `"ماشي"`, `"تمام"`, `"thik hai"`, `"beleza"`, `"alles klar"`) never approve.
   - **RTL & Safe Numerals:** `isolateBidi`, `stripBidiIsolates`, `normalizeLocaleDigits`, `parseSafeNumber`, and `formatSafeNumber`.
   - **Backward Compatibility:** `@open-instinct/arabic-ux` is now a clean 1-file facade re-exporting the `"ar"` pack from `@open-instinct/language-ux`, with all 82 Round 2 tests relocated and passing.

2. **Strict Multilingual Approval Wiring in `@open-instinct/core` (`packages/core/src/approvals.ts`, 17/17 tests in `approvals.test.ts`, `tsc` clean):**
   - Wired `parseApprovalVerdict` into `ApprovalStore.matchReply` behind existing low-stakes English behavior.
   - All existing English tests remain green while casual acknowledgments in any locale (`"ok"`, `"sure"`, `"sounds good"`, `"vale"`, `"dale"`, `"d'accord"`, `"ماشي"`, `"تمام"`, etc.) **never** settle pending money (`purchase`, `travel.book`, `amountUsd > 0`) or `phone.call` approvals—even with a matching token or prompted context.

3. **`@open-instinct/agent-orchestra` (`packages/agent-orchestra`, 32/32 tests passing) + ADR 0001:**
   - Authored `docs/adr/0001-orchestra-event-stream.md` first, establishing the append-only action/observation `OrchestraEventLog` and pure `replayEventLog` fold as the single source of truth.
   - Implemented `OrchestraEngine` with serializable checkpoints & deterministic `resumeFromCheckpoint` (proven identical to uninterrupted runs), role-governed agent handoffs (`planner`, `researcher`, `executor`, `critic`), parallel input/output guardrails that cancel in-flight model calls immediately on trip, parallel `runFanOut` with declaration-order join and independent per-branch budgets (`tokens`, `toolCalls`, `wallTime`, `costCeiling`), hierarchical `AbortSignal` cancellation propagation, parent-child tracing spans, `TypedScratchpad`, `TaskRouter`, and `FakeModel` + auto-advancing `VirtualClock`.

4. **`@open-instinct/tool-runtime` Skeleton (`packages/tool-runtime`, 21/21 tests passing):**
   - Defined `ToolSpec` (`riskLevel`, `requiredTier`, `budgetCostUsd`, `approvalRequirement`), `DefaultPolicyGate`, `InMemoryApprovalGate` (cross-tool token-replay resistant), cumulative budget enforcement, and complete `ToolAuditEntry` logging across every call outcome.
   - Defined `BrowserPort` and `ExecPort` plus pure in-memory mocks: `MockBrowserAdapter` (accessibility `@eN` refs, semantic action cache, automatic self-healing re-snapshot when DOM mutations shift element refs) and `MockExecAdapter` (`cwd` path jail, binary allowlist, wall-clock timeout, stdout/stderr byte cap, and `allowNetworkByDefault: false`).

5. **Architecture Boundary Guard (`tools/check-architecture.mjs`, 6/6 tests passing) + `docs/ARCHITECTURE-RULES.md` + ADR 0002:**
   - Zero-dependency static analyzer verifying all 19 workspace packages and 156+ source files against 8 declarative boundary rules as data (`ARCHITECTURE_RULES`), including detection of relative cross-package import bypasses.

---

## Round 4a Status Report (Completed on `super/round-4a`)

1. **`@open-instinct/perf` (`packages/perf`, 11/11 tests passing) + `bench/budgets.json` + `tools/check-bench.mjs` (1/1 test passing):**
   - **Parallel Execution & Partial Fan-Out (`src/parallel.ts`):** `ConcurrencyLimiter`, `runParallelTools` (concurrency cap, per-tool timeouts via `PerfClock`, parent `AbortSignal` propagation), and `fanOutPartial` (returns ordered partial successes alongside isolated branch failures/timeouts without losing completed work).
   - **Backpressure Streaming, TTL Cache & Speculative Prefetch (`src/stream-and-cache.ts`):** `BackpressureStream<T>` (bounded high-water mark pausing fast token/event producers until slow consumers drain), `TtlCache<K,V>` (TTL expiry + tag/key/predicate invalidation + LRU eviction for tool results, memory queries, and language detection), and `SpeculativePrefetcher<K,V>` (in-flight deduplication + abortable speculative warmups).
   - **Zero-Dependency Benchmark Runner & Gate (`src/bench.ts`, `bench/budgets.json`, `tools/check-bench.mjs`):** `BenchSuite` + `FakePerfClock` + `checkBenchBudgets` exiting non-zero whenever `mean` or `p95` exceeds `budget * (1 + tolerance)`.
   - **Measured Speedup Caught & Verified by `check-bench.mjs`:** Precomputing normalized cue patterns and locale approval lookup tables at module load in `packages/language-ux/src/engine.ts` cut `detectLanguage` mean latency from **`1.0856ms` -> `0.0488ms` (~22x faster)** and `parseApprovalVerdict` mean latency from **`0.8238ms` -> `0.0103ms` (~80x faster)** while keeping all 174 `language-ux` tests green.
   - **Measured Round 4a Benchmark Numbers (`node tools/check-bench.mjs` on Node `v20.20.2`):**

     | Metric | Measured Mean | Measured p50 | Measured p95 | Measured p99 | Throughput | Budget (`maxMeanMs` / `maxP95Ms`) |
     | :--- | ---: | ---: | ---: | ---: | ---: | ---: |
     | `perf.ttlCache.hit` | `0.0016ms` | `0.0011ms` | `0.0019ms` | `0.0061ms` | `611,355 ops/s` | `0.05ms` / `0.10ms` |
     | `perf.parallelTools.8x_concurrency4_overhead` | `0.3681ms` | `0.3401ms` | `0.4527ms` | `0.8172ms` | `2,717 ops/s` | `2.50ms` / `6.00ms` |
     | `perf.backpressureStream.256_tokens` | `0.2074ms` | `0.0527ms` | `0.2609ms` | `4.4325ms` | `4,822 ops/s` | `3.00ms` / `6.00ms` |
     | `languageUx.detectLanguage` | `0.0488ms` | `0.0446ms` | `0.0692ms` | `0.2051ms` | `20,510 ops/s` | `0.30ms` / `1.00ms` |
     | `languageUx.parseApprovalVerdict` | `0.0103ms` | `0.0076ms` | `0.0162ms` | `0.1106ms` | `97,541 ops/s` | `0.15ms` / `0.50ms` |
     | `orchestra.replayEventLog.200_events` | `0.1106ms` | `0.1016ms` | `0.1412ms` | `0.3201ms` | `9,038 ops/s` | `1.50ms` / `4.00ms` |

2. **`@open-instinct/eval-harness` (`packages/eval-harness`, 4/4 tests passing):**
   - **Content-Addressable Artifact Store (`ContentHashArtifactStore`, `externalizeEventArtifacts`, `hydrateEventArtifacts`):** Solves event-log bloat by moving oversized HTML/tool/output payloads (`> maxInlineBytes`) out of `OrchestraEvent` entries into deduplicated `sha256:...` blobs with compact previews.
   - **Replay Scoring & Significance-Free A/B Comparison (`evaluateEpisode`, `evaluateSuite`, `compareRunsAB`):** Replays `OrchestraEventLog` runs via `replayEventLog`, evaluates composable deterministic `Checkers` (`completedStatus`, `outputIncludes`, `requiredToolsCalled`, `forbiddenToolNeverCalled`, `maxWallTimeMs`, `maxCostUsd`, `scratchpadEquals`), and emits JSON & Markdown suite and A/B delta reports (`promote_candidate`, `reject_safety_regression`, `keep_baseline`).

3. **`@open-instinct/voice-telephony` (`packages/voice-telephony`, 8/8 tests passing, all fakes only):**
   - **Hexagonal Ports & Deterministic Fakes:** `SttPort`, `TtsPort`, `VadPort`, `TelephonyPort`, `VoiceClock`, and in-memory `FakeSttAdapter`, `FakeTtsAdapter`, `FakeVadAdapter`, `FakeTelephonyAdapter`, and `FakeVoiceClock`.
   - **Non-Bypassable Policy Gate & `CallSession` State Machine:** Token-bound owner approval via `@open-instinct/language-ux` `parseApprovalVerdict(..., { involvesCall: true })` (casual acknowledgments never approve; single-use replay-protected tokens), caller ID announcement at call start across all 7 locales, recording **OFF by default** with per-locale disclosure and explicit callee consent required when requested, DNC list, callee-timezone quiet hours (`21:00`–`08:00` local), emergency short-code blocking (`911`, `112`, `999`, `122`, `123`, `180`, `190`, etc.), zero voice payments (`checkNoVoicePayment`), per-call USD & duration caps, PII-redacted `RedactedVoiceAuditLog`, and instant global `VoiceKillSwitch`.
   - **Measured Fake-Clock Voice Latency Budgets:** Simulated speech-end-to-first-audio turn-taking latency measured at **`185ms`** (`<= 350ms` budget) and VAD barge-in playback stop measured at **`2ms`** (`<= 50ms` budget, cancelling remaining TTS chunks after chunk 1).

4. **Routing & Approvals Enhancements in `@open-instinct/agent-orchestra` (`packages/agent-orchestra`, 36/36 tests passing):**
   - **`TaskRouter.decideWithModel` + `FakeDecisionModel`:** Fast lightweight routing with configurable timeout, confidence floor, and known-agent validation, falling back deterministically to `leadAgentId` on `model_timeout`, `model_error`, `low_confidence`, or `invalid_agent`.
   - **`PermissionBroker`:** Turns risky actions into SHA-256 payload-bound, single-use token allow/deny request objects (`PermissionRequestRecord`) verified via `language-ux` `parseApprovalVerdict`, denying casual replies, token replays, tampered execution payloads, and expired TTL timeouts.

---

## Round 4b Status (`super/round-4b`)

| Item | Delivered and verified locally | Commit |
| :--- | :--- | :--- |
| 0 | Typed owner policy wired into voice, tool runtime, and `PermissionBroker`; autonomous defaults in the new layer, with overrides, scoped expiry/revocation and an audit trail. Ledger and verification settings stay on. See [Owner policy](./OWNER-POLICY.md). Upstream core defaults and payment paths are unchanged. | `7c6e843` |
| 1 | In-memory task lifecycle with `done`/`blocked`/`failed`, owner/due/evidence records, polled wakes and overdue sweep, fast acknowledgment and single-report consumption. | `141bde9` |
| 2 | `owner-said` / `source-says` / `guess` claims, source links for current facts, evidence and deliverable checks on the verified close path, and weak-spot reports. | `f24bf0d` |
| 3 | Scoped standing grants, per-person assistant trust, dated and sourced corrections, one-question conflict handling and recommendation-driven escalation. | `2c2a411` |
| 4 | Ping admission, batching and timezone-aware quiet hours, held anticipatory work, retry budget with one safe fallback, and background-first cost admission. | `793af4e` |
| 5 | Explainable replay-trained veto score with owner-configurable hard floors off by default; paired skill replay with deltas and a recommendation that cannot promote on its own. | `651c1dc` |
| 6 | Read-only REST and MCP tool catalog adapter bound to `127.0.0.1` when explicitly started, exercised with a mock bearer and in-memory transport. Dependency-free console with chat, agent relationships, timeline, memory why-trace, inbox and locale switching over a fixture port. | `2068de3` |

**Package checks:** `owner-policy` 8, `outcome-ledger` 5, `agent-orchestra` 41, `voice-telephony` 9, `tool-runtime` 23, `regret-model` 2, `skill-lab` 3, `api-mcp` 3, `web-console` 5 (99 total, across sequential package runs). Round 4a accepted baselines not repeated here: `perf` 11, `language-ux` 174, `eval-harness` 4, benchmark and architecture unit tests 7. The architecture CLI checked 28 packages, 183 source files and 145 workspace edges against 8 rules with no violations.

**Benchmark snapshot:** `node tools/check-bench.mjs` on Node `20.20.2`; all 13 within budget. Values are local fixture timings, not external latency or throughput.

| Package / workload | Mean (ms) | p95 (ms) |
| :--- | ---: | ---: |
| `perf`: TTL cache hit | 0.0014 | 0.0022 |
| `perf`: 8 fake tasks at concurrency 4, scheduling overhead | 0.4733 | 0.9074 |
| `perf`: 256-token backpressure stream | 0.2385 | 0.3255 |
| `language-ux`: detect language | 0.0513 | 0.0699 |
| `language-ux`: parse approval verdict | 0.0118 | 0.0242 |
| `agent-orchestra`: event replay (~200 events) | 0.1174 | 0.1575 |
| `agent-orchestra`: message admission | 0.0011 | 0.0020 |
| `owner-policy`: evaluate 20 scoped rules | 0.0023 | 0.0029 |
| `outcome-ledger`: verify and close | 0.0198 | 0.0225 |
| `regret-model`: predict after 100 training rows | 0.0060 | 0.0072 |
| `skill-lab`: compare 10 paired replays | 0.1738 | 0.4420 |
| `api-mcp`: list 20 fixtures in memory | 0.0299 | 0.0465 |
| `web-console`: render HTML for 20 agents | 0.0221 | 0.0373 |

**Limits:** These are local building blocks, not evidence of end-to-end enforcement. The application must own wake polling, dispatch timing (including when to flush digests) and owner authentication. The verifier checks provided claims and evidence, not the truth or completeness of untagged prose; the low-level ledger close is still exposed. Registries, proposals and ledger are in memory. Skill replay scores supplied runs; the veto score is heuristic, not calibrated on real owners. The console is fixture-backed, with no live agent transport; the catalog is list-only with a placeholder token and was not socket-tested. The sandbox's Node 20 is below the upstream Node 22.19 minimum. No real calls, keys, tool actions, push, or deployment were involved.

## Round 5 Status (`super/round-5`)

| Item | Result | Commit |
| :--- | :--- | :--- |
| 1 | Ledger-backed sequential, fan-out, and resumed runs gate completion through `OutcomeLedger`; low-level success writes are denied without an explicit per-task owner waiver. | `8a561a0` |
| 2 | Single-writer, atomic JSONL transaction segments replay tasks, audits, and follow-up wakes. The wake scheduler catches up on restart; eval-harness blobs can persist with their existing SHA-256 references. | `e22bc47` |
| 3 | Opt-in streaming OpenAI-compatible chat and JSON/base64 speech ports; telephony is a signing/provider interface only. Ordered registry checks health and attempts at most one alternative. | `3bef360` |
| 4 | Parallel shadow observation records paired outputs, output equality, and latency/cost deltas through replay; only the primary response returns to the action path. | `89b836a` |
| 5 | Chronological fit/evaluation, reliability bins, and Brier score. The owner's threshold applies to the calibrated score. Skill decisions are logged to the task ledger before state changes. | `22b2ff3` |
| 6 | Ephemeral loopback socket tests cover REST/MCP catalog auth and exact authority/origin checks. Audited owner opt-in enables explicitly configured TLS beyond loopback. The console polls snapshots for timeline and inbox data. | `b8d570a` |
| 7 | Repository-driven Node check, local instructions, final checklist/audit bypass tests, and measured roadmap. | This documentation commit |

**Package-scoped results:** 94 tests passed: `owner-policy` 8, `outcome-ledger` 11, `agent-orchestra` 44, `eval-harness` 6, `http-adapters` 5, `regret-model` 5, `skill-lab` 3, `api-mcp` 5, `web-console` 7. Unchanged accepted baselines not rerun: `perf` 11, `language-ux` 174, `voice-telephony` 9, `tool-runtime` 23. Architecture passed across 29 packages, 189 source files and 161 workspace edges. See [Round 5 local checks](./ROUND-5-LOCAL-CHECKS.md) to rerun using a supported Node runtime.

**Round 5 benchmark snapshot:** all 19 within budget. Measured on sandbox Node `20.20.2`, below the repository minimum of `22.19.0`. These are fixture timings, not provider latency or production disk performance.

| Package / workload | Mean (ms) | p95 (ms) |
| :--- | ---: | ---: |
| `perf`: cache hit | 0.0016 | 0.0016 |
| `perf`: 8 mock tasks, concurrency 4 | 0.3551 | 0.3967 |
| `perf`: 256-token backpressure | 0.2313 | 0.6634 |
| `language-ux`: detection | 0.0474 | 0.0730 |
| `language-ux`: approval parsing | 0.0105 | 0.0154 |
| `agent-orchestra`: event replay | 0.1682 | 0.1391 |
| `agent-orchestra`: message admission | 0.0011 | 0.0018 |
| `owner-policy`: 20 scoped rules | 0.0022 | 0.0028 |
| `outcome-ledger`: verify/close | 0.0324 | 0.0531 |
| `outcome-ledger`: journal append | 0.0260 | 0.0416 |
| `outcome-ledger`: replay 20 segments | 0.2115 | 0.2519 |
| `http-adapters`: parse 24 SSE deltas | 0.1379 | 0.1778 |
| `eval-harness`: shadow pair with report | 0.1277 | 0.1516 |
| `regret-model`: predict, 100 trained rows | 0.0058 | 0.0068 |
| `regret-model`: calibrate 500 rows | 0.1210 | 0.1484 |
| `skill-lab`: compare 10 paired runs | 0.1544 | 0.2069 |
| `api-mcp`: list 20 fixtures | 0.0298 | 0.0461 |
| `web-console`: render 20 agents | 0.0173 | 0.0197 |
| `web-console`: refresh 20 agents from in-memory API | 0.1356 | 0.1955 |

**Scope and risks:** The verifier checks the bound checklist and supplied evidence; it is not an independent factual auditor. Deployment must provide trusted collectors, checkpoints, and authenticated owner identity. The single-process journal is not a multiprocess database; wake delivery is at least once. Policy settings and skill state are not automatically restored from audit records. Calibration and shadow work used fixtures; neither the transport nor any deployed provider was tested outside loopback. Console snapshots are read-only, and browser asset hosting and non-loopback TLS interoperability remain unverified.

## Round 6 Plan

1. **Finish preflight on supported Node.** Test crash recovery on a target filesystem, expiry and owner authentication in the host control plane, data redaction, and the actual packaged console on loopback. Add explicit retention, backup, and recovery guidance for local journals.
2. **Run a small, consented live evaluation.** Start with read-only tasks and shadow models, explicitly authorized by the owner. Measure verified task completion, Brier score and false veto rate, wake retries, latency, and cost against a fixture and primary baseline. Keep telephony and side-effecting adapters out of this cohort.
3. **Package the local product.** Produce a versioned offline-capable distribution with a loopback launcher and a bundled console, then add a docs site with provider contracts, privacy notes, and a troubleshooting guide.
4. **Add plugin skills.** Define versioned manifests and scope declarations. Evaluate candidates in replay, record authenticated owner decisions, and ship a rollback mechanism before enabling dynamic plugin installation.

---

## Round 6 Status (`super/round-6`)

| Item | Local result | Commit |
| :--- | :--- | :--- |
| 1 | Offline runtime inventory found only Node 20.20.2. A strict, timeout-bounded owner-run gate executes package builds and tests one at a time on Node 22.19.0 or newer. | `accc162` |
| 2 | Stable wake keys, durable plan/application records, and crash recovery. Tests kill a process after plan append and after local effect commit, then replay with a fake clock. A fake external receiver demonstrates keyed deduplication across a lost receipt. | `296838c` |
| 3 | Hash-checked snapshots and journal tails restore tasks, wake effects, `OwnerPolicyStore` configuration, and skill decisions. Tests detect valid-JSON corruption and replay a promoted and rejected skill. | `6e54a5e` |
| 4 | A separate owner token and short-lived target/choice-bound challenge protect approvals and skill decisions on REST and MCP. The console uses those routes; tests cover forged, expired, mismatched, and replayed input. | `687c133` |
| 5 | Root `open-instinct-super` launcher: same-origin loopback fixture console and API, check, replay, typed policy commands, and fixture eval. The launcher never starts real providers. See the [quickstart](./QUICKSTART.md). | `9afd1c9` |
| 6 | Offline docs site, English body text, seven navigation locales, and a generator/checker that rejects broken local links. | `673f1f3` |
| 7 | Versioned, data-only [fixture skills](../packages/plugin-skills/README.md), explicit needs, unsigned signature placeholders, and two samples. Paired replay compares two versions without activating either. | `f349e45` |
| 8 | [Consented read-only pilot design](./LIVE-EVAL-PLAN.md) with proposed owner controls, spending and data limits, and stop rules. Nothing live was run. | `b6b2bf8` |
| 9 | Measured roadmap and next-round plan. | This documentation commit |

**Local package results:** 108 tests passed on Node 20.20.2: `owner-policy` 8, `outcome-ledger` 16, `agent-orchestra` 44, `eval-harness` 6, `http-adapters` 5, `regret-model` 5, `skill-lab` 4, `api-mcp` 7, `web-console` 8, `super-cli` 2, `plugin-skills` 3. `perf`, `language-ux`, `voice-telephony`, and `tool-runtime` suites were not rerun in the sandbox. Architecture passed for 31 packages, 193 source files, and 183 workspace edges. The [Round 6 checks](./ROUND-6-LOCAL-CHECKS.md) document the supported-runtime gate; it did not run the suites here.

**Benchmark snapshot:** all 23 passed their budgets. Mean and p95 are local fixture timings in milliseconds, not provider latency or production storage throughput.

| Package / workload | Mean (ms) | p95 (ms) |
| :--- | ---: | ---: |
| `perf`: cache hit | 0.0015 | 0.0014 |
| `perf`: 8 mock tasks, concurrency 4 | 0.3534 | 0.4442 |
| `perf`: 256-token backpressure | 0.2059 | 0.3999 |
| `language-ux`: detection | 0.0463 | 0.0670 |
| `language-ux`: approval parsing | 0.0101 | 0.0147 |
| `agent-orchestra`: event replay | 0.1511 | 0.1492 |
| `agent-orchestra`: message admission | 0.0014 | 0.0029 |
| `owner-policy`: 20 scoped rules | 0.0024 | 0.0028 |
| `outcome-ledger`: verify and close | 0.0287 | 0.0538 |
| `outcome-ledger`: journal append | 0.0308 | 0.0441 |
| `outcome-ledger`: replay 20 segments | 0.7778 | 1.4496 |
| `outcome-ledger`: snapshot plus five segments | 0.2560 | 0.3376 |
| `outcome-ledger`: idempotent wake (in-memory) | 0.0599 | 0.1139 |
| `http-adapters`: parse 24 SSE deltas | 0.1675 | 0.2505 |
| `eval-harness`: shadow pair with report | 0.1695 | 0.2193 |
| `regret-model`: predict, 100 trained rows | 0.0062 | 0.0081 |
| `regret-model`: calibrate 500 rows | 0.1122 | 0.2146 |
| `skill-lab`: compare 10 paired runs | 0.1870 | 0.3613 |
| `api-mcp`: list 20 fixtures | 0.0372 | 0.0575 |
| `api-mcp`: owner challenge and decision | 0.0451 | 0.0754 |
| `web-console`: render 20 agents | 0.0259 | 0.0359 |
| `web-console`: refresh 20 agents from in-memory API | 0.2069 | 0.2820 |
| `plugin-skills`: load one version from three files | 0.1423 | 0.2418 |

**Known limits:** Journal-local effects are exactly once under the single-writer contract. For external effects, callers must prove the destination atomically commits the effect with the same idempotency key; an arbitrary provider callback cannot provide that guarantee. Fast replay validates the chosen snapshot and tail; use full replay to validate every stored snapshot and rescan every committed segment. Hashes detect accidental corruption but do not authenticate the local writer. Skill decisions with a recorded playbook restore it; legacy audit rows without a playbook restore the decision when the original draft is supplied. Outstanding owner challenges expire or are invalidated at restart. A consumed challenge does not roll back a separate skill commit or provide general multi-user authentication. Browser assets and API routes were socket-tested on loopback but not end-to-end in a browser or outside loopback. Plugin signing is a placeholder, not a trust claim. The local launcher is not a live deployment or a standalone install artifact.

## Round 7 Status — implemented locally, fixture evidence only

1. **Publisher trust:** Node Ed25519 checks bind the manifest and entry/test bytes. Owner approval, revocation and the accepted version floor are audited; unsigned skills are fixture-only by default. Temporary-key tests cover tampering, downgrade and revocation.
2. **Evaluation safeguards:** Added local consent, field redaction, withdrawal and stop rules. No live run. The host must authenticate consent and enforce stops and retention; the local gate alone does not do that.
3. **External idempotency:** The [receiver contract](EXTERNAL-IDEMPOTENCY.md) and loopback implementation exercise atomic receipt replay, lost replies and same-key/different-payload rejection. No provider call was made.
4. **Console:** The browser was unavailable. A small simulated-page test passed; the [owner browser script instructions](ROUND-7-LOCAL-CHECKS.md) are ready. No screenshots or browser pass.
5. **Recovery:** Tests covered writer exclusion, incomplete and misplaced segments, and disk-full simulation. The recovery drill restored and appended to a verified copy. Host-filesystem crash behavior remains unproven.
6. **Performance:** Profiled five fixture workloads, checked fake fan-out at 1/2/4/8 workers and measured retained heap for long event logs. [Measured results and limitations](ROUND-7-PERFORMANCE.md).
7. **Documentation:** The [plain-English overview](OVERVIEW.md) separates what is built, what was checked locally and what has no live evidence.

On Node v20.20.2, 341 scoped tests across 15 packages and all 30 fixture budget checks passed. The strict runtime gate requires Node 22.19 or later and stopped before running its suites. No push, deployment or live evaluation.

## Round 8 Plan

1. **Close the evidence gap first.** On an owner machine with supported Node and a preinstalled browser, run the strict gate and packaged console smoke test. Check keyboard access, owner decisions and screenshots. Run the recovery drill on the intended filesystem; document backup verification and stale-lock handling.
2. **Harden persistence and release.** Verify durable publisher audit replay and safe recovery; define event-log retention and resource limits. Build a reproducible offline bundle and verify it on a clean machine.
3. **Make evaluation controls enforceable by the host.** Add authenticated consent, durable withdrawal and deletion, periodic budget/expiry checks, and auditable cancellation. Keep evaluation disabled and rehearse all cases with fixtures before asking the owner to approve any live pilot.
4. **Keep provider effects disabled until ready.** Validate receipt retention, reconciliation and duplicate-effect handling using destination test doubles. Do not enable telephony or write providers based on loopback tests.

## Round 10 Status — local-only implementation, fixture evidence

### Part A — audit fixes

| Item | Status and evidence | Commit(s) |
| --- | --- | --- |
| A16 | Root test now builds workspace outputs first and reports aggregate JSON counts. The one full run remains non-green on unsupported Node 20.20.2: 1,569/1,571 passed, 1 failed, 1 pending; 439/448 suites passed and 2/31 package commands failed. Not rerun. | `1b3f6fd` |
| A08 | Bounded event history preserves sequence/truncation state; producer, consumer and limiter waiters have caps and benchmark budgets. | `e4c6e73` |
| A09 | Shared journal lease, single startup replay and cached decision projection. Focused CLI tests/build passed; the follow-up typecheck passed. | `83e0a20`, audit follow-up `90c68f3` |
| A10 | Full replay checks every snapshot/segment; temporary-copy restore drill passed. Target filesystem/power-loss rehearsal remains open. | `9c1924d` |
| A04 | Module-backed timed-out tools run in disposable workers which are terminated on timeout/abort; inline callback work remains cooperative. | `3b305ec` |
| A05 | Independent HTTPS origin allowlist, DNS validation/pinning, IPv6 parsing and full `3fff::/20` documentation-prefix boundary. Fakes only; no external request. | `e7fbf7c`, `fad79cd`, `3dcde6f` |
| Console review | Focus restoration, bidi isolation, clear polling states and inbox-first order; no real-browser evidence. | `c2f0756` |
| Audit refresh | Root `AUDIT.md` updated with follow-up evidence and limitations. | `a7c120c`, `90c68f3` |

### Part B — local capabilities

| Deliverable | Scope and focused evidence | Commit(s) |
| --- | --- | --- |
| Tool catalog and quality tools | Metadata-only `ToolCatalog`; fixture docs lookup, browser inspection and UI assertions; 4/4 catalog and 26/26 runtime tests. | `168e49c`, `db8438d` |
| Versioned skill fixtures | Five inert JSON skills and author guide; 7/7 package tests. | `e7ae801` |
| Plain-file memory | Canonical Markdown export, checksum, atomic owner-only writes, symlink-safe load and deterministic read-only recall; 44/44 package tests. | `e4b32fd` |
| Replayable traces | Canonical checksummed event bundles, deterministic span tree, bounded validation and read-only console panel; `agent-orchestra` 49/49, `api-mcp` 7/7, `web-console` 17/17. | `fa1c3b3`, `2ec0164` |
| Fake voice provider swap | Captures one fake STT/TTS pair for a complete turn and switches between turns; `voice-telephony` 10/10 and fake-clock latencies 185 ms / 110 ms. No live provider. | `7001e71` |
| Research and handoff docs | Fifteen repository metadata snapshots and decisions; roadmap, overview and local-export instructions refreshed. | [Research synthesis](RESEARCH-ROUND-9.md) |

`node tools/check-bench.mjs` passed all 42 metrics, including new 111-span tree-build and checksummed-replay budgets. Other scoped Round 10 results include `perf` 16/16, `outcome-ledger` 25/25, `super-cli` 6/6 and `http-adapters` 9/9. No full-suite rerun, live provider, browser service, deployment, push, or remote was used. Remaining evidence gaps are a supported Node >=22.19.0 run, real browser/accessibility checks, target-filesystem and clean-machine recovery/export rehearsal, and live integrations only after separate owner approval.

## Round 11 Status — local-only vendor review

### Item 1 — bounded audit redaction (Apache-2.0)

Reviewed OpenMausBot at `95f3c9f1628ce72b8b83373af7bfa46400f1c187`; its root Apache-2.0 `LICENSE` and `NOTICE` are preserved with the selected files. The new `@open-instinct/audit-redaction` leaf adapts credential-shaped text masking and generic sensitive-field classification. `@open-instinct/tool-runtime` applies the bounded projection to audit records and thrown error text while leaving tool arguments and successful outputs unchanged. This closes new audit finding A17; it does not create a secret vault or change the autonomous owner-policy defaults. Nothing under `enterprise/` was read or copied; no product name or mascot is used in the product API or UI. See the [Round 11 vendor log](./VENDORING.md) and root [third-party notices](../THIRD_PARTY_NOTICES.md).

**Focused evidence:** `@open-instinct/audit-redaction` 6/6 tests/build; `@open-instinct/tool-runtime` 29/29 tests/build; architecture unit tests 7/7; architecture CLI 33 packages, 202 source files and 189 workspace edges; all 43 benchmark budgets passed. The new audit-redaction fixture mean/p95 was 0.1266/0.1637 ms (0.75/2.0 ms budgets). These checks ran on Node 20.20.2, below the required Node >=22.19.0; they do not replace the supported-runtime gate. Tests use placeholder values only. No payments, live providers, full-suite rerun, push or deployment.

---

## Round 13 Status — local console and flow-editor integration

| Item | Local delivery | Evidence |
| :--- | :--- | :--- |
| 1 | Extended the fixture console state with a bounded, read-only outcome-ledger projection and a validated replayed trace view. The ledger exposes task state/result/evidence but omits owner ID, original request text, follow-ups and artifact paths; unknown projection fields are rejected. | `api-mcp` 7/7 and `web-console` 22/22 focused tests; browser fixture includes ledger and trace. |
| 2 | Added Arabic console locale and RTL layout, stable disclosure state and focus through polling/locale repaint, skip links, clear page heading hierarchy and >=44px shell controls. | Chromium/axe: zero violations in desktop/mobile English LTR and Arabic RTL; all 21 keyboard targets visited; 8 screenshots in `docs/screenshots/`. |
| 3 | Added a flow editor for validated keyword triggers and action names/JSON inputs, with English/Arabic strings and a deterministic dry run through in-memory fake channel/action/clock ports. | `flows` 5/5 and browser interaction/validation checks. The fixture editor does not persist changes or execute real actions. |
| 4 | Packaged the flow and console browser modules in the local fixture shell with same-origin assets and a nonce-constrained CSP; extended the Chromium audit for keyboard traversal, skip links, disclosures, target dimensions, fake dry runs and error capture. | Eight viewport/direction screenshots; no browser page errors. No external network or provider was used. |
| 5 | Hardened the root test runner: serial package execution by default, one Vitest worker, bounded per-package heap/time and JSON summaries. | Two Node 22.19.0 root runs each: **1,666/1,667 passed, 0 failed, 1 pending (`inkbox`); 475/475 suites; 0/34 package commands failed**. Four changed-package builds and focused tests passed (41/41). |
| 6 | Refreshed the audit and owner overview, and added the local-only bundle/source-archive exporter plus [export handoff](../EXPORT-README.md). Export requires a clean tree and local refs; generated artifacts are outside Git. | Architecture passed 34 packages / 206 files / 194 edges / 9 rules; the benchmark gate passed 43/43, and the offline docs check passed 25 pages / 166 links. The full workspace `pnpm run typecheck` was attempted twice but killed with exit 137 during its serial build (first at `apps`, then `core`); this remains incomplete. |

**Round 13 limits:** The Chromium run covers only the local fixture shell; it does not establish cross-browser behavior, screen-reader usability, production security or live API/provider operation. The editor keeps changes in local UI state and does not persist them. A complete repository-wide typecheck is still outstanding after two environment kills. The [Round 13 local-check record](./ROUND-13-LOCAL-CHECKS.md) has exact commands, results and screenshot paths. No remote, push or deployment was used.

## Round 14 Plan

1. Revisit the resource-limited workspace typecheck with a reproducible bounded diagnostic, and report a true completion result rather than treating exit 137 as a pass.
2. Run the fixture console across additional browsers and assistive technologies; keep the current Chromium/axe results clearly scoped to the local UI.
3. Decide whether flow editing needs durable host persistence. If so, define an explicit host-owned save contract and authorization path before enabling persistence; keep fake dry runs separate from real action dispatch.
4. Rehearse the local export on a clean clone/machine and verify dependency preparation; test storage recovery/backup on the intended filesystem. The bundle and checksum do not establish offline installation or sender authenticity.
5. Keep live providers, external effects and evaluation disabled until separately approved and validated service by service.

## Round 15 Status — local-only source work and synthetic fixtures

| Part | Delivery | Focused evidence and boundary |
| --- | --- | --- |
| S — plugin skills | Added ten inert data-only adaptations to `@open-instinct/plugin-skills`; exact upstream snapshots, license copies, hashes and dispositions are recorded in the package and [`VENDORING.md`](VENDORING.md). | Node 22.19.0: package build passed; 18/18 tests passed. Fixtures use synthetic rows and existing owner-policy gates. |
| C — Context.dev output ceiling | Added an original UTF-8 byte limiter for the final wrapped answer, preserving whole source URLs where possible and marking omitted content; no Headroom code or dependency is used. | Node 22.19.0: 9/9 tests and no-emit typecheck passed. **A successful Context package build remains unconfirmed** after resource-limit failures. |
| F — finance fixtures | Added dependency-free `@open-instinct/finance-fixtures` with eight immutable, arbitrary-unit synthetic OHLCV, quote, execution-event and cash-ledger examples. See the [fixture guide](FINANCE-FIXTURES.md). | Node 22.19.0: 11/11 tests, package typecheck/build, architecture and offline docs checks passed. No upstream finance code/data, market feeds, accounts or execution service are included. |

The exact per-file source dispositions are in [`VENDORING.md`](VENDORING.md); the [Round 15 local-check record](ROUND-15-LOCAL-CHECKS.md) separates supported-runtime evidence from the outstanding Context build. No full workspace suite or repository-wide typecheck was rerun. No push, deployment, live provider, broker, account or user data was used.

## Round 16 Status — local-only skill and offline finance work

| Part | Delivery | Focused evidence and boundary |
| --- | --- | --- |
| S — plugin skills | Added twelve inert JSON fixture adaptations from MIT/Apache-2.0 sources; source pins, files, hashes, license copies and no-copy dispositions are recorded in [`VENDORING.md`](VENDORING.md). | Node 22.19.0: package build and typecheck passed; **30/30 tests** passed. Fixtures use invented rows and `fixture.read`; no upstream handler, browser session or hosted service was run. |
| F — finance helpers and integration | Extended the eight arbitrary-unit fixtures with original indicators, risk metrics, chronological splits, bounded paper-only accounting, close-signal/next-observed-open backtests and exact IPv4-loopback fixture reads. Added metadata-only tool manifests, fake-only flow dry-runs and an optional read-only finance summary/panel. | Five scoped package builds and typechecks passed; **82/82 tests** passed. Architecture passed for 35 packages / 222 source files / 203 edges / 9 rules; benchmarks passed 43/43; offline docs passed 29 pages / 197 links. No external finance data/feed, account, broker, provider or live execution path was used. |

See the [Round 16 local-check record](ROUND-16-LOCAL-CHECKS.md) for commands and scope. This does not establish a full workspace test run or a successful whole-workspace typecheck: an earlier whole-workspace attempt exited 137 under the sandbox memory limit, and the Context package build remains unconfirmed. No push or deployment occurred.

---

## Prior Art and Ideas

Most first-party packages in this repository are authored in clean TypeScript without external code. Round 11 adds one documented Apache-2.0 adaptation in `@open-instinct/audit-redaction`; Rounds 15 and 16 add twenty-two inert MIT/Apache-2.0 plugin-skill fixture adaptations. The finance package now contains eight original synthetic datasets and original offline compute helpers; its reviewed upstream finance projects remain ideas-only. Exact source files, commits, licenses, hashes and dispositions are recorded in [`docs/VENDORING.md`](./VENDORING.md), `third_party/` and root [`THIRD_PARTY_NOTICES.md`](../THIRD_PARTY_NOTICES.md). Strictly copyleft/GPL or unclear-license voice/SIP stacks (`OHF-Voice/piper1-gpl`, `pjsip/pjproject`, `asterisk/asterisk`, `signalwire/freeswitch`) remain **explicitly excluded** and are never depended upon or copied. The Round 9 research synthesis records 15 GitHub API license/star snapshots and the ideas taken or declined in [RESEARCH-ROUND-9.md](RESEARCH-ROUND-9.md); `NOASSERTION` and `null` are preserved verbatim rather than guessed.

| Project | Repository URL | License | Ideas & Architectural Patterns Adapted |
| :--- | :--- | :--- | :--- |
| **Mem0** | `https://github.com/mem0ai/mem0` | Apache-2.0 | Hybrid fact extraction, deduplication/consolidation lifecycle, and scored preference retrieval in `@open-instinct/memory-evolve`. |
| **Letta (MemGPT)** | `https://github.com/letta-ai/letta` | Apache-2.0 | Explicit self-editing memory tools (`memory_query`, `memory_correct`), tiered memory digests, and provenance auditability. |
| **OpenHands** | `https://github.com/All-Hands-AI/OpenHands` | MIT | Append-only action/observation event stream (`OrchestraEventLog`) as the single source of truth for state projection, replay, and evaluation (ADR 0001). |
| **LangGraph.js** | `https://github.com/langchain-ai/langgraphjs` | MIT | Serializable step checkpoints (`OrchestraCheckpoint`), deterministic resume, typed shared state channels (`TypedScratchpad`), and parallel fan-out/join reducers. |
| **OpenAI Agents JS** | `https://github.com/openai/openai-agents-js` | MIT | First-class agent handoffs, parallel input/output tripwire guardrails racing alongside model generation, and hierarchical tracing spans. |
| **CrewAI** | `https://github.com/crewAIInc/crewAI` | MIT | Declarative role-based agent decomposition (`planner`, `researcher`, `executor`, `critic`) with explicit tool and delegation boundaries. |
| **OpenMausBot** | `https://github.com/milind-soni/OpenMausBot` | Apache-2.0 | Earlier rounds considered task routing and token-bound permission brokering as architectural ideas. Round 11's only code adaptation is bounded credential redaction from `shared/redact.ts` and generic field-name classification from `server/redact.ts`; see the vendoring log. |
| **Playwright MCP** | `https://github.com/microsoft/playwright-mcp` | Apache-2.0 | Accessibility-snapshot tree representation with compact element refs (`@e1`, `@e2`) instead of brittle raw CSS/XPath selectors or pixel screenshots in `BrowserPort`. |
| **Stagehand** | `https://github.com/browserbase/stagehand` | MIT | Deterministic action caching by semantic key and automatic self-healing re-snapshot recovery when DOM mutations invalidate element refs (`MockBrowserAdapter`). |
| **Browser Use** | `https://github.com/browser-use/browser-use` | MIT | Indexed interactive element extraction and compact stateful observation loops for agentic web navigation. |
| **Goose** | `https://github.com/block/goose` | Apache-2.0 | Clean capability/extension port boundaries (`BrowserPort`, `ExecPort`, `ToolSpec`), risk-tiered execution gates, and MCP-native extensibility (ADR 0002). |
| **whisper.cpp** | `https://github.com/ggml-org/whisper.cpp` | MIT | Chunked utterance transcription boundary and latency accounting in `SttPort` (`@open-instinct/voice-telephony`). |
| **faster-whisper** | `https://github.com/SYSTRAN/faster-whisper` | MIT | Segment-level confidence and locale-hinted speech recognition interface design in `SttPort`. |
| **Vosk API** | `https://github.com/alphacep/vosk-api` | Apache-2.0 | Lightweight offline-capable streaming recognizer port semantics for `SttPort`. |
| **Silero VAD** | `https://github.com/snakers4/silero-vad` | MIT | Frame-level speech probability & `speech_started`/`speech_ended` edge transitions driving instant barge-in in `VadPort`. |
| **Kokoro TTS** | `https://github.com/hexgrad/kokoro` | Apache-2.0 | Low-latency chunked `AsyncIterable` speech synthesis stream cancellation on `AbortSignal` in `TtsPort`. |
| **Pipecat** | `https://github.com/pipecat-ai/pipecat` | BSD-2-Clause | Real-time voice turn-taking pipeline framing and immediate barge-in playback interruption in `CallSession`. |
| **LiveKit Agents & SIP** | `https://github.com/livekit/agents` & `https://github.com/livekit/sip` | Apache-2.0 | Clean separation between conversational `CallSession` state machines and underlying SIP/telephony call-leg adapters (`TelephonyPort`). |
| **drachtio-server** | `https://github.com/drachtio/drachtio-server` | MIT | Programmable SIP signaling control-plane separation informing `TelephonyPort`. |
| **jambonz** | `https://github.com/jambonz` | MIT | Voice verb / call-leg lifecycle decoupling (`dial`, `playAudioChunk`, `stopPlayback`, `setRecording`, `hangup`) in `TelephonyPort`. |
| **dependency-cruiser** | `https://github.com/sverweij/dependency-cruiser` | MIT | Declarative forbidden-import architecture rules represented purely as data and verified statically across workspace packages (`tools/check-architecture.mjs`). |
| **xyflow (React Flow)** | `https://github.com/xyflow/xyflow` | MIT | Graph visualization inspiration; the Round 4b console renders lightweight parent/child relationships without xyflow. |
| **tinybench** | `https://github.com/tinylibs/tinybench` | MIT | Statistical micro-benchmarking and percentile latency budget enforcement implemented in `@open-instinct/perf` and `tools/check-bench.mjs`. |
| **DSPy** | `https://github.com/stanfordnlp/dspy` | MIT | Evaluate program/skill variants and recommend improvements. |
| **Inspect AI** | `https://github.com/UKGovernmentBEIS/inspect_ai` | MIT | Explicit evaluation tasks and scorers over paired runs. |
| **Graphiti** | `https://github.com/getzep/graphiti` | Apache-2.0 | Temporal memory, changed preferences and source history. |
| **Temporal** | `https://github.com/temporalio/temporal` | MIT | Durable execution, wake/retry semantics and recovery design. |
| **Cline** | `https://github.com/cline/cline` | Apache-2.0 | Action-specific owner approvals and decision visibility. |
| **Continue** | `https://github.com/continuedev/continue` | Apache-2.0 | Approval UX and comparing workflow configurations. |
| **Open Interpreter** | `https://github.com/OpenInterpreter/open-interpreter` | Apache-2.0 (Round 4b reference) | Preview of proposed actions and explicit owner decisions. |
| **Langfuse** | `https://github.com/langfuse/langfuse` | NOASSERTION / not verified for reuse | **Ideas only:** traces and score views; no dependency or copied code. |
| **LiteLLM** | `https://github.com/BerriAI/litellm` | NOASSERTION / not verified for reuse | **Ideas only:** usage and cost accounting; no dependency or copied code. |
| **MCP servers** | `https://github.com/modelcontextprotocol/servers` | NOASSERTION / not verified for reuse | **Ideas only:** local tool metadata discovery; no dependency or copied code. |

License labels for the older references are Round 4b attribution notes, not clearance for reuse; recheck the license at an exact revision before adopting code. Round 11's only source-code adaptation is the OpenMausBot redaction component documented above; none of the other listed projects were added as dependencies.

Round 5 adapter ideas only: [OpenAI Node SDK](https://github.com/openai/openai-node) (Apache-2.0; streaming transport shape) and [Temporal](https://github.com/temporalio/temporal) (MIT; bounded retries and durable wake semantics). No copied code or new external runtime dependencies.
Round 6 plugin ideas only: [Goose recipes](https://github.com/block/goose) (Apache-2.0) and [OpenAI Agents JS](https://github.com/openai/openai-agents-js) (MIT). No code copied; no additional runtime dependency on either project.
