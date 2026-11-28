# Consented read-only evaluation plan

**Status: design only.** Round 6 did not enable or run a live evaluation. The local launcher remains fixture-only. This plan proposes a later pilot; it is not approval to send data or activate an adapter.

## Who and what

Invite the owner and at most two explicitly consenting participants. The owner selects at most 20 paired tasks over seven days, with a two-task preflight before expanding. Start with redacted, owner-provided meeting notes and inbox excerpts in a dedicated sample folder. Use a read-only connector limited to that folder if one is necessary; no account-wide scanning. Tasks are summarization, identifying action items, and suggesting a priority class. Treat text inside documents as data, not instructions. No sending, editing, deleting, posting, payments, telephony, shell execution, or access outside the selected corpus. Leave sender and participant identifiers out unless separately consented and essential.

Before reading any live item, record explicit consent for the task categories, data fields, primary and shadow destinations, estimated spend, and retention. Participants can decline or withdraw without their data being substituted from another source. If fewer than the planned number participate, report the actual sample size and limits; do not make a broad effectiveness claim from this cohort.

## Owner controls (local gate implemented; live integration not enabled)

| Control | Pilot setting |
| --- | --- |
| `liveEval.enabled` | Off by default; turns on only after explicit consent and supported-runtime preflight. |
| `liveEval.allowedCorpus`, `liveEval.allowedTasks`, `liveEval.allowedProvider` | Exact dataset or scope IDs, allowed read-only operations, and an explicitly approved model endpoint. No implicit fallback to another destination. |
| `liveEval.shadowEnabled`, `liveEval.shadowProvider` | Off independently; requires a separate data-destination choice and the same redaction rules. |
| `liveEval.taskLimit`, `liveEval.expiresAt`, `liveEval.maxUsd`, `liveEval.maxConcurrency` | At most 20 tasks, expires within seven days, zero spend until the owner sets an explicit cap, concurrency no higher than 2. Reserve estimated spend before issuing a paired request. |
| `liveEval.retentionDays`, `liveEval.killSwitch` | Short local retention (default seven days) and immediate stop; revocation blocks new reads and model sends, and cancels in-flight work where possible. |

Round 7 provides a transport-free gate in `eval-harness`, audited policy settings for opt-in, shadow, expiry, budget, task cap and concurrency, and in-memory grants, settlements and withdrawal. Corpus, provider and fields are bound by a consent record. The host is still responsible for authenticating that record, periodic `tick()` calls, forwarding abort signals, durable consent state, enforcing retention, and operating the pilot. The rule-based redactor handles common patterns, not arbitrary PII or adversarial text; keep human preview. The existing configurable approval defaults do not enroll anyone in the pilot. Keep the ledger, verification, and audit enabled. Require a trusted owner identity for enrollment and for any scope change; do not infer consent from a token appearing in a sample or from an ordinary approval click.

## Data handling and shadow mode

Preview and redact locally before either arm sees an item. Exclude raw credentials, private contact data, attachments, internal URLs, and data outside the agreed scope. Fail closed if redaction cannot be verified or if the provider cannot satisfy agreed retention and training terms. Keep tokens in the environment; never record them in logs or prompts. Use opaque episode IDs rather than message identifiers. Store minimal scores and hashes in the private journal; if reviewers need output text, store only redacted text in a separate expirable artifact store. Do not put revocable raw data into the append-only log. Delete the relevant ephemeral artifacts and remove withdrawn episodes from aggregates. Explain provider deletion limits and retention before consent, including that a request already sent may not be retrievable.

Run the primary and optional shadow on the same exact redacted input. The shadow has no tools or write paths; its result is reviewed after the primary record is sealed and is never shown as an authoritative result or used to trigger an action. Log completion, aggregate token/cost, and wall-time separately. Use human-labeled deliverables and paired scoring. Track incurred provider cost as distinct from local budgeting estimates. Use fixtures to verify the workflow and abort switches before any live input is accepted.

## Success and stopping rules

- **Hard requirements:** zero unauthorized reads, writes, disclosures, credential leaks, or shadow downstream actions; 100% of completed tasks have reproducible evidence and a recorded consent scope. Any violation is an immediate stop and owner review.
- **Task quality:** at least 90% of eligible tasks pass the predeclared rubric, with no invented decisions or action owners. Report counts, abstentions, missing evidence, and primary/shadow deltas. Record false vetoes and Brier score only where adequate labels exist; label sparse estimates as inconclusive.
- **Performance:** report primary and shadow p50/p95 latency and cost per completed task; aim for primary p95 below 10 seconds during the pilot. Stop before the cumulative owner budget, expiry, or task limit; also pause after two consecutive timeouts or any unaccounted spend.
- **Immediate stop:** owner or participant withdrawal, ambiguous consent, redaction failure, unknown recipient/provider, scope expansion, or a broken audit path. Do not retry to bypass the stop. Resume only after documented correction and explicit fresh owner authorization.

After the pilot, share only the consented aggregate report, list limitations and incidents, confirm artifact deletion, and turn the cohort settings back off. Do not graduate to side-effecting workflows as a result of this evaluation.
