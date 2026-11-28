# Authoring Open Instinct skills

This guide describes the **data-only fixture skill** format in `@open-instinct/plugin-skills`. Skills are descriptive plans and replayable fixture mappings, not executable plugins. They cannot import JavaScript, run shell commands, call a provider, or dispatch a tool. Tool implementations and their owner-policy checks live outside the package.

## 1. Create a version directory

Use a stable kebab-case ID and a semantic version directory, for example:

```text
packages/plugin-skills/samples/docs-lookup/1.0.0/
  manifest.json
  entry.json
  tests.json
```

Each version has exactly those three bounded JSON files (maximum 64 KiB each). Keep the file names literal; path traversal and symlinked final components are rejected. The loader accepts `major.minor.patch` versions and validates the complete manifest before returning a frozen handle.

## 2. Declare capabilities and policy needs

`manifest.json` uses `format: "oi-skill-v1"`, the same `id` and `version` as its path, exact entry/test names, and a `needs` block. Tool names must be `fixture.*` IDs; policy names must be explicitly declared. A manifest is not authorization: the runner supplies an explicit set of enabled policy IDs, and `runPluginFixture` refuses to run when a declared requirement is missing. Never add credentials, provider URLs, or an executable `run` field.

Unsigned local examples use the exact placeholder signature:

```json
{"algorithm":"placeholder","keyId":"UNSIGNED_LOCAL_FIXTURE","value":null}
```

It is accepted only in fixture mode when owner policy does not require signatures. Trusted packages use the Ed25519 publisher workflow in the [`plugin-skills` README](../packages/plugin-skills/README.md); private keys must stay outside the repository. A content hash identifies bytes, but does not prove publisher identity.

## 3. Write a deterministic, bounded entry

`entry.json` uses `format: "oi-skill-entry-v1"`, a short title, and 1–12 sections. Each section selects a declared fixture tool, a list of fields, a row limit (1–100), and optionally one exact-match filter. There are no templates, expressions, loops, interpolation, network addresses, or arbitrary code. Missing fields render as empty strings; rows are filtered and capped in declared order.

Treat all fixture values as untrusted. Do not write samples that contain real personal data, secrets, real customer records, or live URLs that imply a network fetch. Prefer `example.invalid`, local paths, and invented fixture content.

## 4. Add executable examples as data

`tests.json` contains 1–30 episodes. Every episode has a unique ID, only declared fixture tool names, at most 500 rows per tool, and nonempty expected snippets. Tests call the same deterministic formatter that a fixture-only rehearsal uses; use the same episode rows when comparing versions. `comparePluginVersions` produces a recommendation but does not activate or promote a candidate.

A minimal local verification sequence is:

```sh
pnpm --reporter=silent --filter @open-instinct/plugin-skills test
pnpm --reporter=silent --filter @open-instinct/plugin-skills build
pnpm --reporter=silent --filter @open-instinct/plugin-skills typecheck
```

When adding a skill, extend `test/plugins.test.ts` so its manifest loads, every fixture example passes, and required policy behavior is exercised. Keep assertions local; no provider or real tool service is contacted.

## 5. Version and promote deliberately

Never edit a published version in place once it has been signed or used in a review. Copy it to a new version directory, keep its ID, make the behavior change in data, and run the same replay episodes against old and new versions. A report is only evidence about those fixtures. Owner approval, publisher key trust, version floors, revocation, rollback, and runtime tool policy remain separate gates; fixture results do not change them.

Current samples include `meeting-notes` (1.0.0 and 1.1.0), `inbox-triage` (1.0.0), plus the five Round 10 skills: `docs-lookup`, `browser-inspect`, `ui-assert`, `memory-recall`, and `run-trace-summary` (each 1.0.0). All are unsigned inert JSON fixtures; none contains copied code.
