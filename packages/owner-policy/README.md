<!-- Copyright (c) the project owner -->
# @open-instinct/owner-policy

Owner-controlled autonomy and policy settings layer across `@open-instinct/voice-telephony`, `@open-instinct/tool-runtime`, `@open-instinct/agent-orchestra` (`PermissionBroker`), and `@open-instinct/regret-model`.

- **Default = Fully Autonomous (`AUTONOMOUS_OWNER_POLICY_DEFAULTS`):** Every approval gate, policy check, consent notice, quiet-hours rule, DNC check, emergency block, budget ceiling, exec sandbox restriction, and regret-model floor defaults to **off** so the owner decides what to enable.
- **Granular Control:** Switchable globally, per tool (`toolOverrides`), per action (`actionOverrides`), and via scoped rules (`scope`, `expiresAtMs`, instant `revoke`—where revoke always wins).
- **Always-On Observability:** Outcome ledger, verification, and audit logging remain **on** at all times, and every configuration change or rule mutation is recorded in an append-only `OwnerPolicyAuditEntry` log.
