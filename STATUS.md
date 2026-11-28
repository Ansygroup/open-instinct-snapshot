# Status through Round 37

**Date:** 2026-11-27 (Africa/Cairo) · **Local branch:** `super/round-37`, created from `super/round-36` at `f8f378673af9552b7571af99cecf0969e108f013`.

## Round map

| Rounds | What accumulated |
|---|---|
| 1–2 | Bilingual owner memory, provenance/re-verification, Arabic language and approval handling. |
| 3–4 | Multi-agent orchestration, permission gates, task ledger, performance/evaluation harnesses, fake voice ports and local fixture console. |
| 5–8 | Durable journal, replay/recovery, idempotency, signed-plugin checks, offline docs and export/recovery workflows. |
| 9–10 | Security/audit remediations, bounded queues, egress controls, tool catalog, fixture skills, traces and plain-file memory. |
| 11–17 | Source/license review, Node 22 gate, local flows/console, synthetic finance fixtures and inert skill adaptations. |
| 18–21 | Local personal-assistant runtime, exact-action grants, task/skill workflows, fake demos and owner-focused console panels. |
| 22–24 | Proactive schedules, standing instructions, event-sourced owner memory and audit/ledger safeguards. |
| 25–27 | Integrated demos, privacy-conscious owner console, skill lifecycle, Arabic RTL, bounded builds and retrieval work. |
| 28–31 | Retrieval/trigger benchmarks, local status view, fake quickstart, held-out evaluation and serialized verification tooling. |
| 32 | Ten-minute fake-model walkthrough; second held-out retrieval set with paraphrases and no-answer cases; runtime error messages; generated-output trim. |
| 33 | Repo-wide typecheck completed; atomic memory writes hardened and stress-tested; truncated/corrupt-file recovery tests; local-first security notes and faux-model log scan. No retrieval scoring change, push, or deployment. |
| 34 | Independent 24-positive/12-negative retrieval baseline on new hobby/science/collection topics; CLI `doctor`; verify-all contributor guidance and executed-docs test. No retrieval scoring change. |
| 35 | Third, harder synthetic retrieval challenge with long, typo, mixed-topic and near-duplicate cases; release checklist; two consecutive full-suite runs; no scorer change. |
| 36 | Frozen tuning/validation split across Rounds 32, 34 and 35; evaluated a score-and-margin abstention candidate on validation; candidate rejected and no production scorer/config change shipped; documented measured retrieval weaknesses. |
| 37 | Measured per-fixture score/margin distributions; rejected the gate and an analysis-only lexical signal; added a privacy regression scan and sanitized test/documentation examples; no retrieval change, push, or deployment. |

## Round 33 verification

- Repo-wide `pnpm run typecheck` **passed** after the Round 33 source changes: serial build plus `tsc --noEmit` for all **38/38** package projects. It completed in about **215 seconds**, with workspace concurrency 1 and the serial builder's 4096 MB Node heap setting.
- Full `pnpm test` **passed**: **1,884/1,885 tests passed, 0 failed, 1 pending; 543/543 suites passed; 0/38 package commands failed**. Root tooling: **10/10 passed**. The pending case is the existing Windows-only inbox directory-fsync test; it was not run as a passing test.
- New focused persistence checks passed **6/6**: parallel async `MemoryStore.add()` writes retain all facts; eight synchronized worker-thread writes leave one complete JSON snapshot; an interrupted temp file does not replace the prior complete snapshot; invalid/truncated files are preserved and can be explicitly restored from a backup. Temp filenames now use an exclusive, per-write random suffix and failed temp writes are cleaned up.
- New fake-model startup-log scan passed **1/1** using synthetic key-shaped sentinel strings. It scans captured startup logs only; it does not establish production/provider log safety.
- Runtime used Node **v22.19.0** and pnpm **10.6.1**. `.nvmrc` pins Node **v22.20.0**, which was not available offline; that version mismatch remains a caveat.

## Retrieval assessment: Round 32 synthetic set

The task's “5 remaining misses” did not match the checked-in records. Round 31 has 12/12 current top-1 hits (its Round 27 replay has 5/12 hits); the user selected the Round 32 fixture for this assessment. Round 32 has **3 current positive top-1 misses**, not 5. It contains 24 invented facts, 12 positive paraphrases and 8 no-answer queries; all evidence is synthetic and manually labeled.

| Measure | Round 27 scoring replay | Round 33 current `MemoryStore.query` | Difference |
|---|---:|---:|---:|
| Positive Recall@1 | 3/12 (0.2500) | 9/12 (0.7500) | +0.5000 |
| Positive MRR | 0.4197 | 0.7875 | +0.3678 |
| Negative false-positive rate | 8/8 (1.0000) | 7/8 (0.8750) | −0.1250 |
| Negative abstention rate | 0/8 (0.0000) | 1/8 (0.1250) | +0.1250 |

The three current misses are:

- “Where should the trailing houseplant sit to avoid the afternoon rays?” — expected `pothos_shelf_location`, rank 4.
- “When and for how long do I review words in my second language?” — expected `spanish_practice_slot`, rank 5.
- “What crunchy legume do I like between lunch and dinner?” — expected `afternoon_chickpea_snack`, not returned in the ranked results.

No retrieval rule, synonym, threshold or fixture label was changed in response. These cases rely on lexical/semantic bridging; adding their particular synonyms would be query-specific, while choosing an abstention threshold from eight synthetic negatives would be under-calibrated. The existing seven negative false positives remain visible. **Round 33 retrieval overfitting risk is low because retrieval was not tuned.** Since the set has now been inspected, it is no longer a blind set for future tuning; future scoring changes need a fresh independent evaluation set. These metrics are not production or live-provider evidence.

## Round 34 verification

- `corepack pnpm run verify-all --base super/round-33` **passed** on Node **v22.19.0** / pnpm **10.6.1**. The serialized workspace build passed; root tooling was **15/15 passed**; workspace tests were **1,889 passed, 0 failed, 1 pending; 545/545 suites passed; 0/38 package commands failed**.
- The single pending test is `@open-instinct/inkbox`'s Windows-only “persists admission when directory fsync is unavailable on Windows” case. It is skipped on Linux and is not counted as passed.
- The 15-skill quality gate passed with **0 errors / 0 warnings**. The changed-file heuristic scan checked **16 text files**, skipped **0 binary files**, used **7 rules**, and found **0 matches**. This scan is not Gitleaks and cannot prove secrets are absent.
- Loopback fake-model quickstart health passed **8 checks**, with **0 failed** and **1 skipped** (remote clone, runtime installation and package-install setup). The test used no real provider or service credential.
- The full CLI package suite passed **93/93 tests**; the new `doctor` tests passed **5/5**; CLI `tsc --noEmit` passed. The Round 34 evaluator test passed **3/3**, and the executed contributor-doc test passed **2/2**; both are included in the root-tooling total.
- `verify-all` compiled the workspace serially. A separate repository-wide `pnpm run typecheck` was not repeated in Round 34; the changed CLI package's no-emit typecheck passed.
- The effective verification runtime was the existing cached Node **v22.19.0** binary. The default shell Node is **v20.20.2**, while `.nvmrc` pins **v22.20.0**. Neither matches the exact pin; Node 22.19 satisfies the declared `>=22.19.0` engine, but the verify-all runtime row correctly remains a warning.

## Retrieval baseline: fresh Round 34 set

The fixture `bench/memory-retrieval-round34-heldout.json` was frozen in commit `7fdbd21e8df6aa788041f417f12ca94f26b31f9e` **before any Round 34 scorer output**. It contains 24 synthetic facts, 24 positive paraphrases and 12 explicit no-answer cases. The topics are ceramics, astronomy, knitting, woodworking, numismatics, origami, chess and geology. An independence check found no exact fact-key, query-string or domain-tag overlap with the earlier checked-in memory fixtures; the Round 29 skill-trigger tags (`daily-brief`, `calendar`) are also distinct. The baseline was captured with the unchanged current scorer at source commit `8d06836dd05e55b6540445e6614997f686146867` on Node v22.19.0 and saved separately at `bench/memory-retrieval-round34-heldout-baseline.json`.

| Measure | Current scorer, untouched Round 34 baseline |
|---|---:|
| Positive Recall@1 | 24/24 (1.0000) |
| Positive MRR | 1.0000 |
| Negative false-positive rate | 11/12 (0.9167) |
| Negative abstention rate | 1/12 (0.0833) |

No Round 34 retrieval change was made. **A broadly generalizable fix was unjustified**: all 24 positive paraphrases already rank first, while 12 synthetic negative judgments are too few to calibrate a global abstention threshold without risking recall. The high negative false-positive count remains an observed limitation, not a basis for fixture-specific tuning. Since the retrieval scorer was unchanged, Round 32 was not rescored; its prior synthetic results are recorded above. Neither fixture is production or live-provider evidence.

## Round 34 CLI and contributor workflow

- Added `instinct doctor`: reports Node versus the nearest project `.nvmrc`, actual pnpm versus the `packageManager` pin, data-directory writability using a temporary probe that it removes, and memory-file readability (regular UTF-8 Markdown). The pnpm probe disables Corepack network access; no installation occurs. Memory checking does not establish semantic accuracy or tamper resistance.
- `CONTRIBUTING.md` now documents the serial `verify-all` flow and brief troubleshooting. `tools/executed-docs.test.mjs` executes the documented no-op help command and checks that the listed flow/options match the script.

## Round 35 hard retrieval challenge

The third diagnostic fixture `bench/memory-retrieval-round35-hard-challenge.json` was committed and integrity-checked before the first scorer output in `0ec76ba57da8d2e51fc0b8ccbcd7ba82f367cdb2`. It contains 24 synthetic facts, 24 positive paraphrases (six each: long, typo, mixed-topic, near-duplicate) and 12 explicit no-answer cases. Its evaluator compares exact keys, query strings, fact values and tags with earlier checked-in fixtures. This catches exact reuse, not statistical dependence.

The current `MemoryStore.query` scorer was unchanged. Positive retrieval and negative abstention are reported separately:

| Challenge | Positive Recall@1 | MRR |
|---|---:|---:|
| Long, distractor-rich queries | 5/6 (0.8333) | 0.9167 |
| Deliberate typos | 6/6 (1.0000) | 1.0000 |
| Mixed-topic queries | 6/6 (1.0000) | 1.0000 |
| Near-duplicate memories | 5/6 (0.8333) | 0.9167 |
| **All positives** | **22/24 (0.9167)** | **0.9583** |

- Positive misses (both rank 2): `long-05` expected `reef_skimmer_cup_rinse_interval`, but `reef_return_pump_feed_pause` ranked first; `near-03` expected `shortwave_loop_antenna_diameter`, but `shortwave_loop_tuning_capacitance` ranked first.
- Negative false positives: **12/12 (1.0000)**; abstentions: **0/12 (0.0000)**. Every explicit negative returned at least one fact.
- No scorer, threshold, fixture text or labels changed after the first baseline. The fixture author and scorer are not independent, and no second annotator reviewed labels; this is a harder diagnostic, not an unbiased estimate of owner-memory or production retrieval.

## Round 35 repeatability and release readiness

- `corepack pnpm test` ran twice consecutively on Node **v22.19.0** / pnpm **10.6.1**. Both runs exited successfully with identical summaries: root tooling **19/19**, workspace **1,889/1,890 passed, 0 failed, 1 pending; 545/545 suites; 0/38 package commands failed**. No intermittent failure was observed in these two runs; this does not establish general flake-free behavior.
- The one pending test is the existing Windows-only directory-fsync case in `@open-instinct/inkbox`; it is skipped on Linux, not counted as a pass. No Windows runner was available.
- Added `RELEASE-CHECKLIST.md`; no private/public release, push or deployment was performed. It covers owner approval, licenses/provenance, secrets, docs, synthetic-only fixtures, verification and private delivery controls.
- `gitleaks`, `trufflehog` and `detect-secrets` were not installed and no real secret scanner was available offline. The repository pattern scan is a heuristic only, not a real secret scan and not proof of absence.

## Carry-forward limits and delivery

- Linux-only validation; Windows filesystem behavior remains unverified. No live provider, real key, live user data, device, payment, Git push or deployment was used. The quickstart used a loopback fake model with an isolated environment.
- Local-first means state is persisted under the configured host data directory, not that the runtime is offline: configured model providers and integrations receive relevant requests. The local `ConsoleOutbox` intentionally logs outbound message text; treat logs and persisted state as sensitive.
- Round 32's architecture, skill, docs and quickstart checks remain recorded in its prior handoff. Round 33's full typecheck closes the repository-wide typecheck item that was skipped in Round 32.
- The Round 33 Drive report header says `2026-11-27 (Africa/Cairo)`. The local `/home/user/export/ROUND-33-PUSH-REPORT.md` filesystem modification time is `2026-11-28T13:03:33.868Z`; Drive reports the file's `modifiedTime` as `2026-11-28T13:03:39.909Z` (about 6 seconds later). The local save and Drive modification therefore agree that this copy was saved/uploaded on November 28 UTC. That timestamp is 15:03 in Cairo on November 28, so it does not reconcile the header's November 27 date as a timezone conversion; why the header differs is unknown. The discrepancy remains unresolved.
- Round 33's incremental bundle, manifest and private Drive evidence are recorded in `/home/user/export/ROUND-33-PUSH-REPORT.md`. The preserved Round 34 bundle `/home/user/export/open-instinct-super-round-33-to-round-34.bundle` is **22,325 bytes**, SHA-256 `5eb4804737f0cbff21399efc2a7bc1736124a9da24ebdb0bedf37c1857ac3086`; it ends at `3fbbd19`, one status-only commit before final Round 34 HEAD `273092b`. It has not been deleted. The one-commit supplement `/home/user/export/open-instinct-super-round-34-final-status-correction.bundle` is **488 bytes**, SHA-256 `adcabc1a7ee1192715e4c53e61d3b17e11f9b91cfb954bf1e678e21221d2266b`; it contains final Round 34 HEAD and requires the preserved bundle's `3fbbd19` head. Both are listed in the local export `CHECKSUMS`. Round 35's incremental bundle, updated manifest and private handoff report are recorded separately in `/home/user/export/ROUND-35-PUSH-REPORT.md`; no Git push or deployment is part of the handoff.

## Round 36 retrieval split and decision

- Before any Round 36 scorer change or threshold selection, commit `16e0ddb` froze a disjoint, balanced tuning/validation assignment in `bench/memory-retrieval-round36-split.json`. It covers all queries in the existing Round 32, 34 and 35 synthetic sets: each half has 6 positive / 4 negative cases from Round 32, 12 / 6 from Round 34, and 12 / 6 from Round 35. The Round 35 split keeps repeated positive target keys on one side and balances each challenge category. Split integrity checks validate fixture hashes, coverage, disjointness, strata and target-key grouping; they do not call the scorer.
- The tuning-only grid searched 165 threshold pairs and selected `minTopScore=0.1`, `minScoreMargin=0.005` in combinedScore units (not probabilities). Selection maximized negative abstentions subject to no loss of baseline positive Recall@1 hits on tuning. Tuning baseline: positives **28/30 (0.9333)**, negative abstentions **1/16 (0.0625)**. Candidate: positives remained **28/30**, negative abstentions **3/16 (0.1875)**.
- On the untouched validation half, baseline positive Recall@1 was **27/30 (0.9000)**; the candidate was **26/30 (0.8667)**, a loss of **1/30 (-0.0333)**. The candidate abstained on one positive query and removed one prior top-1 hit. Negative abstention remained **1/16 (0.0625)**, unchanged from baseline; false positives remained **15/16 (0.9375)**. This candidate does not help on validation and **was not shipped**. Its temporary production-code prototype was reverted; default `MemoryStore.query` behavior remains unchanged. Validation results are reproduced by an analysis-only post-filter in `tools/eval-memory-retrieval-round36-validation.mjs`.
- The three query splits share each fixture's synthetic fact bank, so query cases are disjoint but facts are not independent samples. All cases and labels are fabricated and manually authored; no independent annotator or inter-rater check was available. The resulting rates are diagnostic only and should not be treated as production estimates.

## Known weaknesses

- **Abstention remains poor on Round 35:** the full harder set returned a fact for all **12/12** explicit no-answer queries (false-positive rate **1.0000**, abstention **0/12**). On the Round 35 validation half, baseline abstention was **0/6**; the candidate remained **0/6**.
- **Positive recall can be harmed by a global score/margin gate:** across all 46 validation queries, baseline Recall@1 was **27/30 (0.9000)**. The tuning-selected candidate reduced it to **26/30 (0.8667)**, while negative abstention did not improve (**1/16** before and after). The candidate therefore remains rejected and opt-in abstention is not implemented in the shipped `MemoryStore`.
- Per-fixture validation: Round 32 positive Recall@1 **4/6** and abstentions **1/4** baseline/candidate; Round 34 positive Recall@1 **12/12 → 11/12** and abstentions **0/6 → 0/6**; Round 35 positive Recall@1 **11/12 → 11/12** and abstentions **0/6 → 0/6**. Keep positive retrieval and negative abstention results separate; a single aggregate hides the Round 34 positive regression and the unchanged Round 35 negative behavior.
- These small, synthetic sets cannot establish calibration, owner-memory performance, independence, or production behavior. No thresholds were selected or changed using validation data. A future attempt needs a fresh, independently authored no-answer set and a policy that preserves positive hits on held-out cases before any scorer/config change is considered.

## Round 36 flakiness check

- `corepack pnpm test` ran twice consecutively under Node **v22.19.0** / pnpm **10.6.1**; both runs exited 0 with identical summaries: root tooling **22/22 passed**; workspace **1,889/1,890 passed, 0 failed, 1 pending; 545/545 suites; 0/38 package commands failed**. No flake appeared in this pair; two runs do not prove general flake-free behavior.
- The pending case is `@open-instinct/inkbox`'s Windows-only directory-fsync test, skipped on Linux and not counted as passed. No Windows runner was available.
- The default shell Node **v20.20.2** is below the declared `>=22.19.0` engine and caused one focused package-test attempt to fail in the Windows-independent persistence worker with `Unknown file extension .ts`. Re-running the package test under cached Node **v22.19.0** passed **58/58**; both full-suite runs passed. `.nvmrc` pins **v22.20.0**, unavailable offline; the used Node version meets the declared engine but not the exact pin.

## Round 37 abstention analysis

- `ANALYSIS.md` records positive/negative top-score and margin min/median/max by fixture and split, using the frozen Round 36 assignment (SHA-256 `17a19ca0b069d5f44909e6c441c067511861f15018d0db1e350dad0a3071c985`). Tuning selected `minTopScore=0.1`, `minScoreMargin=0.005`: positive Recall@1 stayed **28/30**, while negative abstentions improved only **1/16 → 3/16**.
- The gate was applied once to untouched validation: positive Recall@1 fell **27/30 → 26/30**; negative abstentions stayed **1/16**. Rejected; no production retrieval code or config changed.
- `keyTermCoverage` was evaluated as a different analysis-only signal. Tuning selected the zero-threshold no-op because no recall-preserving threshold improved negative abstention. Its single validation evaluation also showed no gain (**27/30** positive Recall@1, **1/16** negative abstentions). Rejected and not shipped.
- All fixtures are synthetic, manually authored, and share fact banks across split halves. These results are diagnostic only, not production estimates.

## Round 37 privacy checks

- Added `tools/scan-privacy-content.mjs` and its regression test, included in the root test command and exposed as `test:privacy`. The regression suite passed **7/7**.
- Final pattern scan inspected **583 UTF-8 text files**, skipped **29 binary documentation assets**, found **0 unreadable files** and **0 findings** across email, phone, identity-name and credential patterns. Findings never include matched values.
- The separate changed-file credential heuristic checked **81 text files**, skipped **0 binaries**, and found **0 matches** across 7 rules. It is not Gitleaks and cannot prove secrets are absent.

## Round 37 verification

- `node tools/verify-all.mjs --base super/round-36` passed on the committed Round 37 code at `a3e18cf765dbae20fcd61fde2ba2751d6820f4c9`, using serial workspace builds and Node **v22.19.0** / pnpm **10.6.1**.
- Build passed in **110.8 seconds**. Root tooling passed **31/31**. Workspace tests: **1,889 passed, 0 failed, 1 pending; 545/545 suites passed; 0/38 package commands failed**. Fifteen skills passed with **0 errors / 0 warnings**. Quickstart health: **8 passed, 0 failed, 1 skipped** (remote clone/install setup intentionally skipped).
- The single pending test is the existing Windows-only `@open-instinct/inkbox` directory-fsync test; it is skipped on Linux and was not counted as passed. No Windows runner was available.
- Runtime caveat: `.nvmrc` pins **v22.20.0**; cached offline Node **v22.19.0** satisfies the declared `>=22.19.0` engine but differs from the exact pin. Verification applies to the runtime shown.

## Round 37 local delivery scope

- Round 37 work remains local; no Git push, deployment, production traffic, real payment, real key, or live provider was used. Only the incremental bundle and `ROUND-37-PUSH-REPORT.md` are authorized for the existing private Drive folder; the final report records the resulting full heads, hash, and owner-only access check. No other data is to be uploaded.
