# Known limitations and unverified behavior

Updated for Round 32, 2026-11-27 (Africa/Cairo). Local fixture and fake-provider results are described as such; none below should be read as production validation.

## Windows-only directory-fsync test

`packages/inkbox/test/inbox.test.ts` contains “persists admission when directory fsync is unavailable on Windows,” guarded by `it.skipIf(process.platform !== "win32")`. It covers a Windows-specific case where opening or syncing a directory handle is unsupported after the inbox file was written. The current execution sandbox is Linux and has no Windows runner; Windows file-handle and directory-`fsync` behavior remains unverified. The test is pending/skipped here, not passed.

## Console rendering and accessibility

The Round 31 status view adds static checks for English document language, a named main landmark, section labels, heading order, visible pass/review/fail text, and six WCAG 2.x contrast calculations from the same color tokens rendered in inline CSS (all measured ratios are at least 5.58:1; minimum tested is 4.5:1). These tests inspect source tokens and static HTML only. No browser engine, screenshot comparison, mobile device, keyboard-only review, screen reader, or physical-display inspection was available; this is not a full accessibility conformance claim.

## Quickstart health check scope

`node tools/health-check-quickstart.mjs` (also exposed as `pnpm run health:quickstart`) exercises the local CLI `init` → `dev` → `/health` → `chat` path using a temporary data directory and an OpenAI-compatible fake bound to `127.0.0.1`. A root Node test runs the same walkthrough command and checks each step. It deliberately skips cloning, package downloads, real model providers/API keys, Inkbox identity provisioning, an iMessage line/tunnel, and Maritime deployment. A passing run proves this bounded local fake path only; it does not verify live-provider compatibility, remote network behavior, provisioning, tunnels, deployment, payments, or a fresh machine's package-manager setup.

## Memory retrieval evaluation

The Round 30 fixture has 30 invented facts and 16 hand-labeled queries. Round 31 adds a separate 24-fact / 12-query synthetic hold-out; its Round 27 formula replay scored 5/12 top-one (MRR 0.7083) and current `MemoryStore.query` scored 12/12 (MRR 1.0000). Round 32 adds a second held-out 24-fact set with 12 positive paraphrases and 8 explicit negatives, frozen before evaluation. Its Round 27 replay scored 3/12 top-one (MRR 0.4197) and returned a fact for 8/8 negative queries; current `MemoryStore.query` scored 9/12 top-one (MRR 0.7875) and returned a fact for 7/8 negatives. No retrieval scoring was changed or tuned against the Round 32 set. These small, manually labeled synthetic comparisons are not production estimates or representative owner data. Negative false-positive means any result was returned; human relevance was not adjudicated independently. See [`docs/MEMORY-RETRIEVAL-EVAL.md`](docs/MEMORY-RETRIEVAL-EVAL.md) and the result JSONs for exact numbers and limitations.

## Node pin and offline availability

The root `engines.node` minimum is `>=22.19.0`, while `.nvmrc` pins `22.20.0`. The local Node package cache exposed only `v22.19.0`; `/home/user/.nvm/versions/node` was absent. A strictly offline availability check, `npm exec --offline --yes --package=node@22.20.0 -- node --version`, returned `ENOTCACHED` because no cached `node@22.20.0` tarball was available. No online installation was attempted. The default `/usr/bin/node` is `v20.20.2` and was not used for the build or suite.

Round 31's `corepack pnpm run verify-all` completed its serialized workspace build and suite on Node `v22.19.0` / pnpm `10.6.1`: 1,872 passed, 0 failed, 1 pending; 536/536 suites; 0/38 package commands failed. Round 32's `corepack pnpm test` reported **1,879/1,880 passed, 0 failed, 1 pending; 540/540 suites; 0/38 package commands failed**, plus **10/10** root tooling tests. Round 32's serial package builds for `memory-evolve`, `core`, and `server` passed; the workspace build prerequisite was current before the suite. The pending test is Windows-only. Both rounds used Node `v22.19.0`; the exact `.nvmrc` pin `v22.20.0` was unavailable offline and was not used. The current Round 32 validation is Linux-only; no Windows behavior is claimed.

## Other unverified claims

- The repository-wide `pnpm run typecheck` (`tsc --noEmit` across every package) was not rerun in Round 32; two older attempts were killed with exit 137 during workspace builds. The changed packages' serial TypeScript builds passed, and the full test runner confirmed current workspace build outputs.
- The changed-file secret scan is the repository's configured-pattern heuristic scanner, not Gitleaks. A clean result means only that its configured patterns did not match; it is not proof that credentials or secrets are absent.
- RTL regression tests compare generated brief text and HTML strings against fixtures. They verify emitted `lang`/`dir` values and HTML escaping, but do not establish visual layout, browser-engine interoperability, screen-reader behavior, or complete bidirectional-text accessibility.
- Unit tests, the expanded retrieval evaluator, and the CLI health check use fixtures and fakes. No live provider, device, remote integration, payment, deployment, or production credential is exercised; compatibility with live services is not claimed.
- The serialized build and this round's runtime checks are validated in this Linux sandbox. Windows build/run behavior has not been performed.

For the measured Round 31 suite, Node availability check, secret scan, checksums, and exact commit/bundle identifiers, see [`/home/user/export/ROUND-31-PUSH-REPORT.md`](../export/ROUND-31-PUSH-REPORT.md) after the handoff is finalized.
