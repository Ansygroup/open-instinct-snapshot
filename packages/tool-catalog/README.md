# `@open-instinct/tool-catalog`

A deterministic, data-only registry for versioned tool manifests. It validates IDs, semantic versions, risk/approval metadata and JSON input schemas; computes stable SHA-256 manifest digests; and supports stable search/filter/pagination and immutable snapshots. Batch registration validates atomically.

The catalog is descriptive, not an execution system: it does not import tool code, contact providers, grant owner-policy permission, or bypass the separate `ToolRuntime`. A manifest can describe a tool, but runtime authorization and owner-controlled policy remain authoritative. No external code or runtime dependencies are used.

## Workflow integration nodes

The package exports eight original fixture-only workflow-node definitions (HTTP fixture request, webhook/schedule triggers, if, switch, set/transform, fake email draft, and in-memory spreadsheet). Each definition carries input/output JSON schemas, risk/approval metadata, and credential environment-variable **names only**. `registerFixtureIntegrationNodeManifests()` registers descriptive tagged manifests; handlers live in `@open-instinct/flows`. Every node is fixture-only. HTTP requests can only use an explicitly supplied route-fixture port; email actions create `.test`/`.example` drafts. These definitions do not provide live adapters.

## Synthetic finance manifests

`FINANCE_TOOL_DEFINITIONS` adds eight finance manifest definitions: indicators, backtesting, risk evaluation and owner gates, walk-forward splitting, built-in fixture reads, exact-IPv4-loopback fixture reads, and paper-only orders. Each is tagged with its synthetic/loopback/paper execution mode. `registerFinanceToolManifests()` registers metadata only; the matching executor is in `@open-instinct/finance-fixtures`, and a host must separately enforce runtime authorization. The manifests contain no broker, exchange, market-data provider, endpoint key, or credential value.
