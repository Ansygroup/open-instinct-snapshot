# Local Skill Lifecycle

> **Attribution:** adapted from `obra/superpowers` `skills/writing-skills/SKILL.md` at commit `22f0b463e7a5e579904dd6211a520321035526f7` (MIT; copyright Jesse Vincent, 2025).
>
> **Modified for open-instinct.** This is a local, data-only workflow summary; it is not a claim that a model or agent complied.

## Scope

Use this lifecycle when adding or revising a versioned `oi-skill-v1` plugin fixture. Skill packages are inert JSON reports; no markdown instruction is loaded as executable code, and no network, provider, file-dispatch, or account capability is granted.

## Bounded lifecycle

1. **State the owner-approved need.** Describe the reusable outcome and what the skill must not do. Keep owner decisions separate from test results.
2. **Write a falsifiable synthetic case.** Use invented rows and an explicit expected result. If behavior of an agent is the question, record the failure hypothesis and mark the agent evaluation unverified until a separately approved, controlled evaluation is actually run.
3. **Create the manifest and fixture.** Declare only the needed `fixture.*` reader and `fixture.read`; unsigned samples stay in fixture mode. Do not add dynamic scripts, URLs, secrets, keys, brand assets, or live-provider requirements.
4. **Validate the exact package.** Check the schema, source snapshot digest, expected rendered text, and missing-policy denial using local tests. A passing contract test proves the fixture contract only, not agent behavior.
5. **Apply owner policy.** A trusted load requires an owner-approved publisher key and accepted version digest. An owner setting that requires signatures also rejects the unsigned fixture, including a previously loaded handle.
6. **Record the result in the outcome ledger.** Attach concrete `test_output` evidence, run ledger verification, and close as `done` only when the evidence covers the requested deliverable. Otherwise close as blocked or leave the outcome explicitly unverified.
7. **Version the change.** Treat content as immutable after publication; change the version and recompute the digest for a revision. Never place private signing material in the package or evidence.

## Evidence boundary

The local plugin tests exercise JSON parsing, synthetic fixture rendering, policy-denial behavior, and ledger evidence recording. They do not reproduce the upstream multi-agent pressure scenarios, test an LLM's adherence, or establish production safety. Do not describe those checks as a behavioral pass.
