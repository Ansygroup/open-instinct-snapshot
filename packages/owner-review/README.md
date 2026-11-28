# Owner-scoped local security review

**Modified for open-instinct.** `reviewOwnerScopedPaths` reads only the explicit repository-relative files in an owner scope file. Each read requires a matching `owner-path-review/read` allow rule. It reports a severity, rule-specific evidence summary, and a suggested fix; raw source lines and literals are suppressed, and the outcome-ledger entry records only path names and counts. Its current SQL-template-interpolation check is deliberately narrow: it is not a complete security assessment and does not establish that an input is attacker-controlled.

The package has no network client, telemetry, credential input, or execution of reviewed files. The intentionally weak query fixture is under `fixtures/security-review/` and is used only by tests. The companion `security-review` plugin manifest remains a data-only `oi-skill-v1` sample in `packages/plugin-skills`.
