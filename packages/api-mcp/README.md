# Local tool catalog

`createCatalog` returns a read-only handler. `MockCatalogTransport` exercises it in memory. `listenConfiguredCatalog` starts only when explicitly invoked and reads `OI_API_BEARER_TOKEN` from its environment. The test placeholder is `LOCAL_TEST_TOKEN_PLACEHOLDER`; it provides no production security.

- `GET /tools`: REST tool descriptors.
- `POST /mcp`: JSON-RPC `initialize`, `ping`, and `tools/list`; no tool invocation or streaming sessions.
- `GET /console/state`: optional authenticated read-only snapshot for the console. Supply a redacted snapshot callback. For offline finance, `toConsoleFinanceSummary(fixtureId, result)` projects a synthetic built-in OHLCV backtest into the optional `ConsoleSnapshot.finance` field; it is not a live account or broker view. The optional `ConsoleSnapshot.skills` field accepts only typed data-only fixture summaries (`mode: "data-only-fixture"`); it does not expose skill execution.

Default bind is IPv4 `127.0.0.1`; the adapter checks the exact bound authority and accepts only same-origin requests when `Origin` is present. Non-loopback requires an explicit audited `OwnerPolicyStore.setApiNetworkExposure(true)` plus `OI_API_BIND_ADDRESS`, `OI_API_PUBLIC_AUTHORITY` (the exact HTTPS host and, for nondefault ports, port), `OI_API_TLS_CERT_PATH`, `OI_API_TLS_KEY_PATH`, and a non-placeholder bearer. Revoking owner exposure denies subsequent requests; close the listener to stop advertising the port. No non-loopback listeners or real credentials are used in tests. The listing subset is not a fully interoperable MCP server.
