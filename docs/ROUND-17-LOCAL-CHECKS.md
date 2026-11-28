# Round 17 local checks

Run on Node **v22.19.0** with pnpm **10.6.1**. Commands were serialized, at most five packages at a time, with each build/test command subject to a 100-second wall-clock cap. Workspace outputs were built where needed; one CLI/server chunk had to build the `@open-instinct/server` dependency closure first.

## Focused package matrix

The entries below are five-package chunks. `build + test` means both commands completed successfully, except for the specifically recorded time limit. Test counts are the package totals reported by Vitest.

| Chunk | Packages | Tests | Result |
| --- | --- | ---: | --- |
| 1 | agent-orchestra, ample, api-mcp, apps, arabic-ux | 244/244 | Build and test passed. |
| 2 | atomicmail, audit-redaction, cli, computer, context | 203/203 | Build and test passed. The first build attempt failed because CLI could not resolve server/inkbox dist outputs; after building `@open-instinct/server...`, which completed within the per-command limit, this chunk passed. |
| 3 | core, eval-harness, finance-fixtures, flows, gateway | 446/446 | Build and test passed. |
| 4 | http-adapters, inkbox, keenable, language-ux, memory-evolve | 410 passed, 1 skipped | Build and test passed; one existing inkbox test is skipped. |
| 5 | network, outcome-ledger, owner-policy, payments, perf | 185/185 | Build and test passed. |
| 6 | plugin-skills, regret-model, server, skill-lab, super-cli | 169/169 | The combined five-package build hit the 100-second cap. Then each package build passed via scoped retries: server's dependency closure; focused plugin-skills and Super CLI builds; separate regret-model and skill-lab builds. The combined command itself did not complete, but all five package builds and focused tests passed. |
| 7 | tool-catalog, tool-runtime, voice-telephony, web-console, whatsapp | 92/92 | Build and test passed. Web-console's 29 tests are included. |

Totals across the seven chunks: **1,749 passed, 1 skipped**. The chunk-6 combined-build timeout means these are scoped commands/retries, not a single full-workspace build/test gate. The seven chunks cover all 35 package directories, each of which has a test script; pnpm's 36th workspace project is the root. In addition, standalone `@open-instinct/api-mcp` and `@open-instinct/plugin-skills` builds passed, and the `@open-instinct/regret-model` build passed separately. `@open-instinct/super-cli` build/test passed as a focused Round 17 change check.

## Other validation

- `pnpm install --offline --frozen-lockfile --ignore-scripts`: passed; all 36 workspace projects were up to date.
- `@open-instinct/api-mcp` build: passed.
- `@open-instinct/plugin-skills` build/tests: passed, **33/33** (including eight Round 17 fixture source/hash/fake-only cases). An independent SHA-256 audit matched all **8/8 retained source files** and **4/4 retained license files** against the index/source records.
- `@open-instinct/web-console` build/tests: passed, **29/29**.
- `@open-instinct/super-cli` build/tests: passed, **7/7**.
- `node tools/check-architecture.mjs`: passed, **35 packages, 223 source files, 208 workspace edges, 9 boundary rules**.
- `node tools/check-bench.mjs`: passed **50/50** benchmark budgets. These are local synthetic measurements and not production SLOs.
- `node tools/build-docs-site.mjs` regenerated the offline site; `node tools/build-docs-site.mjs --check` passed **29 pages / 197 local links** and rejected its broken-link fixture.
- `git diff --check`: passed.
- Chromium / axe / Playwright: **not run**. No compatible browser automation module, Chromium executable or axe file was found locally. The updated `tools/check-console-browser.mjs` is ready to run when supplied via `OI_PLAYWRIGHT_MODULE` and `OI_AXE_PATH`; no tooling was installed implicitly.

## Scope and limits

All finance calculations use built-in synthetic OHLCV and paper-only values. The skills catalog is read-only, bounded to 100 validated records and `data-only-fixture`; it does not dispatch skills. No live account, broker, exchange, market feed, external API, provider, browser/CDP session or physical UI was used, and the focused build/test/document checks made no external network requests. The upstream source snapshots are pinned and retained locally with attribution and hashes. No full root workspace test or typecheck is claimed. The Round 17 changes are local and uncommitted; no push or deployment occurred.
