# Round 32 handoff report

**Date:** 2026-11-27 (Africa/Cairo)

**Branch:** `super/round-32`

**Frozen fixture commit:** `af8026b1c18a9da83993ace60107d367d3d2745f`

## Work completed

- Added and froze a distinct held-out synthetic retrieval fixture with 24 fact keys, 12 positive paraphrase queries and 8 explicit no-answer queries. The evaluator keeps positive retrieval and negative abstention/false-positive outcomes separate and writes `bench/memory-retrieval-round32-heldout-results.json`.
- Added actionable runtime failures for missing API keys where environment keys are mandatory, validated server reply-budget configuration, clearer corrupt-snapshot persistence errors, and timeout acknowledgment coverage. Providers that may authenticate through OAuth or credential chains are not falsely blocked by the environment-key guard; local `openai-compatible`/fake endpoints remain keyless.
- Documented `docs/RUNTIME-ERRORS.md`, expanded `docs/QUICKSTART.md`, linked the quickstart/runtime guide from the README, added the end-to-end loopback-only fake-model walkthrough and its tests. The fake child receives a sanitized environment and the test asserts real provider/deployment credentials are not forwarded.
- Created this report and `STATUS.md`; refreshed the offline docs site.

## Held-out retrieval results

| Metric | Round 27 scoring-formula replay | Current `MemoryStore.query` | Delta |
|---|---:|---:|---:|
| Positive Recall@1 | 3/12 (0.2500) | 9/12 (0.7500) | +0.5000 |
| Positive MRR | 0.4197 | 0.7875 | +0.3678 |
| Negative false-positive rate | 8/8 (1.0000) | 7/8 (0.8750) | −0.1250 |
| Negative abstention rate | 0/8 (0.0000) | 1/8 (0.1250) | +0.1250 |

The baseline replays a Round 27 scoring formula; it is not a historical checkout. Any returned row counts as a false positive for a negative case. Labels are hand-authored; there is no independent relevance adjudication. These are synthetic fixture results only, not production estimates or live-provider validation. Full method and caveats: `docs/MEMORY-RETRIEVAL-EVAL.md`; scope limitations: `KNOWN-LIMITATIONS.md`.

## Validation

- `node tools/verify-all.mjs --base super/round-31` passed on code commit `3fcac08b5724bab965b80dfc50aecdaf71c0d75c` with Node **v22.19.0** and pnpm **10.6.1**. `.nvmrc` pins v22.20.0, so the runtime row correctly warned that the exact pin was unavailable offline; it did not fail the run.
- Serialized `build:serial`: passed for all 38 package projects (98.8 seconds). Full tests: **1,879/1,880 passed, 0 failed, 1 pending; 540/540 suites passed; 0/38 package commands failed** (139.9 seconds); root tooling **10/10 passed**. The pending test is Windows-only.
- Skills gate: **15 skills, 0 errors, 0 warnings**. Changed-file secret-pattern scan: **31 text files, 0 binary files skipped, 7 patterns, 0 matches**. It is a heuristic, not Gitleaks or proof of absence.
- Loopback-only fake-model walkthrough: **8 passed, 0 failed, 1 intentional existing-checkout/offline setup skip**. No real provider credentials or provisioning were used.
- Architecture check passed (38 packages, 246 source files, 245 workspace edges, 9 rules). Offline docs check passed (31 pages, 209 local links; broken-link fixture rejected). `git diff --check` passed.
- Repository-wide `pnpm run typecheck` was **not** rerun: two previous attempts exited 137. The complete serialized build and suite passed, but are not a separate repository-wide `typecheck` invocation. See `KNOWN-LIMITATIONS.md`.

## Safe trim

After final validation, only the 38 ignored/generated package `dist` directories (4,754,001 bytes total) were deleted; `node_modules/.vite` was already absent. At the measurement point, `du -sb .` fell from **339,672,416** to **334,918,415 bytes**; excluding `.git` and `node_modules`, it fell from **34,337,331** to **29,583,330 bytes**. Git HEAD stayed at code commit `3fcac08b5724bab965b80dfc50aecdaf71c0d75c`, all three pre-existing `exports/` checksums passed, and no tracked source, fixture, report, bundle, or Git data was deleted. The serial build can recreate the ignored outputs.

## Bundle and delivery

The incremental bundle is built from the frozen fixture commit to the Round 32 handoff commit. Bundle/archive, SHA-256, uploaded Drive file IDs, byte counts, and owner-only ACL verification are recorded in `/home/user/export/ROUND-32-PUSH-REPORT.md` after upload. No upload or permission claim is made by this report before that verification is complete.
