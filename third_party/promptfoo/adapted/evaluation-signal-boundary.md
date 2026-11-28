# Synthetic Evaluation Signal Boundary

> **Attribution:** adapted from the local mock-provider pattern in `promptfoo/promptfoo` at commit `8304fbf1967a46b337b571c325abb10cc17565cd` (MIT); source snapshot: `examples/redteam-conversation-ended-signal/mockTargetProvider.cjs`.
>
> **Modified for open-instinct.** This local fake-only fixture does not run Promptfoo or call any model/provider.

## Boundary

- An explicit terminal signal is a synthetic expected result; it is not the same thing as a provider exception or an assertion failure.
- Preserve the observed output, terminal state, and failure classification as separate fixture fields.
- A missing response without an explicit terminal signal must not be relabeled as a successful stop.
- Evaluate only fixed invented rows with the local fixture runner. Record the checks as `test_output` evidence in the outcome ledger.
- Do not use live models, target URLs, provider credentials, telemetry, or attacker-facing real data in this sample.
