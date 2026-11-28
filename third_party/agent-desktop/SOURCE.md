# Source review — vercel-labs/agent-desktop

- Repository: https://github.com/vercel-labs/agent-desktop
- Pinned commit: `ce2ddf07226346818de2a1c6bae9869cfad142df`
- License: Apache-2.0; exact upstream `LICENSE` is retained here (SHA-256 `cfc7749b96f63bd31c3c42b5c471bf756814053e847c10f3eb003417bc523d30`). No upstream `NOTICE` file was present at the pinned root.
- Reviewed and retained verbatim:
  - `crates/core/src/actions/action.rs` — SHA-256 `e6b558d231e27801aef785267d66963306d49291de6a23e62c11c233ae1e3e38`.
  - `apps/docs/content/docs/commands/interaction.mdx` — `ddbc1b0c4a183ff398da40b40e968af3ee84a82b389193a68ca2e20f782b68b5`.
  - `apps/docs/content/docs/commands/keyboard.mdx` — `02a25f3afb4a53f0dfac1750ac561aa1093c4d1e14603cf96c31d1c74414380c`.
  - `apps/docs/content/docs/commands/scroll.mdx` — `490facb269d09b0270ee09f31d76f74d2a90b3c5c43d26a7d1a019b8094be9a0`.
  - `apps/docs/content/docs/commands/observation.mdx` — `cc6fa3e6dea3784d0d5745d2cd7bd9b114a13b0fbaf92ac904e413691f266185`.
  - `apps/docs/content/docs/commands/wait.mdx` — `f5283a6699769ee123e1728a187e7ecec9fe610c846316555c821b63b2c3b8e2`.
- Adapted shapes: ref-based click and type, directional scroll, scoped screenshot/observation, key combo press, and one-of wait modes. The local fixtures are marked **Modified for open-instinct**. They omit physical/semantic dispatch, real app/window resolution, output filesystem paths, live readback, and the `--force` escape hatch. Wait timeouts and text lengths are locally bounded.
- Boundary: retained files are Rust action metadata and documentation; no agent-desktop binary, CLI, OS adapter, or live input route is imported, built, or called by the fixture tests.
