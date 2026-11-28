# Round 8 final handoff

Round 8 is cleanup only, based on accepted Round 7 (`bea1ff7`). Start with the [owner run guide](OWNER-RUN-GUIDE.md) or the [plain-English overview](OVERVIEW.md). The source tree and branch history are distributed separately; see `EXPORT-README.md` and `CHECKSUMS.txt` alongside the export files.

| Round 8 work | Commit |
| --- | --- |
| Owner run guide | `77da178` |
| Super-only addition to the root README | `21a9f29` |
| Internal cleanup, package documentation and generated docs | `3e56b2c` |
| Export and local import instructions | `80612cf` |
| This handoff record | Final `super/round-8` commit in the bundle |

**Round 8 evidence.** On Node 20.20.2, package builds and TypeScript checks passed for the three packages changed. Their test counts were `language-ux` 174, `memory-evolve` 41 and `super-cli` 2: 217 tests. All 17 Super-added packages have a README, NOTICE and `UNLICENSED` manifest. The architecture guard passed all 8 rules; the docs check validated 17 pages and 110 local links. The recovery drill passed against a temporary journal copy. The accepted Round 7 result of 341 tests and 30 benchmark rules is previous evidence, not a Round 8 rerun.

**Still open.** The strict gate stopped at the Node version check. A supported Node 22.19.0-or-newer run, a real browser check, and recovery verification on the owner's filesystem are still outstanding. Nothing ran live. The demo uses made-up inputs, connects only over loopback, and should not be published or proxied. No remote was used or added and nothing was pushed or deployed.
