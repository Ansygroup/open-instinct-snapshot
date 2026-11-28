<!-- Copyright (c) the project owner -->
# ADR 0002: Package Layering, Ports & Adapters, and Enforced Dependency Boundaries

- **Status:** Accepted (Round 3)
- **Date:** 2026-11-27
- **Enforcement:** `tools/check-architecture.mjs` + `docs/ARCHITECTURE-RULES.md`

## Context

As Open Instinct grows from a messaging-centric single-agent loop into a global, multi-agent platform with rich tool execution (`BrowserPort`, `ExecPort`), self-improving memory (`memory-evolve`), 7-pack internationalization (`language-ux`), and event-sourced orchestration (`agent-orchestra`), accidental cross-package imports quickly erode testability, bundle weight, and security isolation:

- If pure domain libraries (`language-ux`, `memory-evolve`) import `core` or channel SDKs, unit tests become slow and coupled to file/network state.
- If `tool-runtime` imports `whatsapp`, `inkbox`, or `payments`, sandboxed tool runners gain direct coupling to outbound messaging or payment rails.
- If `core` imports concrete channel or server shells (`server`, `cli`, `gateway`), circular dependencies emerge.

## Decision

We adopt a strict **4-Layer Hexagonal (Ports & Adapters) Architecture** enforced mechanically by a zero-dependency Node script (`tools/check-architecture.mjs`) over both `package.json` manifests and TypeScript/JavaScript `import`/`export` specifiers:

1. **Layer 0 — Pure Domain & Engine Primitives (`foundation`):**
   - Packages: `@open-instinct/language-ux`, `@open-instinct/arabic-ux` (re-export facade over `language-ux`), `@open-instinct/memory-evolve`, `@open-instinct/agent-orchestra`, `@open-instinct/tool-runtime`.
   - **Rule:** Must NEVER import `@open-instinct/core`, channel adapters (`inkbox`, `whatsapp`, `atomicmail`), `payments`, or app shells (`server`, `cli`, `gateway`). All external capabilities (`ModelPort`, `Clock`, `BrowserPort`, `ExecPort`, `PolicyGatePort`, `ApprovalGatePort`) are defined as **Ports** (interfaces) inside Layer 0 and implemented by adapters in outer layers or deterministic fakes in tests.

2. **Layer 1 — Core Runtime Kernel (`kernel`):**
   - Package: `@open-instinct/core`.
   - **Rule:** May import Layer 0 (`language-ux`, `memory-evolve`, `agent-orchestra`, `tool-runtime`). Must NEVER import Layer 2 adapters (`inkbox`, `whatsapp`, `payments`, `apps`, `computer`, `network`, `ample`, `context`, `keenable`, `atomicmail`) or Layer 3 shells (`server`, `cli`, `gateway`).

3. **Layer 2 — Capability & Channel Adapters (`adapters`):**
   - Packages: `@open-instinct/inkbox`, `@open-instinct/whatsapp`, `@open-instinct/atomicmail`, `@open-instinct/network`, `@open-instinct/payments`, `@open-instinct/computer`, `@open-instinct/apps`, `@open-instinct/ample`, `@open-instinct/context`, `@open-instinct/keenable`.
   - **Rule:** May import `core` and Layer 0 ports (`tool-runtime`, `language-ux`). Must NEVER import Layer 3 composition shells (`server`, `cli`, `gateway`), and channel adapters must not import `payments`.

4. **Layer 3 — Composition Roots & Delivery Shells (`shells`):**
   - Packages: `@open-instinct/server`, `@open-instinct/gateway`, `@open-instinct/cli`.
   - **Rule:** Wire concrete Layer 2 adapters into Layer 1 (`core`) and Layer 0 engines (`agent-orchestra`, `tool-runtime`). Nothing outside Layer 3 may import a Layer 3 package.

## Prior Art & Idea Citations (Zero Code Copied)

- **Declarative forbidden-edge architecture rules as data:** Inspired by `dependency-cruiser` (`https://github.com/sverweij/dependency-cruiser`, MIT License).
- **Capability-based extension & port boundaries:** Inspired by Block `goose` (`https://github.com/block/goose`, Apache-2.0 License) and Hexagonal Architecture (Alistair Cockburn).

## Consequences

- **Positive:** Sub-second, zero-network unit testing for every Layer 0 package (`language-ux`, `memory-evolve`, `agent-orchestra`, `tool-runtime`); impossible for tool sandboxes to reach payment or messaging adapters directly; zero external dependency bloat in the architecture checker itself.
- **Negative / Trade-off:** Shared cross-cutting types either live in Layer 0 ports or are mapped at the adapter seam in `core`/`server`.
