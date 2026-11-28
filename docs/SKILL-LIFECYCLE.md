# Skill lifecycle and trigger selection

This guide distinguishes three things that are easy to conflate: authoring a playbook, reviewing its content, and the local `SkillLifecycleCatalog` state machine. The catalog is an in-memory library for deterministic local tests. It does not install skills, persist approvals, authorize tools, contact providers, or activate anything in a live agent.

## 1. Author a bounded skill

1. Give one skill one clear task and a stable lowercase directory/name. Write a description that names both the work and concrete user requests that should trigger it.
2. Keep instructions self-contained in `skills/<name>/SKILL.md`. Use tool names that exist, spell out missing-input and stop behavior, and distinguish a draft from a completed external action.
3. Choose one primary category in `skills/taxonomy.json`. Review [`skills/QUALITY-CHECKLIST.md`](../skills/QUALITY-CHECKLIST.md); its quality checks complement the automated structure and taxonomy gate.
4. Keep examples synthetic. State privacy, approval and failure boundaries in the skill itself, including a `## Do not` section.
5. Run `pnpm run check:skills`. Aim for fewer than 120 lines; the gate rejects files over 160 lines. Run the server loader check from [`skills/README.md`](../skills/README.md) after dependencies are built.

The content gate is not a behavior proof. A reviewer must still decide whether the trigger description is specific, instructions are feasible, and the proposed actions respect consent and policy.

## 2. Review and activate a version

The local lifecycle is:

```text
draft → reviewed → active → deprecated → retired
```

Deprecation is an explicit state, not a synonym for retirement. Only `active` records are eligible for selection. The `SkillLifecycleCatalog` API follows these transitions:

1. `registerDraft` validates the stable ID, increasing version, summary, instructions and tags. It creates five unchecked review items: purpose, steps, safety, fixture and capabilities.
2. `setReviewCheck` records each review decision while the record is a draft. Record a short note for the evidence; the API rejects edits to the checklist after review.
3. `reviewSkill` succeeds only after every check passes. This is a local state transition, not a human signature or durable approval record.
4. `activateSkill` accepts only a reviewed version. Activating a newer version of the same skill retires the prior active version and appends lifecycle events.
5. `deprecateSkill` removes an active version from selection while retaining its record and history. `retireSkill` marks a record permanently ineligible; retired records are not automatically restored.
6. `markUsed` records use only for an active version. Timestamps cannot move backwards. `history` and version lists are immutable snapshots.

A real release process still needs an owner decision, persistence, audit storage and a deployment mechanism. None is supplied by this catalog.

## 3. Resolve triggers

`resolveTrigger(trigger, atMs, versionPin?)` normalizes the exact trigger and considers active skills that claim it. Its default ordering is selector score, most recent use/activation, skill ID ascending, then version descending. Multiple active claimants always produce a `conflict` listing the ordered candidates, even when a default winner exists. A version pin selects that exact active claimant; a stale, inactive or non-claiming pin fails closed rather than falling back.

`selectForTask` is different: it returns a ranked list for a set of task tags. It does not report exact-trigger conflicts. Do not interpret the top-ranked candidate as consent to invoke a capability; runtime policy remains authoritative.

The catalog has no network or telemetry adapter. Trigger names, candidate metadata and all timestamps in the example evaluation are invented local data.

## 4. Measure the selection fixture

After the serialized workspace build, run:

```bash
node tools/eval-skill-trigger-selection.mjs
```

The fixture under `bench/skill-trigger-selection-round29-fixtures.json` has eight hand-labeled exact-trigger cases. The control arm is deliberately simple: first registered active claimant, with normalized trigger text; it ignores pins and does not surface conflicts. The comparison arm calls the actual `resolveTrigger` implementation. These labels are a transparent synthetic control, not a saved measurement of an older production release. The results describe only the fixture, not real traffic or model behavior.

The evaluator reports exact top-1 accuracy and conflict-detection precision/recall for each arm, plus per-case outcomes. A captured run on Node `v22.19.0`, source commit `800183d17f34eeabe5f252112cc3284bf79a1e33`, measured 14 claimants across 8 cases:

| Arm | Top-1 selection | Conflict precision | Conflict recall |
|---|---:|---:|---:|
| First-match control | 4/8 (0.5000) | N/A (no conflicts reported) | 0/4 (0.0000) |
| Current `resolveTrigger` | 8/8 (1.0000) | 4/4 (1.0000) | 4/4 (1.0000) |

The per-case output is [`bench/skill-trigger-selection-round29-results.json`](../bench/skill-trigger-selection-round29-results.json). This baseline→comparison is a synthetic method comparison, not a historical pre-Round-29 code snapshot: the first-match control is intentionally simple, and Round 29 did not change the existing resolver. Do not describe the difference as a measured Round 29 runtime improvement or generalize it to real traffic.

The evaluator exits non-zero if the current implementation disagrees with the expected selection or conflict labels. Re-run it after changing ranking, conflict reporting or pin behavior; update the checked-in result only with output from the current source and Node version.

## 5. Retire, replace or revise

For a content change, review the revised instructions and fixture again. Keep version identity explicit; never treat a changed description as permission to publish or deploy. When replacing a version, record why the old one is retired and keep the history needed for review. Removal from this repository or an owner's private skill directory is a separate, explicit filesystem action.

See [`packages/skill-lab/README.md`](../packages/skill-lab/README.md) for the catalog API and [`skills/README.md`](../skills/README.md) for the shipped skill format and loader.
