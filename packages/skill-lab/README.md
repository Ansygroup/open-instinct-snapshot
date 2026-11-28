<!-- Copyright (c) the project owner -->
# @open-instinct/skill-lab

This package provides offline skill linting/evaluation plus a local lifecycle catalog. `SkillLab` replays candidate `SkillPlaybook` drafts through `@open-instinct/eval-harness` over historical `OrchestraEventLog` episodes, reports pass-rate/latency/tool-call/cost deltas, and recommends `promote` or `reject`. The recommendation is evidence for an owner, never an automatic promotion.

## Local lifecycle catalog

`SkillLifecycleCatalog` is an in-memory registry for fake/local records, with no network or telemetry adapter. Its states are `draft` → `reviewed` → `active` → `deprecated` → `retired`; only active records can be selected or used. A new draft gets five unchecked review items covering purpose/scope, actionable steps, safety boundaries, a fake example/eval and minimal capabilities. Every item must pass before review; only a reviewed version can activate. Activating a newer version retires the prior active version. Version lists and the append-only lifecycle history are immutable snapshots.

The catalog's checklist is a local validation gate, not a human signature, persisted approval or runtime authorization. It does not install a skill, dispatch tools or change production state. Real release and policy decisions remain outside this package.

## Trigger selection

`resolveTrigger(trigger, atMs, versionPin?)` normalizes one exact trigger and considers active claimants. Its default order is selector score, most recent use/activation, skill ID ascending, then version descending. More than one active claimant always yields a `conflict` listing candidates in that order. A version pin chooses that exact active claimant; a stale, retired, deprecated or non-claiming pin throws instead of falling back.

`selectForTask` returns a ranked candidate list for task tags; it does not detect exact-trigger conflicts. Neither API authorizes a tool call. Runtime policy is still authoritative.

A small synthetic control-vs-resolver evaluation is in [`bench/skill-trigger-selection-round29-fixtures.json`](../../bench/skill-trigger-selection-round29-fixtures.json). Run `node tools/eval-skill-trigger-selection.mjs` after the serialized workspace build. The recorded numbers are limited to the hand-labeled local fixture; they are not production or live-agent metrics. Workflow and interpretation: [`docs/SKILL-LIFECYCLE.md`](../../docs/SKILL-LIFECYCLE.md).

## Design briefs

`validateDesignBrief` checks for a nonempty audience, tone, layout rules and accessibility notes. It rejects empty or unknown fields, contradictory keyed constraints (such as `columns: 1` and `columns: 3`), opposing explicit instructions and conflicting free-text column counts. `rtlArabicSupport` may be `not_applicable`, `optional` or `required`; when enabled or optional, accessibility notes must describe RTL/Arabic handling. Validation is deterministic and performs no model inference.

The fake-only Round 24 fixture remains `fixtures/round24-skills-design.eval.json`. Tests replay its lifecycle and design-brief cases with fixed timestamps and synthetic content; Round 29 trigger cases are separate and use no owner records or external calls.
