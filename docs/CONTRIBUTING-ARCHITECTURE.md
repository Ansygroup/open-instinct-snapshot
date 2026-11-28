# Contributing and architecture overview

This page is a short orientation for contributors. The runtime and trust model live in [`ARCHITECTURE.md`](ARCHITECTURE.md); this page explains how to navigate and safely change the workspace.

## Read in this order

1. [`CONTRIBUTING.md`](../CONTRIBUTING.md) for setup and review conventions.
2. [`ARCHITECTURE.md`](ARCHITECTURE.md) for runtime flows, state, tools, trust, and deployment shapes.
3. [`ARCHITECTURE-RULES.md`](ARCHITECTURE-RULES.md) for package-boundary rules enforced by the architecture check.
4. The generated [workspace module map](architecture/MODULE-MAP.md) for the current packages and their direct internal dependencies.

## Workspace modules

Application packages live under `packages/*`. The generated map reads their `package.json` manifests and lists direct internal runtime/optional/peer edges separately from development/test edges. It is intentionally an inventory, not a hand-maintained diagram and not proof that every declared edge is loaded at runtime.

When adding or moving a package, or changing its internal dependencies:

```bash
node tools/generate-module-map.mjs
node --test tools/generate-module-map.test.mjs
node tools/generate-module-map.mjs --check
```

The test compares the checked-in map byte-for-byte with a fresh render from the manifests. A stale map fails the root test command. Review generated diffs like code; do not hand-edit the generated file.

## Change flow

- `packages/cli` is the command-line entry surface; `packages/server` composes the HTTP/runtime services; `packages/core` owns shared agent, policy, memory, and audit behavior. Consult the package READMEs and `ARCHITECTURE.md` before changing a contract.
- Channel, app, network, computer, payment, and UI adapters should depend inward through their declared package APIs. The generated map and `tools/check-architecture.mjs` make dependency edges and allowed boundaries visible.
- Keep a package's public API narrow. Do not import another package's implementation files to bypass its exports or a boundary rule.
- Treat untrusted input as data. Side effects must follow the policy and audit path; tests should prove denied cases as well as permitted ones.
- Prefer fixture-only and fake-provider tests. Do not put real credentials, personal records, or live-service calls in tests.
- Add a focused regression test with a behavior change, then run serialized builds and the affected package tests before broad validation.

## Local verification

The repository pins Node with `.nvmrc` and pnpm with `packageManager` in the root manifest. On a prepared checkout, run:

```bash
nvm use
corepack enable
corepack pnpm install --frozen-lockfile
corepack pnpm run build:serial
corepack pnpm test
corepack pnpm run verify-all
```

`verify-all` serially runs the full workspace build, root/workspace tests, skills quality gate, changed-file heuristic secret scan (based on `super/round-30` for this round), and the loopback fake-model quickstart check. It prints a summary table and exits nonzero if a check fails. The quickstart intentionally skips remote clone, `nvm`, and package-download setup; it never provisions a real service.

Keep pull requests focused, describe the user-visible change clearly, and report exact test/skip counts. A clean heuristic secret scan is not proof that secrets are absent; synthetic metrics are not production estimates.
