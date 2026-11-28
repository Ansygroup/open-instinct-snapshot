# Synthetic Evaluation Signal Boundary

**Modified for open-instinct.** Adapted from the local mock-provider pattern in `promptfoo/promptfoo` at commit `8304fbf1967a46b337b571c325abb10cc17565cd`; the exact upstream source snapshot is `third_party/promptfoo/examples/redteam-conversation-ended-signal/mockTargetProvider.cjs`. License: MIT, `third_party/promptfoo/LICENSE`.

This unsigned fixture uses invented rows to keep an explicit stop signal distinct from a provider error or failed assertion. It declares only `fixture.round20.rows` and `fixture.read`. It does not load Promptfoo, call a model, use a target URL or API key, or claim red-team/model behavior coverage.
