# Source review — trycua/cua

- Repository: https://github.com/trycua/cua
- Pinned commit: `5723626d5c86fa41d39e0be9ed6e122a0d8ed6e8`
- License: MIT; exact upstream `LICENSE.md` is retained here (SHA-256 `c0779290c1d4783169aa3dbfb55feb505e563ef8a004bbf55298ceffcfbda8d9`).
- Selected source: `libs/cua-driver/contract/manifest.json`, retained verbatim as `contract/manifest.json` (SHA-256 `3a12c133d0df03a708af332c4fabb8168a1650c2679efaa7525606faa42fb7d2`).
- Adapted shapes: `click`; `type_text`; `scroll`; `get_desktop_state` as a screenshot/observation shape; and `press_key` as a key shape. The local JSON fixtures are marked **Modified for open-instinct** and strip runtime delivery, session state, output paths, platform behavior, and unrelated fields. They only record synthetic example arguments in a test fake.
- Explicit skip: this manifest has no dedicated `wait` tool. No CUA wait definition was invented; wait shapes are adapted from the other reviewed repositories.
- Boundary: the contract manifest is schema metadata, not a driver. No CUA runtime, remote computer, physical input, screenshot capture, network call, or user data is used or included in the local fixture runner.
