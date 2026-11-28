<!-- Copyright (c) the project owner -->
# Round 12: Node 22 owner gate and workspace suite

**Date:** 2026-11-27. **Branch:** `super/round-11`. **Runtime:** Node `v22.19.0`, pnpm `10.6.1`. All commands ran locally; the Node distribution was installed under `/tmp/node22` without root access. No service credentials, real keys, remote repository, deployment, or payment changes were used.

## Install and verify Node

Host architecture was `x86_64`. Downloaded the official Node.js `v22.19.0` Linux x64 archive and its official checksum file:

```sh
mkdir -p /tmp/node22
curl -fL --retry 2 -o /tmp/node22/node-v22.19.0-linux-x64.tar.xz \
  https://nodejs.org/dist/v22.19.0/node-v22.19.0-linux-x64.tar.xz
curl -fL -o /tmp/node22/SHASUMS256.txt \
  https://nodejs.org/dist/v22.19.0/SHASUMS256.txt
cd /tmp/node22
grep ' node-v22.19.0-linux-x64.tar.xz$' SHASUMS256.txt | sha256sum -c -
tar -xf node-v22.19.0-linux-x64.tar.xz -C /tmp/node22
```

The SHA-256 check reported `node-v22.19.0-linux-x64.tar.xz: OK`. Put the extracted `bin` directory first on `PATH` for each project command:

```sh
PATH=/tmp/node22/node-v22.19.0-linux-x64/bin:$PATH node -v
PATH=/tmp/node22/node-v22.19.0-linux-x64/bin:$PATH pnpm --version
```

These returned `v22.19.0` and `10.6.1`, respectively. The strict gate itself also printed `Node v22.19.0 satisfies the repository requirement (>=22.19.0).`

## Results

### Pre-additions baseline

The initial Node 22 owner gate and full suite ran before the Round 12 flow, SEO-fixture, and approval-binding changes. The owner gate passed **349/349 tests across 14 packages**. Its architecture check recorded 33 packages / 202 source files / 189 workspace edges / 9 rules; benchmarks passed 43/43. The full suite passed **1,648/1,649 tests, 0 failed, 1 pending; 468/468 suites; 0/33 package commands failed**. The one pending case was in `@open-instinct/inkbox` (172/173).

### Final post-commit Node 22 validation

Verified the active runtime with `node -v`: **v22.19.0**; pnpm was **10.6.1**. Then ran the owner gate on the committed Round 12 code:

```sh
PATH=/tmp/node22/node-v22.19.0-linux-x64/bin:$PATH node tools/check-round-6.mjs
```

The gate passed **349/349 tests across 14 packages**. Final architecture: **34 packages / 205 source files / 189 workspace edges / 9 rules**. Benchmarks passed **43/43**; `toolRuntime.auditRedaction.12_fields` measured **0.0919 ms mean / 0.1446 ms p95** against **0.75 / 2.0 ms** budgets. Offline docs check: **23 pages / 149 local links**, broken-link fixture rejected.

Package-scoped checks also passed: `@open-instinct/flows` build and **5/5 fake-port tests**; `@open-instinct/tool-runtime` build and **37/37 tests across 6 files**.

Then ran the full workspace suite once after the Round 12 code commits:

```sh
PATH=/tmp/node22/node-v22.19.0-linux-x64/bin:$PATH pnpm test
```

The workspace-build prerequisite reported all outputs present and current. Final aggregate: **1,171/1,172 tests passed, 1 failed, 0 pending; 316/317 suites passed; 8/34 package commands failed**; the runner exited 1. The `@open-instinct/super-cli` `launcher.test.ts` failure was `STACK_TRACE_ERROR`; several package commands exited 137 or reported closed worker channels. Both changed packages reported their focused passing counts in the full run: flows 5/5, ToolRuntime 37/37. This post-commit full suite was not rerun.

These are local fixture/test results, not evidence of live-provider behavior, production deployment safety, or external payment behavior. No push or deployment was performed. See `AUDIT.md` and `VENDORING.md` for commit IDs, source snapshot hashes, license notes, and remaining risks.
