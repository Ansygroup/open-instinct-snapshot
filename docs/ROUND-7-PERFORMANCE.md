# Round 7 fixture performance

Measured locally on Node v20.20.2, not the supported Node 22 runtime. These are single-run fixture snapshots, not production latencies or statistically established speedups. File reads benefit from the local filesystem cache. Run `node tools/check-bench.mjs`, `node tools/profile-hotpaths.mjs`, and `node --expose-gc tools/check-event-memory.mjs` after the package builds.

## Five hottest workloads from Round 6

Mean and p95 are in milliseconds; each pair in parentheses is the percentage of its corresponding configured limit. The 20%-of-limit profiling trigger is different from the benchmark gate, which allows 20% *over* each configured ceiling. These five rules do not set a p99 limit.

| Workload | Limits mean / p95 | Round 6 mean / p95 (share) | Round 7 before (share) | Round 7 after (share) |
| --- | ---: | ---: | ---: | ---: |
| Ledger journal replay | 3 / 8 | 0.7778 / 1.4496 (25.93% / 18.12%) | 0.3374 / 0.4174 (11.25% / 5.22%) | 0.2952 / 0.3407 (9.84% / 4.26%) |
| Perf parallel tools, 8 calls, 4 slots | 2.5 / 6 | 0.3534 / 0.4442 (14.14% / 7.40%) | 0.3535 / 0.4195 (14.14% / 6.99%) | 0.2925 / 0.3963 (11.70% / 6.60%) |
| Ledger snapshot plus 5 | 2 / 5 | 0.2560 / 0.3376 (12.80% / 6.75%) | 0.2150 / 0.2183 (10.75% / 4.37%) | 0.1611 / 0.1989 (8.05% / 3.98%) |
| Console refresh, 20 agents | 1 / 3 | 0.2069 / 0.2820 (20.69% / 9.40%) | 0.1701 / 0.2593 (17.01% / 8.64%) | 0.0441 / 0.0753 (4.41% / 2.51%) |
| Perf stream backpressure, 256 tokens | 3 / 6 | 0.2059 / 0.3999 (6.86% / 6.67%) | 0.2287 / 0.7094 (7.62% / 11.82%) | 0.2079 / 0.2121 (6.93% / 3.54%) |

Only journal replay and console refresh crossed 20% in the Round 6 snapshot. Neither the fresh baseline nor the final capture crossed it. In another post-edit trial, journal replay reached 0.9416 ms mean (31.39%), so a single run does not establish that it will stay under 20%; that trial still passed the configured gate.

Node CPU samples (separate 350 ms windows): journal replay `readFileUtf8` 411/562 before, 392/545 after; snapshot plus tail `readdir` 136/552 before, 77/549 after. Replay now lists the directory once and reuses the segment path prefix, without skipping integrity checks. Parallel tools spent 216/511 samples in `DOMException` before; after reusing the normal-settlement cancellation reason that constructor was no longer in the top four. Console refresh spent 53/442 samples parsing JSON before; after switching unchanged polls to authenticated conditional GETs, JSON parsing was no longer in the top four. The console benchmark measures repeat polling with unchanged data, not first render or a changed response. Stream iterator `next` was 52/478 samples before and 44/559 after; much of that profile was in the fixture, and stream code was not changed.

## Fake fan-out

Eight fake jobs with 50 ms simulated work each. The fixture checks success, ordered results and elapsed fake time; worker counts are concurrency slots, not threads. Real host timings are per batch including fixture setup, 60 samples per worker count.

| Workers | Fake elapsed (ms) | Host mean / p95 (ms) |
| ---: | ---: | ---: |
| 1 | 400 | 0.3570 / 0.9695 |
| 2 | 200 | 0.3471 / 1.6214 |
| 4 | 100 | 0.1937 / 0.3885 |
| 8 | 50 | 0.1524 / 0.1998 |

## Long event log

Retained JavaScript heap above the pre-log baseline, after a projection and forced collections: 1,708,616 bytes at 10,000 events (170.9/event), 3,206,200 at 20,000 (160.3/event), and 6,877,104 at 40,000 (171.9/event). After dropping the log, retained heap above the baseline was reported as 0 bytes (negative differences are clamped to zero). This checks the growth of one small synthetic event shape, not transient peaks, RSS, or all payload sizes. The log retains every event; an indefinitely running host still needs a retention policy.

## Final budget run by package

All 30 rules passed. Entries report mean / p95 in ms. Packages omitted from this table had no workload in this benchmark suite.

| Package | Workloads (mean / p95) |
| --- | --- |
| `perf` | TTL hit 0.0015 / 0.0018; parallel tools, stream and fan-out above |
| `language-ux` | Detect language 0.0544 / 0.0907; parse verdict 0.0101 / 0.0192 |
| `agent-orchestra` | Replay 200 events 0.1210 / 0.1963; message admission 0.0010 / 0.0021 |
| `owner-policy` | Evaluate 20 rules 0.0023 / 0.0031 |
| `outcome-ledger` | Verify and close 0.0280 / 0.0380; wake 0.0530 / 0.0856; receipt replay 0.0087 / 0.0138; append 0.0511 / 0.1019; journal and snapshot replay above |
| `regret-model` | Predict 0.0107 / 0.0139; calibrate 0.1740 / 0.2402 |
| `skill-lab` | Compare 10 pairs 0.1586 / 0.1996 |
| `api-mcp` | List 20 tools 0.0420 / 0.0695; owner challenge/decision 0.0473 / 0.0786 |
| `web-console` | Render 20 agents 0.0242 / 0.0265; refresh above |
| `http-adapters` | Parse 24 SSE deltas 0.1569 / 0.2181 |
| `eval-harness` | Shadow pair 0.1240 / 0.1748; redact 0.0331 / 0.0415 |
| `plugin-skills` | Fixture load 0.2323 / 0.2939; signature payload 0.0136 / 0.0162 (payload construction, not Ed25519 verification) |
