# Round 6 local checks

## Supported runtime

The offline sandbox search found only Node **20.20.2** (`node` and `nodejs` resolve to the same binary). There is no available Node **22.19.0 or newer**. The search checked PATH, common nvm/fnm/Volta and alternate binary locations, and local Node/cache directories. Corepack is present but manages package managers, not a second Node runtime. No installation or network lookup was attempted. Supported-runtime suites were **not run** here.

On the owner's machine, select Node 22.19.0 or newer, provision pnpm and the dependencies, then run the following commands separately from the workspace:

```sh
node tools/check-node.mjs --strict
pnpm install --offline --frozen-lockfile --ignore-scripts
node tools/check-round-6.mjs
```

The last command enforces the root version requirement, then builds and tests one package at a time with a 90-second limit per command. It also checks architecture, benchmarks, and generated docs links. `node tools/check-node.mjs` without `--strict` is informational. The CI-style script deliberately stopped at the version gate in this sandbox; any subsequent local measurements are on Node 20.20.2, not supported-runtime validation.

## Sandbox fixture results (Node 20.20.2)

The sequential package runs passed **108 tests** across 11 packages. The benchmark gate passed all **23** metrics and the architecture checker found no violations across **31** packages. See [the roadmap](./SUPER-ROADMAP.md) for package counts and the benchmark snapshot. The synthetic crash tests use a fake clock and a child process killed at explicit persistence boundaries. Socket tests bind an ephemeral `127.0.0.1` address and do not contact a provider.

Generate the offline site with `node tools/build-docs-site.mjs`, then run `node tools/build-docs-site.mjs --check` separately to validate local links and detect stale generated output. Open `docs/site/index.html` in a browser. The locale switcher changes navigation only.

## Round 12 supported-runtime update

The earlier sandbox limitation above was resolved for Round 12: official Node **22.19.0** was downloaded and checksum-verified under `/tmp/node22` without root access. The owner gate and full workspace suite now have supported-runtime results. See [Round 12 Node 22 validation](./RUN-ON-NODE22.md) for the exact install method and aggregate counts.
