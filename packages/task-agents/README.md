# Task-agent roles and local workflows

**Modified for open-instinct.** This package curates 16 English-first role labels from six domains. The profiles are data, not upstream prompts or executable agents. The package does not invoke an LLM or execute child work; the parent orchestrator remains responsible for execution, review, and evidence.

Every role starts with no enabled tools. Assignments are parent-only, tied to a todo, checked by owner policy, and tracked in the outcome ledger. Children report only to `main`, cannot spawn agents, and receive no implicit network, account, file-write, payment, or social-posting authority.

## API

- `listTaskAgentRoles`, `getTaskAgentRole`, and `searchTaskAgentRoles` expose the pinned, curated catalog.
- `assignCuratedRole` creates a parent-only assignment only after an explicit `task-agent/assign` owner-policy allow decision. It refuses closed todos and mismatched/closed ledger tasks.
- `createSpecKitWorkflow` plans Constitution → Specify → Plan → Tasks → Implement as local todos and parent-only task-agent records, using included templates and data-only skill fixtures. It is a plan, not an autonomous implementation engine.
- `recordTaskAgentReport` binds a child's evidence-backed report to its parent todo and outcome-ledger audit.
- `verifyAndCompleteWorkflowStage` asks the outcome ledger to verify required deliverables before closing the todo; failed verification leaves it blocked.
- `DraftOnlySocialService` keeps validated Instagram/YouTube drafts in an in-process map. Post-effect requests require a fresh exact-content owner approval; the only receiver is an in-memory fake, never a platform SDK or network client.

The role catalog is in `src/role-catalog.ts`. Adapted role summaries and MIT attribution are under `third_party/agency-agents/`; `LICENSES/AgencyAgents-MIT.txt` is included for package distribution. Spec Kit templates are local rewrites under `templates/`. See `../plugin-skills/samples/round-19-index.json` for the unsigned synthetic fixture index.
