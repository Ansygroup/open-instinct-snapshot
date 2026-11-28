<!-- Copyright (c) the project owner -->
# Round 20 Local Checks

**Date:** 2026-11-27 (Africa/Cairo)<br>
**Branch:** `super/round-20`<br>
**Source state tested:** `c890840a6a01d4da360728df71eb94593a839486`<br>
**Runtime:** Node `v22.19.0`, pnpm `10.6.1`<br>
**Scope:** local workspace only; no remote push, publication, external account, provider, or deployment.

## Results

| Check | Result |
| --- | --- |
| Node runtime gate | Passed: Node `v22.19.0` satisfies `>=22.19.0`. |
| Workspace build (`pnpm -r --workspace-concurrency=1 --filter './packages/*' run build`) | Passed: 38/38 package build commands. |
| Full workspace tests (`pnpm test`, serialized, one worker per package) | 1,830/1,831 passed; 0 failed; 1 pending; 511/511 suites passed; 0/38 package commands failed. The pending case is in `@open-instinct/inkbox` (172/173). |
| Architecture boundary check | Passed: 38 packages, 238 source files, 241 workspace edges, 9 rules. |
| Performance budget check | Passed: all 50 benchmark metrics within budget. |
| Server smoke check | Passed: health, fixture chat/memory, schedules, stranger and A2A policy boundaries, generated PDF/file handoff, and status checks. |
| Built package export smoke | Passed: task-agent catalog (16 roles), owner-review API, and plugin-skills entrypoints loaded; 29 searchable fixture records were present, including all 6 Round 20 skills. |
| Round 20 index/source integrity | Passed: valid JSON; 6 fixture entries; all 6 retained source hashes matched their `source_sha256` and `snapshot_sha256`; license paths and each sample's four expected files were present. |
| Whitespace check | `git diff --check` passed. |

## Scope and caveats

The Round 20 plugin fixtures are unsigned, synthetic, local data-only samples. The test suite checks owner-policy gating and local fixture evidence; it is not a live evaluation or a claim about any upstream runtime. No upstream script, hosted API, model/provider, account, external asset, browser service, or remote service was run. The benchmarks and server smoke checks use local test data and fakes.

The one pending `inkbox` test is reported by the existing suite as pending, not failed. These results apply to the source state at `c890840a6a01d4da360728df71eb94593a839486`; this local-check record was added afterward as a documentation-only change.
