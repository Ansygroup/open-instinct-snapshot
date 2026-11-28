<!-- Copyright (c) the project owner -->
# @open-instinct/eval-harness

Replayable evaluation & A/B comparison harness built directly over `@open-instinct/agent-orchestra` event streams:

- **Content-Addressable Artifact Store (`ContentHashArtifactStore` + `externalizeEventArtifacts`):** Prevents event-log bloat (Round 3 risk #1) by extracting oversized strings/objects (`> maxInlineBytes`) into SHA-256 content-addressed blobs (`{ __artifactRef: "sha256:...", byteLength, preview }`) and hydrating them on demand during evaluation.
- **Replay & Scoring (`evaluateEventStream` + built-in `Checkers`):** Deterministically replays `OrchestraEvent[]` via `replayEventLog`, runs composable checkers (`completedStatus`, `outputIncludes`, `forbiddenToolNeverCalled`, `requiredToolsCalled`, `maxWallTimeMs`, `maxCostUsd`, `scratchpadMatches`), and computes `taskSuccess`, `passRate`, `wallTimeMs`, `toolCalls`, `tokens`, and `costUsd`.
- **Significance-Free A/B Comparison (`compareRunsAB`):** Compares Baseline (Arm A) vs. Candidate (Arm B) across matched episode IDs, reporting concrete deltas (`passRateDelta`, `meanLatencyDeltaMs`, `meanToolCallsDelta`, `meanCostDeltaUsd`, `wins`, `losses`, `ties`, `safetyRegressions`, and `recommendation`).
- **JSON & Markdown Reporters (`renderEvalReportJson`, `renderEvalReportMarkdown`, `renderABReportJson`, `renderABReportMarkdown`):** Clean machine-readable and human-readable reports.
