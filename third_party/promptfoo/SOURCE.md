# Source and license record

- Repository: `promptfoo/promptfoo` (`https://github.com/promptfoo/promptfoo`)
- Pinned shallow-clone commit: `8304fbf1967a46b337b571c325abb10cc17565cd`
- License checked at that exact commit: root `LICENSE` is MIT, SHA-256 `bf813686553f451e1b833fbd827488aee49b60b189626915bf3108d10b754e44`. No closer license file exists in the selected example path. There is no root `NOTICE` in the pinned tree; the local source/disposition notice is `NOTICE`.

## Taken verbatim for provenance

- `examples/redteam-conversation-ended-signal/mockTargetProvider.cjs` → `third_party/promptfoo/examples/redteam-conversation-ended-signal/mockTargetProvider.cjs` — SHA-256 `a75ee64e30c523f34f4fcabd3c04e8e51648185e1998acb7780cfdae1d61bf4d`. This is a simple local mock provider, retained for reference only; it is not run or imported by this repository.
- Root `LICENSE` → `third_party/promptfoo/LICENSE` (also copied to `packages/plugin-skills/LICENSES/Promptfoo-MIT.txt`).

## Adapted local material

- `third_party/promptfoo/adapted/evaluation-signal-boundary.md` and `packages/plugin-skills/samples/eval-signal-boundary/1.0.0/` — **Modified for open-instinct**; fake-only rows distinguish an expected terminal signal from a test/provider error. They use `fixture.round20.rows`, require `fixture.read`, and record deterministic output checks through `OutcomeLedger`.
- The adaptation does not contain Promptfoo configuration, a provider runner, actual red-team attack prompts, model output, or a claim of model quality. Its test only exercises package text/policy shape against local fixtures.

## Reviewed and skipped files

- `examples/redteam-conversation-ended-signal/promptfooconfig.yaml` — reviewed, not copied; it configures a real hosted model for attack generation and explicitly requires an API key. Only the adjacent local mock-provider source above was selected.
- `examples/eval-errors-vs-failures/promptfooconfig.yaml`, `examples/eval-errors-vs-failures/prompts.txt`, and their `customProvider.js` dependency — reviewed as an example concept, not copied or executed; the error-vs-assertion distinction is already represented by the bounded synthetic rows, and upstream runner/config dependencies are unnecessary.
- All other Promptfoo examples, tests, plugins, provider implementations, red-team strategies, network clients, telemetry, dashboard, and runtime files — not selected or vendored. No upstream suite, installer, provider, or service was run.

The local sample is a small contract fixture, not a substitute for Promptfoo, a red-team run, a live provider evaluation, or a model behavior benchmark.
