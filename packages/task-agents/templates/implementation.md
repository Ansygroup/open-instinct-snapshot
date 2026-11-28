# Implementation Runbook — Modified for open-instinct

1. Read the approved constitution, specification, plan, todo list, and explicit scope file.
2. Process open todos in dependency order; never widen scope silently.
3. Use the local fixture manifest and owner-policy decision attached to each task.
4. Stop on a failed check, record the exact output and blocker, and do not mark work done.
5. Ask the child agent for an evidence-backed report; children report only to main and cannot spawn agents.
6. Verify required deliverables and test evidence in the outcome ledger before closing the todo.
7. Report target acceptance separately; a local fake-only run does not establish remote acceptance.
