# Round 14 local checks

## Part 0: bounded TypeScript diagnostic

On Node 22.19.0 with TypeScript 5.9.3, each of the 34 workspace package configurations was checked independently with `tsc --noEmit -p <package>/tsconfig.json`, a 180-second timeout, and a 512 MiB V8 old-space cap. Thirty-three packages passed. `@open-instinct/apps` exited 134 after 15.6 seconds with V8's `Ineffective mark-compacts near heap limit` / `JavaScript heap out of memory` fatal error; sampled peak RSS was 630,768 KiB.

A bounded follow-up reran `apps` and `core` with a 640 MiB V8 old-space cap. Both passed (`apps`: 8.3 seconds, sampled peak RSS 693,264 KiB; `core`: 8.6 seconds, sampled peak RSS 620,500 KiB). Therefore all 34 package checks passed individually across the two bounded runs; this is not a whole-workspace `pnpm run typecheck` result.

The earlier whole-workspace attempts exited 137 while checking `apps` and `core`. Kernel logs contain system-wide OOM-killer records at 19:02 and 19:07 on 2026-11-27, each killing a Node process with roughly 558–603 MiB anonymous RSS. The recorded processes cannot be conclusively matched to the earlier typecheck PIDs because those PIDs were not retained, but this is strong evidence that host memory pressure caused the SIGKILLs. The per-package heap-limit failure at 512 MiB is independently confirmed; raising that package's cap to 640 MiB allowed it to finish. The memory cgroup counters were not readable in this environment.

The one pending `@open-instinct/inkbox` test is `persists admission when directory fsync is unavailable on Windows` (`packages/inkbox/test/inbox.test.ts`). It is guarded by `it.skipIf(process.platform !== "win32")`, so it is intentionally pending on this Linux host, not a failure.

Detailed per-package logs and the diagnostic summary were written under `/tmp/round14-tsc-*.log` and `/tmp/round14-typecheck-summary.txt`; they are local diagnostic artifacts, not repository deliverables.

Further Round 14 validation will be appended below as implementation and final gates are completed.
