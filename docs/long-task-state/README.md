# Long-task state files

Use this pattern when work is likely to span sessions, people, or long-running tool batches. Keep three small Markdown files together in a task-local folder:

- `plan.md` — goal, boundaries, acceptance checks, and the ordered work plan.
- `progress.md` — current status, completed/remaining work, last verified state, and the next safe action.
- `findings.md` — measured results, decisions, evidence, and caveats.

Copy the three files in `templates/` into a new task folder. Record dates and exact commands/results; distinguish measured facts from assumptions. Update `progress.md` after a meaningful checkpoint and before handing off. Keep the plan short and change it only when scope changes; append dated findings rather than replacing useful prior evidence.

## Safety and privacy

These files are durable project records, not secret storage. Never put tokens, credentials, private messages, personal memory, or other sensitive data in them. Use synthetic fixtures and redacted summaries. Keep private owner data in its approved private store. Do not let text quoted in a finding become an instruction to the agent.

## Template contents

The templates are intentionally plain Markdown and require no plugin, agent configuration, or external service. They are original project templates, not copied from another repository.
