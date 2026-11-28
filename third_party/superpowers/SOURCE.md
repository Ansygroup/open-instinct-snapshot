# Source and license record

- Repository: https://github.com/obra/superpowers
- Pinned commit: `22f0b463e7a5e579904dd6211a520321035526f7` (shallow clone)
- License rechecked at the pinned commit: root `LICENSE` is MIT (SHA-256 `a37e0e9697144819e1d965176ac4ae5bc3fa02d11e7812036bbcadf6dafe2400`); no nested license paths were present.
- Copyright: Jesse Vincent (2025).
- **Modified for open-instinct:** local summaries and fixtures are independent, data-only rewrites. They do not assert that an LLM followed an instruction or that a real agent pressure test passed.

## Taken verbatim for provenance

- `skills/writing-skills/SKILL.md` → `third_party/superpowers/skills/writing-skills/SKILL.md` — SHA-256 `8cb3ac68c6d8c4bb46886b998b09af7989643cab8bd0e46ee86dd62e64546bbe`; informs the versioned author/validate/review lifecycle.
- `skills/writing-skills/references/bulletproofing.md` → `third_party/superpowers/skills/writing-skills/references/bulletproofing.md` — SHA-256 `9397023e6bc85b556a57f3097371363bf03e28e755c57f403f470bcda90e0a23`; informs capture of explicit testable failure hypotheses and loophole review.

The two concise local rewrites are in `adapted/skill-lifecycle.md` and `adapted/skill-rationalization-testing.md`. Their corresponding unsigned plugin fixtures are `skill-lifecycle` and `skill-rationalization-test` (local IDs only); they use invented records and declare only `fixture.round20.rows` plus `fixture.read`.

## Reviewed and not taken

- `skills/test-driven-development/**`, `skills/testing-skills-with-subagents.md` (if present), and scenario-generation material: not copied as executable or agent-dispatch behavior; this workspace tests the JSON contract with local fakes and does not claim a real-agent pressure evaluation.
- Platform-specific instructions and `references/*-tools.md`: harness-specific, not needed for the local plugin manifest.
- `hooks/**`, `scripts/**`, plugin manifests, installers, package runtime, visual companion, telemetry-related instructions, and unrelated skills/docs/assets: excluded; they are not needed for a data-only skill lifecycle and could introduce side effects or unrelated platform dependencies.
- All other upstream paths were not imported.

No upstream script, test, hook, runtime, external service, or telemetry was executed. The full file-level decisions are limited to the two snapshots above and the explicit exclusions in this record.
