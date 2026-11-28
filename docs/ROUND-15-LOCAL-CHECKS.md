<!-- Copyright (c) the project owner -->
# Round 15 local checks

**Date:** 2026-11-27. **Workspace:** `/home/user/open-instinct`, branch `super/round-14`. Changes are local; no push or deployment was performed.

## Part F — `@open-instinct/finance-fixtures`

Supported-runtime commands were run with Node `v22.19.0` and pnpm `10.6.1`:

```sh
pnpm --filter @open-instinct/finance-fixtures test
pnpm --filter @open-instinct/finance-fixtures typecheck
pnpm --filter @open-instinct/finance-fixtures build
node tools/check-architecture.mjs
node tools/build-docs-site.mjs
node tools/build-docs-site.mjs --check
```

Results: package tests **11/11 passed**; package typecheck and build passed; a built-ESM import smoke test returned all eight fixtures; architecture passed for **35 packages, 212 source files, 197 workspace edges, and 9 boundary rules**. The docs site was regenerated and its offline link checker passed for **28 pages and 188 local links**; the broken-link test fixture was rejected.

The package contains eight immutable, local synthetic records only. Tests check stable IDs and filtering, deep immutability, finite/well-formed OHLCV bars, relative step ordering, gap/stale/sparse cases, quote spread constraints, later fill eligibility and fill quantities, and cash-delta arithmetic. The package has no runtime dependencies or network/provider/market-data code. All values are fictional, arbitrary units and not financial advice or strategy evidence.

## Part S and Context.dev limiter evidence

These earlier Round 15 checks are carried forward from their implementation commits and source records:

- `@open-instinct/plugin-skills`: **18/18 tests passed** and package build passed under Node `v22.19.0`; ten inert source-adapted fixtures are covered by `packages/plugin-skills/test/round15-source-skills.test.ts`.
- `@open-instinct/context`: **9/9 tests passed** and no-emit typecheck passed; source-snapshot/license verification and offline documentation checks passed. A successful Context package build is **not confirmed**: prior build attempts were killed with exit 137 or reached the V8 heap limit. No claim of a build pass is made here.

## Scope and remaining validation

No upstream finance project code, data, examples or tests were copied or run. No account, real transaction, market feed, broker, live model, provider or external service was contacted. The full workspace test suite and full workspace typecheck were not rerun for Part F. The finance package was tested on the supported Node version; earlier validation on Node `v20.20.2` emitted the expected unsupported-engine warning and is not the acceptance result.
