<!-- Copyright (c) the project owner -->
# @open-instinct/tool-runtime

Hexagonal tool-execution skeleton (`Ports & Adapters`) for Open Instinct:

- **`ToolSpec` & `ToolRuntime`**: Declares `riskLevel` (`low | medium | high | critical`), `requiredTier` (`owner .. stranger`), `budgetCostUsd`, and `approvalRequirement` (`none | high_risk | always`). Enforces policy tier gates, approval gates, cumulative budget ceilings, and audit entries on every call (allowed, denied, pending, or failed). Audit arguments and thrown error text are projected through `@open-instinct/audit-redaction`; successful tool outputs and execution arguments are unchanged.
- **Approval binding**: Approval requests use a bounded SHA-256 fingerprint of plain JSON arguments. The in-memory gate issues opaque tokens and binds each to the principal, tool, risk level, and exact argument values; tokens expire after 15 minutes by default and are consumed after one authorized execution. Custom `ApprovalGatePort` implementations must preserve the same binding, expiry, and one-use contract. The in-memory store is not durable, and the digest is not a secret-storage mechanism.
- **`BrowserPort` + `MockBrowserAdapter`**: Accessibility-snapshot ref model (`@e1`, `@e2`), ref-based `click` / `type` / `read`, deterministic action caching by semantic key for replay, and automatic self-healing re-snapshot when DOM mutations invalidate stale element refs.
- **`docs.lookup`**: `InMemoryDocsIndex` and an injectable local `DocsLookupPort`; bounded Unicode-aware search, stable excerpts, and no network/filesystem implementation.
- **`browser.inspect` and `ui.assert`**: Read-only `ToolSpec` factories that operate on an injected `BrowserPort` accessibility snapshot, cap output/check counts, and report deterministic assertion results. They do not navigate, click, or type.
- **Synthetic SEO fixtures**: `InMemorySeoFixtures`, `fixture.seo.keyword_research`, and `fixture.seo.site_audit` expose bounded, immutable keyword and issue fixtures as owner-gated, read-only ToolSpecs. All results carry `synthetic-fixture` provenance; accepted page URLs must use HTTPS `.test` hosts. They never fetch, crawl, or return live search metrics. Parts of the result projection are adapted from OpenSEO under MIT; see `NOTICE.third-party.txt`, `LICENSES/OpenSEO-MIT.txt`, and the exact snapshots under `third_party/open-seo/`.
- **`ExecPort` + `MockExecAdapter`**: Sandboxed command execution contract enforcing `cwd` path jail, binary allowlists, wall-clock timeouts, stdout/stderr byte caps, and `allowNetwork: false` by default.

No provider credentials or real browser processes are required. Tests use in-memory fixtures and fake adapters only. The package ships no production browser, search service, crawler, or network connector.
