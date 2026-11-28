# Open Instinct Super launcher

This package powers the `./open-instinct-super` command at the workspace root. It is a fixture-only launcher, not a standalone distribution. Follow the [owner run guide](../../docs/OWNER-RUN-GUIDE.md) for setup on Node 22.19.0 or newer.

- `./open-instinct-super start` serves the packaged console on `127.0.0.1` only. It displays eight non-executable Round 17 skill fixtures and a read-only backtest over a built-in synthetic OHLCV fixture. Do not proxy or publish it.
- `./open-instinct-super skills search <query>` searches the built-in Round 17 and Round 19 data-only fixture catalogs; it does not install or execute a skill.
- `./open-instinct-super replay --full` checks and summarizes local journal data. See the owner guide before using it on a backup.
- `./open-instinct-super eval` replays made-up evaluation data, with no provider traffic.
- `./open-instinct-super --help` lists the remaining local commands.

The demo does not need real keys. This package is `UNLICENSED`; see its accompanying `NOTICE`.
