# Round 13 local checks

Round 13 adds a local owner-console integration for approvals, a bounded outcome-ledger view, replayable traces and a fixture-backed flows editor. Everything exercised here uses local fixtures/fakes; these checks do not establish production hosting, persistence, or live provider integration.

## Build and focused tests

On Node 22.19.0, the build for `api-mcp`, `flows`, `web-console` and `super-cli` passed. Focused tests passed: 41/41 (`api-mcp` 7/7, `flows` 5/5, `web-console` 22/22, `super-cli` 7/7).

## Root workspace tests

`pnpm test` was run twice on Node 22.19.0 with the bounded serial runner (`concurrency=1`, one Vitest worker per package, 768 MB V8 old-space limit per package, 180-second per-package timeout). Both runs produced the same aggregate:

| Run | Tests | Failures | Pending | Suites | Package commands |
| --- | ---: | ---: | ---: | ---: | ---: |
| 1 | 1,666/1,667 passed | 0 | 1 | 475/475 passed | 0/34 failed |
| 2 | 1,666/1,667 passed | 0 | 1 | 475/475 passed | 0/34 failed |

The single pending test in each run is in `@open-instinct/inkbox`; the runner reports it as pending, not failed. Full details are available in the runner's per-package output.

The repository-wide `pnpm run typecheck` was attempted twice and was killed by the environment (exit 137) during its serial workspace build, once at `@open-instinct/apps` and once at `@open-instinct/core`. This is an incomplete validation, not a passing typecheck. The targeted four-package build and focused tests above passed. Architecture check passed for 34 packages / 206 source files / 194 workspace edges. The benchmark check passed all 43 metrics.

## Documentation links

`node tools/build-docs-site.mjs --check` passed 25 offline pages and 166 local links; its broken-link fixture was rejected. Generated pages are under `docs/site/`.

## Browser, keyboard and accessibility

`tools/check-console-browser.mjs` ran against the local fixture launcher in Chromium, with axe-core. It found zero violations for the configured axe tags `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`, `wcag22aa` and `best-practice` in all four combinations: desktop LTR, desktop RTL, mobile LTR and mobile RTL. All 21 keyboard targets were visited. The run also exercised skip navigation, flow validation and fake dry-run feedback, stable disclosure state and focus restoration after a console snapshot update, and generated eight screenshots. Browser page errors: none.

Screenshots:

- `docs/screenshots/round-13-approvals-ledger-traces-desktop-ltr.png`
- `docs/screenshots/round-13-approvals-ledger-traces-desktop-rtl.png`
- `docs/screenshots/round-13-approvals-ledger-traces-mobile-ltr.png`
- `docs/screenshots/round-13-approvals-ledger-traces-mobile-rtl.png`
- `docs/screenshots/round-13-flows-editor-desktop-ltr.png`
- `docs/screenshots/round-13-flows-editor-desktop-rtl.png`
- `docs/screenshots/round-13-flows-editor-mobile-ltr.png`
- `docs/screenshots/round-13-flows-editor-mobile-rtl.png`

This is fixture-based Chromium evidence. It does not constitute a screen-reader study, cross-browser review, or test of live APIs/accounts.
