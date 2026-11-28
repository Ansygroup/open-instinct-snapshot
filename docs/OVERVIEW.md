# Open Instinct Super: what you can try today

Open Instinct Super is a local workbench for running and reviewing assistant tasks. It can show what a task did, record its result and evidence, and ask the owner to decide when a rule calls for it. The packaged demo uses made-up tasks and responses: it does not contact a model, make a phone call, or connect an account. Earlier rounds added metadata-only tool discovery, fixture-backed quality tools and skills, deterministic plain-file memory export/recall, replayable trace bundles and fake-only voice-provider swaps. **Round 13** brings a bounded, read-only outcome-ledger projection and replayed traces into the local console, adds a validated flow editor with fake-channel dry runs, and checks the packaged fixture UI in Chromium at desktop/mobile sizes in English LTR and Arabic RTL. Round 15 adds a bounded output ceiling for untrusted web answers and an offline synthetic finance-fixture catalog. Round 16 adds twelve inert skill samples plus original offline indicators, risk metrics, walk-forward splits, an event-driven paper backtest, metadata-only finance tools, a fake-only flow-editor path and an optional read-only finance summary. An explicit market-data helper serves only built-in synthetic rows over IPv4 loopback; there is no external market feed, account, broker, provider or live trading service. The wider repository includes upstream integrations; their presence does not mean the demo uses them or that this round verified them.

## How it fits together

```text
Owner --> Local console --> Local API --> Owner policy
                                |              |
                                v              v
                             Task runner --> Fake model / tools
                                |
                                v
                   Event log + task journal --> Replay and evaluation
```

The owner can watch a task in the console and review a pending decision. Optional owner gates are off by default, while task records, verification, and audit remain on. A task-specific verification waiver is possible and is recorded. External adapters stay off unless deliberately configured; live evaluation stays off.

## What the checks actually show

| Capability | Built | Tested with fakes or locally | Proven live |
| --- | --- | --- | --- |
| Synthetic finance fixtures | Yes | Eight immutable invented datasets; indicators, risk conventions, chronological splits, next-observation paper backtests and exact-loopback fixture reads use synthetic/local tests | None; no external market feed, account, broker, live execution, or investment advice |
| Task runs, owner rules and outcome records | Yes | Fake tasks, replay, and owner decision tests | None |
| Plugin publisher checks | Yes | Temporary signing keys; tests for altered files, old versions and revoked keys | None |
| Live-evaluation safeguards | Local controls only | Consent, redaction, stop rules and withdrawal with made-up data | None |
| Retrying an external action without duplicating it | Reference receiver only | Local receiver: lost reply, retry, restart and conflicting payload | None |
| Packaged console | Yes | Local fixture API plus Chromium checks at desktop/mobile widths in English LTR and Arabic RTL; axe, keyboard navigation, validation, interactions and screenshots | None; no live providers or accounts |
| Outcome ledger and trace review | Yes | Bounded read-only fixture projection, redacted fields and validated replayed trace tree in the console | None; no live agent-to-console feed |
| Flow editor | Yes | Validated keyword/action fields and deterministic fake-channel dry runs, including synthetic finance outputs and an in-memory paper ledger; loopback/owner-setting actions are blocked | None; edits are not persisted and live actions are not run |
| Journal failure and recovery | Yes | Temporary directories, simulated disk-full and a recovery drill on a copy | None |
| Model, speech and phone integrations | Opt-in model/speech adapter contracts and a phone-provider interface | Fake model/speech responses and simulated calls only | None |
| Tool catalog and quality tools | Metadata-only catalog; docs lookup, browser inspection and UI assertions | Fixture documents and fake browser for tool tests; Chromium console audit used local assets only | None |
| Versioned plugin skills | Existing samples plus ten inert Round 15 source-adapted fixtures and an authoring guide | Local fixture loading and package tests | None |
| Plain-file memory | Stable Markdown export, checksum verification and deterministic read-only recall | Temporary files, corruption/symlink tests and package-scoped checks | None |
| Replayable trace bundles | Canonical checksummed event bundle, deterministic span tree and console panel | Local event fixtures, tamper/shape tests and escaping checks | No live agent-to-console trace feed |
| Voice provider swap | Atomic STT/TTS pair selection at a turn boundary | Fake adapters and fake clock only; no external calls | None |

Start with the [quickstart](QUICKSTART.md). The [Round 7 local checks](ROUND-7-LOCAL-CHECKS.md) explain the earlier owner browser script and journal drill; [Round 13 local checks](ROUND-13-LOCAL-CHECKS.md) record current build, root-suite, browser and accessibility evidence; [AUDIT.md](../AUDIT.md) tracks findings and remaining limitations. On Node 22.19.0, the Round 13 root workspace suite passed twice with identical aggregates: 1,666/1,667 tests passed, 0 failed, 1 pending (`inkbox`), 475/475 suites passed and 0/34 package commands failed. Focused builds and tests passed for `api-mcp`, `flows`, `web-console` and `super-cli` (41/41 tests); architecture passed for 34 packages, and all 43 benchmark metrics were within budget. The fixture-based Chromium check reported zero axe violations in desktop/mobile English LTR and Arabic RTL, visited all 21 keyboard targets and generated eight screenshots. The repository-wide `pnpm run typecheck` was attempted twice but was killed by the environment with exit 137 during its full serial build; it remains unverified. Browser evidence is local-fixture Chromium only, not a screen-reader study, cross-browser check or live integration test. The local bundle/source-archive handoff and prerequisites are documented in the root [EXPORT-README](../EXPORT-README.md).

## Packages in this repository

| Package | What it does |
| --- | --- |
| `agent-orchestra` | Runs tasks with one or more agents; can serialize checksummed event bundles and replay them into deterministic span trees. |
| `ample` | Upstream tool for publishing workspace apps through Ample. |
| `api-mcp` | Serves the local tool list, console state (including optional trace, bounded outcome-ledger and synthetic-finance projections) and authenticated owner decisions. |
| `apps` | Upstream bridge to connected apps through Composio. |
| `arabic-ux` | Keeps older Arabic language helpers working with the shared language package. |
| `atomicmail` | Upstream connector for a hosted agent inbox. |
| `cli` | Upstream command-line tool for creating, connecting and managing agents. |
| `computer` | Upstream bridge to desktop controls. |
| `context` | Upstream connection for live web answers. |
| `core` | Upstream assistant runtime for prompts, tools, memory and schedules. |
| `eval-harness` | Compares recorded runs and supplies local safeguards for a possible future evaluation. |
| `finance-fixtures` | Provides eight immutable synthetic fixtures plus original indicators, risk metrics, walk-forward helpers, a paper ledger, next-observation backtest and explicit loopback-only fixture server/client; no live market data or broker. |
| `flows` | Validates flow definitions and runs explicit channel/action/clock ports; finance dry-run presets use synthetic fixtures and a per-run paper ledger while blocking loopback and owner-setting actions. |
| `gateway` | Upstream relay that routes messages to hosted agents. |
| `http-adapters` | Optional model and speech connections, plus the agreed shape of a phone provider connection. |
| `inkbox` | Upstream bridge for identities and messages through Inkbox. |
| `keenable` | Upstream tool for web search and page retrieval. |
| `language-ux` | Detects language and interprets date, time and approval phrases. |
| `memory-evolve` | Stores and updates remembered facts and preferences; exports a stable local Markdown snapshot for deterministic read-only recall. |
| `network` | Handles trusted contacts, invitations and permissions between assistants. |
| `outcome-ledger` | Records task outcomes, evidence, follow-ups and receipts in a replayable journal. |
| `owner-policy` | Lets the owner manage permissions, temporary rules, trusted publishers and audit history. |
| `payments` | Upstream wallet package, untouched by this work and not exercised. |
| `perf` | Runs work in parallel, handles fast-moving streams and measures fixture speed. |
| `plugin-skills` | Loads versioned skill descriptions and checks publisher signatures when required; includes existing fixtures plus 22 inert source-adapted samples and an authoring guide. |
| `regret-model` | Uses past approvals and corrections to estimate possible objections; automatic thresholds are off by default. |
| `server` | Upstream assistant process for chat, scheduling and incoming messages. |
| `skill-lab` | Compares skill versions offline and records the owner's promotion decision. |
| `super-cli` | Starts the local fixture console/API, check, replay, and owner-policy demo without real accounts or providers. |
| `tool-catalog` | Holds searchable, validated tool metadata, including eight descriptive synthetic-finance manifests; it does not execute tools or contact providers. |
| `tool-runtime` | Defines controlled browser and command interfaces, read-only docs/browser/UI quality tools, and fake adapters. |
| `voice-telephony` | Defines call, consent and safety rules; turn-taking, barge-in and STT/TTS provider swaps are tested with fakes only. |
| `web-console` | Shows task activity, approvals, permissions, bounded outcome-ledger evidence, replayed traces and an optional synthetic-finance summary; the Arabic RTL-capable flow editor captures finance dry-run outputs and blocks loopback/owner-setting actions. It is not a live service or provider console. |
| `whatsapp` | Upstream WhatsApp connector for a linked device. |

## What is still missing

- Repository-wide typecheck remains unverified: two serial `pnpm run typecheck` attempts were killed with exit 137 during the workspace build. The packaged fixture shell did pass a Chromium axe/keyboard/layout check, but cross-browser testing and review with screen readers or other assistive technologies remain outstanding.
- Host-managed consent, retention, deletion and stop enforcement. The evaluation controls are in memory and made-up data is not proof that the redaction rules will catch every identifier.
- Supported-filesystem crash/power-loss evidence, an owner backup procedure and durable replay of publisher trust history. Full replay now verifies every stored snapshot and committed segment, and a temporary-copy restore drill passed; target-filesystem recovery and clean-machine/offline setup remain unproven.
- Service-by-service evidence that a real destination honors repeat keys. A retrying client alone cannot guarantee an action happened only once.
- A standalone offline release, cold clean-machine/dependency-cache rehearsal, production authentication and a provider readiness review. The Round 13 local export is a handoff bundle, not a production release; keep the demo on the same machine and do not expose it to the internet.
