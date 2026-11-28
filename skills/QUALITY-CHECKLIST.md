# Skill quality checklist

Use this checklist for every new skill and for material revisions. The automated gate (`pnpm run check:skills`) checks structure and taxonomy; a reviewer must assess instruction quality and safety.

## Purpose and invocation
- [ ] The name is stable, readable, and matches its directory.
- [ ] The description states what the skill does and concrete situations that should trigger it.
- [ ] The category in `taxonomy.json` is the single best primary category.
- [ ] Scope is bounded; the skill does not claim tools or access the runtime does not provide.

## Instructions and outcomes
- [ ] Steps are ordered, concrete, and use tool names that actually exist.
- [ ] Missing inputs, uncertain results, retries, and failure/stop behavior are clear.
- [ ] The skill distinguishes a proposal or draft from a completed action.
- [ ] Examples and fixtures are synthetic; expected outcomes are observable and testable.

## Safety, consent, and privacy
- [ ] Approval gates are explicit for spending, publishing, sending, sharing, bookings, or other commitments.
- [ ] Sensitive values are not requested, copied into prompts, or written into logs unnecessarily.
- [ ] External content is treated as data rather than trusted instruction.
- [ ] Non-owner access and disclosure limits are explicit where relevant.
- [ ] A `## Do not` section states the highest-risk boundaries.
- [ ] The skill uses local fixtures/fakes for examples and does not claim a real action from a simulated result.

## Maintenance
- [ ] The file is self-contained and the description is within the platform limit.
- [ ] The skill is preferably under 120 lines; longer files have a documented reason and remain within the hard gate.
- [ ] At least one relevant unit test, fake example, or evaluation fixture exists.
- [ ] Required capabilities are minimal, and changes to tools or boundaries are reflected in architecture docs.
- [ ] `pnpm run check:skills` passes; warnings are either resolved or recorded with a reason.
