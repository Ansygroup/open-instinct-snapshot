# Round 7 local checks

## Runtime and browser

The sandbox still has Node 20.20.2, below the required Node 22.19.0. The local checks here are fixture evidence only. On Node 22.19+ with dependencies available locally, run `node tools/check-round-6.mjs` for the package-by-package build and test gate (it also checks the current benchmark and docs outputs).

No headless browser or Playwright package/browser cache was available in the sandbox. Nothing was installed from the network and there are no browser screenshots. The package-scoped DOM shim test exercises mounting, events, updates, and teardown without a browser; separate tests exercise the packaged fixture server over loopback.

For a real browser smoke check, build the packages on supported Node and run `node tools/check-console-browser.mjs` with a preinstalled Playwright and Chromium. If needed, set `OI_PLAYWRIGHT_MODULE` to a local Playwright module file URL, or `OI_CHROMIUM_EXECUTABLE` to a local Chromium binary. The script uses a fresh temporary journal and an ephemeral loopback server, blocks non-loopback page requests, and saves fixture-only screenshots under `docs/screens/`. It does not provision a browser.

## Journal recovery drill

With `outcome-ledger` built, run `node tools/recovery-drill.mjs`. It uses only temporary directories: fast replay skips a deliberately damaged older snapshot, full replay rejects that checksum failure, a torn committed tail is refused, and a separate full-verified copy restores the pending wake and accepts a new append. The source fixture remains unchanged; the drill never opens an owner journal.

For a real journal, stop all writers, preserve the damaged directory unchanged, and restore from a trusted backup into a separate directory. Run `replay --full` on the copy with `OI_SUPER_STATE_DIR` pointed there before making it active. Full replay checks every committed segment and every stored snapshot; hashes detect accidental corruption but do not authenticate a local writer. An uncommitted `.pending-*` file is not a committed record. Remove `.journal-writer` only after confirming that no writer can still be alive. The sequence-bound v3 format detects moved and duplicated segments; older compatible formats do not have the same protection. Fast snapshot replay validates the newest checkpoint and tail, not older prefix contents. Local disk behavior in this fixture does not prove power-loss behavior on the owner's filesystem.
