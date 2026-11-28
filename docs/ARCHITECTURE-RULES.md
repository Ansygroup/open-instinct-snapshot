<!-- Copyright (c) the project owner -->
# Architecture & Package Boundary Rules

Open Instinct enforces strict acyclic layering across all workspace packages using `tools/check-architecture.mjs` (see [ADR 0002](./adr/0002-package-layering-ports-and-adapters.md)).

## Layer Hierarchy

```text
Layer 3: Shells & Composition Roots     [cli, server, gateway]
              │
              ▼
Layer 2: Capability & Channel Adapters  [inkbox, whatsapp, atomicmail, network, payments,
                                         computer, apps, ample, context, keenable]
              │
              ▼
Layer 1: Core Runtime Kernel            [core]
              │
              ▼
Layer 0: Pure Engines & Domain Ports    [language-ux, arabic-ux, memory-evolve,
                                         agent-orchestra, tool-runtime, audit-redaction,
                                         finance-fixtures]
```

`@open-instinct/audit-redaction` and `@open-instinct/finance-fixtures` remain zero-workspace-dependency leaves. `finance-fixtures` includes immutable synthetic records and original offline calculation helpers; its only optional network helper is an explicit IPv4-loopback server/client for those built-in fixtures. It has no provider, account, exchange, or broker adapter. Higher-level `tool-catalog`, `flows`, and `api-mcp` packages consume this leaf through declared workspace exports. `@open-instinct/tool-runtime` consumes the redactor's bounded projection at the audit-write boundary; the redactor does not depend on tool execution or storage.

## Declarative Boundary Rules

All rules live as pure data (`ARCHITECTURE_RULES`) in `tools/check-architecture.mjs`:

| Rule ID | Source Package(s) | Forbidden Target Package(s) | Rationale |
| :--- | :--- | :--- | :--- |
| `no-foundation-to-core` | Layer 0 foundation packages, including `audit-redaction` and `finance-fixtures` | `core` | Layer 0 domain/engine packages must stay pure, fast, and reusable without pulling in the stateful core kernel. |
| `no-foundation-to-adapters-or-shells` | Layer 0 foundation packages, including `audit-redaction` and `finance-fixtures` | `inkbox`, `whatsapp`, `atomicmail`, `network`, `payments`, `computer`, `apps`, `ample`, `context`, `keenable`, `server`, `gateway`, `cli` | Layer 0 ports must never depend on concrete channel SDKs, payment rails, or delivery shells. |
| `no-tool-runtime-to-channels-or-payments` | `tool-runtime` | `inkbox`, `whatsapp`, `atomicmail`, `payments`, `network` | Tool execution sandboxes (`BrowserPort`, `ExecPort`) must never directly access outbound channels or payment rails. |
| `no-language-ux-internal-deps` | `language-ux` | *(any `@open-instinct/*` package)* | `@open-instinct/language-ux` is a zero-workspace-dependency leaf library. |
| `no-memory-evolve-internal-deps` | `memory-evolve` | *(any `@open-instinct/*` package)* | `@open-instinct/memory-evolve` is a zero-workspace-dependency leaf library. |
| `no-audit-redaction-internal-deps` | `audit-redaction` | *(any other `@open-instinct/*` package)* | The audit projection stays a small, dependency-free utility; only consumers depend on it. |
| `no-core-to-adapters-or-shells` | `core` | `inkbox`, `whatsapp`, `atomicmail`, `network`, `payments`, `computer`, `apps`, `ample`, `context`, `keenable`, `server`, `gateway`, `cli` | `core` defines extension points; concrete integrations plug into `core` from `server` / `cli`. |
| `no-adapters-to-shells` | All Layer 2 adapters | `server`, `gateway`, `cli` | Adapters must never import top-level composition shells. |
| `no-channels-to-payments` | `inkbox`, `whatsapp`, `atomicmail` | `payments` | Messaging transports must never import payment execution code directly. |
| `no-cross-package-relative-imports` | All `packages/*` | Relative `../../<other-pkg>/src/...` paths | Cross-package imports must always go through declared `@open-instinct/<pkg>` public entrypoints, never bypassing `exports`. |

## Running the Check

```bash
node tools/check-architecture.mjs
```

The checker scans both `packages/*/package.json` (`dependencies`, `devDependencies`, `peerDependencies`) and all `.ts` / `.mjs` / `.js` source files under `packages/*/src`, exiting with code `1` if any forbidden import edge is detected.
