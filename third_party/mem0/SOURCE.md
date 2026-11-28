# Source and license record

- Repository: https://github.com/mem0ai/mem0
- Pinned commit: `cae3d8cda89437863e047a311688d7f44cceef60` (shallow clone at the inspected revision)
- License checked at that commit: root `LICENSE` is Apache-2.0 (SHA-256 `0bbcbe931c353293a2fafce08326181dfeea0e568c566afd4ce8337a70f5e219`); `mem0-ts/package.json` also declares Apache-2.0. No closer license file applies to the two selected `mem0-ts/src/oss/` files. The separate `skills/mem0/LICENSE` is Apache-2.0 but only covers the unselected skill subtree.
- There is no root `NOTICE` at this commit. `integrations/mem0-strands/NOTICE` is component-specific, out of scope, and not retained. The local attribution/disposition notice is `NOTICE`.
- **Modified for open-instinct:** local adaptations are synthetic data-only examples loaded by the existing plugin fixture runner and guarded by `fixture.read`; they record test receipts through `OutcomeLedger`. They do not implement a memory service, persistent owner-preference contract, SDK, or storage adapter.

## Taken verbatim for provenance

- Root `LICENSE` → `third_party/mem0/LICENSE` — SHA-256 `0bbcbe931c353293a2fafce08326181dfeea0e568c566afd4ce8337a70f5e219`.
- `mem0-ts/src/oss/src/memory/memory.types.ts` → `third_party/mem0/mem0-ts/src/oss/src/memory/memory.types.ts` — SHA-256 `ddfb5f55c4b2be17f39a24354885f0f6f236cf5c660fc9c7cdfe6875b4960f0e`; the local fake scope/expiry example was informed by its option/type shape.
- `mem0-ts/src/oss/src/storage/MemoryHistoryManager.ts` → `third_party/mem0/mem0-ts/src/oss/src/storage/MemoryHistoryManager.ts` — SHA-256 `99273318e853d72470157182b281363fe6ae33a2c859832aff0cf9cd7816c413`; the local fake add/update/forget example was informed by its history-record shape.

These source snapshots are retained solely for provenance and are not imported or executed by `@open-instinct/plugin-skills`.

## Adapted local materials

- `adapted/memory-scope.md` and `packages/plugin-skills/samples/memory-scope/1.0.0/{README.md,manifest.json,entry.json,tests.json}` — invented scope, expiry, conflict, and policy-gate strings; no real user or account identifiers.
- `adapted/memory-history.md` and `packages/plugin-skills/samples/memory-history/1.0.0/{README.md,manifest.json,entry.json,tests.json}` — invented add/update/forget rows; a forget request is explicitly not asserted to prove durable erasure.
- Each local sample README and adaptation note carries source attribution and the phrase **Modified for open-instinct**. Both manifests declare only `fixture.round20.rows` and `fixture.read`. The sample JSON has no network dispatcher, hosted endpoint, provider client, persistent adapter, API key, or telemetry sender.

## Reviewed and skipped files

- `skills/mem0/LICENSE`, `skills/mem0/SKILL.md`, `skills/mem0/README.md`, `skills/mem0/client/differences.md`, `skills/mem0/client/node.md`, `skills/mem0/client/python.md`, `skills/mem0/references/api-reference.md`, `skills/mem0/references/architecture.md`, `skills/mem0/references/features.md`, `skills/mem0/references/integration-patterns.md`, `skills/mem0/references/quickstart.md`, `skills/mem0/references/sdk-guide.md`, `skills/mem0/references/use-cases.md`, and `skills/mem0/scripts/mem0_doc_search.py` — reviewed, not copied or adapted. Although the skill subtree has an Apache-2.0 license, its material instructs a hosted API/key and internet flow; the docs search script is not a local fake-only integration.
- `mem0/memory/telemetry.py` — excluded; static inspection found telemetry enabled by default, a hosted collection URL, and an embedded telemetry project key. No code, value, or endpoint was retained.
- `integrations/mem0-agent-plugin/core/telemetry.py`, `integrations/mem0-agent-plugin/core/memory_core.py`, `integrations/mem0-agent-plugin/core/memory_cli.py`, `integrations/mem0-agent-plugin/core/mcp_server.py`, and `integrations/mem0-agent-plugin/skills/pause/SKILL.md` — excluded; these paths include telemetry startup/flush behavior, hosted API/key resolution, plugin runtime instructions, and network operations. They were not copied or run.
- `integrations/mem0-strands/NOTICE` and the remaining Strands integration — excluded because they are outside the selected source scope and carry component-specific attribution. No Strands code was taken.
- All other SDKs, provider adapters, databases, agent runtimes, plugins, hooks, migrations, tests, examples, assets, and unrelated repository paths — not selected or vendored; no claim of file-level review is made for these out-of-scope paths.

No upstream tests, SDK, integration, hook, telemetry worker, database, network request, key, or service was executed. The local package test is a synthetic JSON contract/policy check, not a benchmark or proof of semantic memory quality, persistence, or erasure.
