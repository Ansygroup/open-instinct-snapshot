# Open Instinct Super: Round 9 critical audit

**Baseline:** accepted Round 8, `e4d9bf3`. File lines refer to that revision, even after a fix moves them. Scope is the Super layer and its boundaries with the upstream workspace, not an exhaustive review of every upstream integration. Severity reflects reachable impact and prerequisites, not a count of hypothetical exploits. No critical remotely reachable defect was established in the fixture configuration. Effort is approximate engineering time, including regression tests.

## Architecture

| ID | Severity | Evidence at baseline | Impact | Proposed fix | Effort |
| --- | --- | --- | --- | --- | --- |
| A01 | High | `packages/agent-orchestra/src/event-stream.ts:47–61` stores an event, hands the same object to listeners and returns the backing array. | An observer or caller can rewrite recorded evidence or ordering; TypeScript readonly does not protect the running object. | Copy at input/listener/return/snapshot boundaries, isolate observer exceptions, and deep-copy projected span attributes. **Fixed R9: `bd7373d`.** Regression `pnpm --reporter=silent --filter @open-instinct/agent-orchestra test event-integrity.test.ts`: baseline 2 failures (observer exception and `__proto__` data loss); fixed 2 passed. | 0.5 day |
| A09 | Medium | `packages/super-cli/src/index.ts:43–56,85–95` takes its own launcher lock, then opens a journal with a separate writer lock; replays twice and copies/scans audit records multiple times per poll. | Confusing recovery ownership; poll and startup work grow with history, despite unchanged-response ETags. | Clarify lock ownership first, then share a verified startup read and add a bounded decision projection. | 2–3 days |

## Code quality

| ID | Severity | Evidence at baseline | Impact | Proposed fix | Effort |
| --- | --- | --- | --- | --- | --- |
| A04 | High | `packages/perf/src/parallel.ts:302–342` signals a timeout but returns `ok` if a noncooperative task resolves later; it also awaits that task indefinitely if it never settles. | Late results can be consumed as valid. A wedged adapter can still stall the batch. | **Late-success/cancellation fix R9: `9f63294`.** `pnpm --reporter=silent --filter @open-instinct/perf test perf.test.ts`: baseline 2 failures (late task and ignored parent cancellation reported `ok`); fixed package suite 13 passed. It retains the concurrency slot until the work really settles; a never-settling task still stalls the batch. Add hard isolation in Round 10. | 0.5 day now; 2–4 days for isolation |
| A11 | Low | `git grep -nE '\b(TODO\|FIXME\|HACK\|XXX)\b' -- '*.ts' '*.mjs'` returned no matches; Round 8 already ran unused-symbol checks for Super packages. `packages/http-adapters/src/index.ts:111–134` has loose JSON casts and inconsistent null handling. | No marker count can establish code quality; malformed replies can produce generic TypeErrors instead of field errors. | Parse unknown replies with explicit object/field checks; keep reusable validation near boundaries. | 1 day |

## Security

| ID | Severity | Evidence at baseline | Impact | Proposed fix | Effort |
| --- | --- | --- | --- | --- | --- |
| A02 | High | `packages/outcome-ledger/src/idempotent-receiver.ts:63–78` checks loopback, Host, Origin, method and key, but not caller identity; accepted requests write through to the ledger at lines 40–47. | Another local process can record fixture effects or claim receipt keys. The reference receiver must not teach that loopback equals authentication. | Require an explicit 16–512 printable-ASCII bearer at server and client, compare before reading the body, and fail closed without a default token. **Fixed R9: `ddb5fee`.** `pnpm --reporter=silent --filter @open-instinct/outcome-ledger test idempotency.test.ts`: baseline 1 failure (unauthenticated POST returned 201, expected 401); fixed 3 passed. | 0.5 day |
| A03 | High | `packages/eval-harness/src/live-eval-safety.ts:65–79,101–108` includes reservations in admission but not in periodic budget checks. | An owner can lower the ceiling while work is in flight and get no cancellation, even after `tick()`. Nothing currently calls a live provider. | Use the reserved-plus-spent invariant on admission and tick and abort active work when the lowered ceiling is exceeded. **Fixed R9: `d924cd5`.** `pnpm --reporter=silent --filter @open-instinct/eval-harness test live-eval-safety.test.ts`: baseline 1 failure (no `budget` stop reason); fixed 6 passed. | 0.5 day |
| A05 | High | `packages/http-adapters/src/index.ts:13–22,29–40` checks scheme and disables redirects, but sends bearer and body to any configured HTTPS origin. Endpoint is environment-supplied, not per task. | A mistaken or compromised endpoint setting can forward model or speech input and credentials to an unintended destination. No evidence of a task-controlled SSRF route; DNS/private routing is still a deployment boundary. | Require a separate exact canonical HTTPS `_APPROVED_ORIGIN` for each adapter; preserve only the explicit IPv4 loopback fixture and reject redirects. **Fixed R9: `e26258e`.** `pnpm --reporter=silent --filter @open-instinct/http-adapters test adapters.test.ts`: baseline 1 failure (HTTPS accepted without approval); fixed 6 passed. No external HTTPS request was made; DNS and egress protections remain Round 10 deployment work. | 0.5 day now; 2–3 days for egress controls |
| A12 | Medium | `packages/plugin-skills/src/index.ts:67–75,91–97` uses fixed filenames and `O_NOFOLLOW` for final path components. `packages/outcome-ledger/src/journal.ts:46–73,143–149` validates generated names and hashes but reads from a locally trusted state directory. | No request-controlled path traversal found in this scope. An untrusted local directory or parent can still affect file resolution and availability; hashes are not permissions or authentication. | Check owner directory permissions and filesystem assumptions; add symlink and interrupted-write cases to recovery validation. | 1–2 days |
| A13 | Medium | `packages/web-console/src/index.ts:16–41` escapes rendered text and attributes; launcher CSP at `packages/super-cli/src/index.ts:20–23`. `packages/web-console/src/api-port.ts:6–15,85–91` validates row counts after unbounded `response.json()` and spreads unknown fields. | No HTML injection found in reviewed output. A malformed or very large local response can still consume memory or produce misleading UI. | Bound bytes before parsing, project known fields only, validate action kinds, and retain the escaping regression. | 1 day |

## Performance

| ID | Severity | Evidence at baseline | Impact | Proposed fix | Effort |
| --- | --- | --- | --- | --- | --- |
| A08 | Medium | `node --expose-gc tools/check-event-memory.mjs`: 1,973,664 / 3,276,480 / 6,939,112 retained heap bytes at 10k/20k/40k events; approximately 0 above baseline after releasing the log. `packages/perf/src/stream-and-cache.ts:30–78` limits buffered items but tracks separate pending producer/consumer lists. | Expected growth is still unbounded over retention time; many concurrent blocked calls can retain more than the item buffer limit. | Define retention/rotation and admission caps; exercise bounded stress in addition to microbenchmarks. | 2–3 days |

The baseline benchmark passed all 30 rules on Node 20.20.2, with full journal replay mean/p95 0.4398/0.5083 ms and unchanged console refresh 0.0432/0.0921 ms. These are fixture timings, not service SLOs, browser latency, RSS peaks, or cold-disk guarantees.

## Testing realism

| ID | Severity | Evidence | Impact | Proposed fix | Effort |
| --- | --- | --- | --- | --- | --- |
| A07 | High | `node tools/check-node.mjs --strict` exits 1 on Node 20.20.2 (required Node >=22.19.0); `tools/check-round-6.mjs` stops there. Browser search returned no executable. `packages/web-console/test/dom.test.ts` is a shim. `packages/http-adapters/test/adapters.test.ts` uses a wall-clock stalled-body test. | No supported-runtime/browser evidence; a shim cannot prove keyboard, focus tree, visual layout, RTL or screen-reader behavior. A wall-clock timeout can be flaky under load even when its assertion is valid. | Run owner gate on supported Node and a real browser; separate controlled deadline tests from a small real loopback smoke. | 1–2 days |
| A16 | Medium | Root `package.json` defines recursive `test` without a build prerequisite. The one `pnpm --reporter=silent test` invocation exited 1 with child output suppressed. A follow-up `pnpm --filter @open-instinct/ample test` failed collection because Vite could not resolve `@open-instinct/core` (2 suites, 0 tests); after `pnpm --filter @open-instinct/core build`, Ample passed 25/25. | A workspace lacking dependency `dist` cannot complete the root suite; the silent invocation obscures which package failed. | Make build/test ordering explicit or use source-level test resolution, preserve logs, and run the full suite after prerequisites on supported Node. | 0.5–1 day |

Reviewed representative tests for actual assertions: console fixture tests check action payloads/escaping; HTTP tests check results, call counts and cancellation; journal tests check replay/corruption behavior. This is not a proof all tests assert meaningful behavior. Fakes and loopback can prove local contracts; they do not prove provider billing, real messages or calls, TLS/DNS routing in production, durable external idempotency, host power-loss behavior, real model quality or real browser usability.

**Round 9 test counts:** the seven changed packages passed 116/116 tests across 23 files (46 agent-orchestra, 24 outcome-ledger, 12 eval-harness, 13 perf, 6 http-adapters, 13 web-console, 2 super-cli). The separate Ample diagnostic after building core passed 25/25 across 2 files. The single recursive full-suite attempt exited 1 and produced no aggregate test count because child output was suppressed; it was not rerun. These results are on unsupported Node 20.20.2 and do not meet the strict Node/browser acceptance gate.

## UX and console design

| ID | Severity | Evidence at baseline | Impact | Proposed fix | Effort |
| --- | --- | --- | --- | --- | --- |
| A06 | Medium | `packages/web-console/src/index.ts:17–18,35–62` renders equally weighted panels, empty lists, repeated action names and replaces focused DOM on a poll. Poll errors are painted by bootstrap (`packages/super-cli/src/index.ts:33–39`) and can remain stale. | Keyboard users can lose their place; a blank view can mean loading, empty or disconnected; owners cannot quickly find the decision for a specific row. | Inbox-first hierarchy, target-specific names, read-only explanation, explicit poll states, persistent action feedback, stale-action suppression, focus restoration/fallback and visible focus. **Top three UX fixes R9: `0b4c62f`; web-console tests 13/13.** Review HTML was fetched/rendered from the real packaged loopback fixture; no browser was available, so layout/AT remain unverified. | 1–2 days |
| A14 | Medium | `packages/web-console/src/index.ts:2,43–46` supports English/Spanish only; launcher stylesheet at `packages/super-cli/src/index.ts:22` is primarily physical margins and a single-column stack; launcher timeline uses audit summaries by design. | Arabic user content can render in an inappropriate base direction; no Arabic shell, full ledger explorer, or verified responsive layout. | **R9 partial: `0b4c62f`** adds bidi-isolated user labels and logical responsive styles. It does not add an Arabic shell or a full ledger explorer; verify RTL/responsiveness with a real browser and design an owner-led evidence view in later rounds. | 2–4 days |

## Docs

| ID | Severity | Evidence at baseline | Impact | Proposed fix | Effort |
| --- | --- | --- | --- | --- | --- |
| A15 | Low | `node tools/build-docs-site.mjs --check`: 17 pages, 110 links, broken-link fixture rejected. `docs/OWNER-RUN-GUIDE.md` points to the gate still named `check-round-6`. | Links passing does not prove that onboarding instructions match the exported environment. Historic gate name and multiple handoff docs confuse ownership. | Keep one owner entry point and clarify current readiness and historical gate labels. | 0.5 day |

## Release and ops

| ID | Severity | Evidence at baseline | Impact | Proposed fix | Effort |
| --- | --- | --- | --- | --- | --- |
| A10 | High | `packages/outcome-ledger/src/journal.ts:46–73,125–133` fast snapshot replay skips historical payloads; sync/hard-link semantics depend on filesystem. `tools/recovery-drill.mjs` uses temporary fixtures; `EXPORT-README.md` states bundle prerequisite and missing dependency cache. | A valid checkpoint is not evidence of an intact old prefix; local drills do not establish target filesystem recovery or a reproducible dependency setup. | Validate backups with full replay, rehearse on the intended filesystem, document stale locks and ship a separately verified dependency cache if needed. | 2–3 days |

## TOP 10 FLAWS

*Risk order is the Round 8 baseline used to choose the Round 9 fixes; statuses below reflect Round 9. A16 is a newly observed test-execution blocker and was not part of that baseline ranking.*

| Rank | ID | Flaw | Plan |
| ---: | --- | --- | --- |
| 1 | A01 | Mutable append-only event evidence | Fixed R9 `bd7373d` |
| 2 | A02 | Loopback write receiver lacks authentication | Fixed R9 `ddb5fee` |
| 3 | A03 | Lowered evaluation budget ignores in-flight reservations | Fixed R9 `d924cd5` |
| 4 | A04 | Timed-out work can report success; hung work can hold its slot | Late-result fix R9 `9f63294`; hard isolation Round 10 |
| 5 | A05 | HTTP endpoint alone chooses where bearer and input go | Fixed approval check R9 `e26258e`; egress controls Round 10 |
| 6 | A07 | Unsupported runtime and no real browser evidence | Round 10 owner verification |
| 7 | A10 | Backup, storage, and offline release evidence incomplete | Round 10 filesystem drill; Round 11 offline release rehearsal |
| 8 | A06 | Polling removes focus and hides what the owner needs to decide | Top three fixes R9 `0b4c62f`; browser validation Round 10 |
| 9 | A08 | Event and waiter retention lack production caps | Round 10 stress and limits |
| 10 | A09 | Two lock layers and repeated startup/poll scans | Round 11 simplify with measured long-history data |

**Fix plan:** Round 9 landed five separately committed audit regressions (`bd7373d`, `ddb5fee`, `d924cd5`, `9f63294`, `e26258e`) and the three console improvements (`0b4c62f`). Round 10 prioritizes supported-Node/browser/AT evidence, hard isolation for noncooperative work, target-filesystem recovery, independently controlled egress and bounded retention/waiters. Round 11 rehearses an offline release on a clean machine, measures long-history projections and lock ownership, and closes remaining UI/documentation gaps. No live provider was contacted; none of this changes the owner's autonomous defaults, owner-controlled gates, ledger or audit settings.

## Round 17 verification — synthetic skills catalog and finance summary

- **Scope and source audit:** added eight distinct `oi-skill-v1` JSON fixtures from four pinned repositories. Original source files, licenses and source records remain under `third_party/`; the package index records the eight source hashes. All fixture packages contain invented strings only, declare `fixture.read`, use unsigned local placeholders and are marked modified for open-instinct. `@open-instinct/plugin-skills` build and tests passed (**33/33**, including source/hash and fake-only checks). No upstream script/tool workflow was executed.
- **Read-only integration:** added a typed optional `ConsoleSnapshot.skills` data-only projection; the API parser bounds it to 100 rows and rejects unknown fields, duplicate IDs and invalid versions/licenses/modes. The bilingual (English/Arabic RTL/Spanish) console renders escaped non-actionable catalog cards alongside an offline finance summary. Super CLI reads the bundled index and computes its summary solely from the built-in synthetic `ohlcv-trend-pullback` fixture; no skill execution path, external market/broker/account integration or investment action was added.
- **Focused checks on Node 22.19.0:** API-MCP and plugin-skills builds passed. Web-console build and tests passed **29/29**; Super CLI build/tests passed **7/7**. Five-package serial build/test chunks were run for all 35 tested workspace packages. Where prerequisites were missing, the first CLI/server build attempts failed to resolve workspace `dist` outputs; after building the server's workspace dependency closure, the five-package chunk passed. A separate combined build command for the plugin-skills/regret-model/server/skill-lab/Super CLI chunk exceeded the enforced 100-second wall-clock limit; its focused tests passed **169/169**, and `regret-model` was then built separately. Other five-package chunks' builds and tests passed; `inkbox` reports one existing skipped test (172 passed, 1 skipped). This is scoped validation and not the aggregate root-suite runner.
- **Workspace checks:** frozen offline install passed for all 36 workspace projects; `node tools/check-architecture.mjs` passed **35 packages / 223 source files / 208 workspace edges / 9 boundary rules**; `node tools/check-bench.mjs` passed **50/50** metrics. These deterministic local benchmark figures vary by run and machine; they are not SLOs. `git diff --check` passed. The browser check script now waits for skills/finance and checks localized headings, but it was **not run**: local Playwright/Chromium/axe paths are unavailable, and browser tooling was not installed.
- **Remaining:** `docs/ROUND-17-LOCAL-CHECKS.md` records package chunks and checks. This round remains local and uncommitted; no push or deployment occurred. No physical UI automation, live endpoint, market data, account, broker, provider or external request was used. Full-workspace tests/typecheck and real-browser/AT evidence are not claimed by this record.
