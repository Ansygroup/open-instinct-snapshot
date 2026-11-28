<!-- Copyright (c) the project owner -->
# @open-instinct/flows

A small declarative graph runner for event/keyword triggers, messages, conditions, injected actions, short delays, and weighted branches. It validates the whole graph before invoking ports and has a hard per-run step budget to stop cycles.

All flow I/O is injected through `FlowChannelPort`, `FlowActionPort`, and `FlowClockPort`; the graph runner has no network, database, platform SDK, or persistence dependency. Regression tests use in-memory fake ports. The package does not resume after process restarts, queue work, or execute arbitrary code. Consumers own durable state, authorization, idempotency, and any real-channel integration.

The fixture-only integration-node extension is cataloged by `@open-instinct/tool-catalog` and runs through `executeFixtureIntegrationNode()`. It includes synthetic HTTP route lookup, injected webhook events and schedule ticks, scalar condition/switch routing, literal/path-based transforms, `.test`/`.example` email drafts, and in-memory spreadsheet rows. `createInMemoryFixtureIntegrationPorts()` supplies fake ports and a redacted snapshot; it never reads `process.env`, sends mail, binds a listener, starts a timer, opens a file, or makes a network request. Credentials are explicitly supplied to a fake reader and only their declared environment-variable names appear in catalog metadata. These handlers are not live integrations.

## Synthetic finance dry-run actions

`FINANCE_FLOW_ACTION_PRESETS` and `FinanceFlowActionSession` expose offline indicator calculation, synthetic backtesting, custom risk evaluation, chronological walk-forward splitting, local fixture reads, and paper-ledger orders. A per-run session keeps one in-memory paper ledger across finance actions. Loopback market-data requests and owner risk-gate changes remain visible as disabled presets and are refused if called from the editor dry-run. This is a presentation/demo boundary, not the `ToolRuntime` authorization boundary; a host remains responsible for runtime policy before enabling any action outside the built-in fake path. Finance outputs retain synthetic provenance and arbitrary units.

Parts of the graph/node/port model, bounded walk, and whole-keyword matching are adapted from FewChat's `src/graph.ts`, `src/flows.ts`, and `src/comments.ts` (MIT, commit `0ffb19436be797441b37e22da25e84b9bf3d769fd9`). The product-specific graph schema and channel behavior were not carried forward. See `NOTICE`, `NOTICE.third-party.txt`, and the retained source/license snapshots under `third_party/fewchat/`. Finance calculation code and fixture data are original Open Instinct work; reviewed finance sources are ideas-only as recorded in `docs/VENDORING.md`.
