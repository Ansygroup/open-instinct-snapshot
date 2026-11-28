# Synthetic Skill Failure-Hypothesis Review

> **Attribution:** adapted from `obra/superpowers` `skills/writing-skills/references/bulletproofing.md` at commit `22f0b463e7a5e579904dd6211a520321035526f7` (MIT; copyright Jesse Vincent, 2025).
>
> **Modified for open-instinct.** Examples below are invented fixture data; no agent is prompted or simulated.

## Local-only review

- Name one observable failure hypothesis before changing the fixture.
- Phrase the expected outcome so a synthetic test can check it; do not treat an example scenario as observed evidence.
- Consider whether the wording has an ambiguity or loophole, then add a counterexample row if it can be expressed without executable instructions.
- Preserve uncertainty: a fixture test can validate its exact data shape, not prove that an agent will comply under pressure.
- Link measured test output to the local outcome ledger. Mark a real-agent evaluation **unverified** unless it was separately approved and actually performed.

## Out of scope

No live provider, subagent dispatch, web page, account, tool execution, or external telemetry is part of this review. Any such evaluation would need separate owner approval and its own evidence record.
