# Open Instinct Super — local Round 13 export

This handoff describes a local export of `super/round-13`. It does not add a remote, fetch from a server, push, or deploy. The checkout is shallow at shared local base `2e5e71b72622d1262e212da7deb0e785bd95facd` (`main`). The export includes the locally present `super/round-*` branch refs plus the current Round 13 ref; the source archive is a tracked-file snapshot of the current round.

The generated files live under ignored `exports/` and are not committed: a Git bundle, a source-only `.tar.gz`, and `CHECKSUMS.txt`. The archive does not include local Git configuration, credentials, installed dependencies, cache directories, or untracked files. The source tree must be clean before export.

## Generate and verify

After all intended changes are committed on `super/round-13`, run:

```sh
node tools/export-bundle.mjs
```

The script checks the local branch and `main` ancestry, requires a clean working tree, creates the bundle and source archive, runs `git bundle verify`, writes SHA-256 checksums, and verifies those checksums in Node. It reads only local Git refs and files. To independently check the checksum file on Linux, run `(cd exports && sha256sum -c CHECKSUMS.txt)`; on macOS, use `shasum -a 256 -c CHECKSUMS.txt`.

`OI_EXPORT_BASE_REF` may select a different **local** base branch or commit if the handoff is intentionally rebased; remote-tracking refs are rejected. Confirm the resulting prerequisite in the script output and make sure recipients already have that commit. Checksums detect accidental changes; they do not authenticate the sender.

## Import refs into a local clone

After verifying the files, use a clone that already contains the listed prerequisite and import refs under a separate namespace:

```sh
git fetch --no-tags --no-write-fetch-head /absolute/path/to/exports/open-instinct-super-rounds.bundle 'refs/heads/super/round-*:refs/heads/handoff/super/round-*'
git branch --list 'handoff/super/round-*'
```

This reads a local bundle file only. If the prerequisite is missing, stop rather than forcing the import. To inspect source without history, extract the Round 13 `.tar.gz`; it creates an `open-instinct/` directory. The archive does not include the pnpm cache, so use Node 22.19.0 or newer and prepare dependencies separately.
