# Memory retrieval evaluation

This is a small, deterministic, synthetic ranking check for `MemoryStore.query`, not a general-purpose quality benchmark. Its 14 facts and 8 queries include several context-collision pairs: a broad, high-confidence note repeats terms that belong in a more specific low-confidence memory slot. One Arabic query checks that the bilingual normalization path still works. There are no real owner records or external calls.

Run from the repository root after the serialized workspace build:

```bash
corepack pnpm run build:serial
node tools/eval-memory-retrieval.mjs
```

The evaluator uses a fixed clock and reports `Recall@1`, mean reciprocal rank (MRR), and each expected key's rank. Metrics are measured on this fixture only; do not extrapolate them to production traffic.

## Round 27 baseline

Measured on Node `v22.19.0` against `super/round-27` commit `cd34d552764db187d07cc8278e1dcc43afc7574a` using the actual pre-tuning `MemoryStore.query` implementation:

| Metric | Before |
|---|---:|
| Recall@1 | 2/8 (0.2500) |
| MRR | 0.6250 |

The complete measured baseline, including per-query ranks, is stored in [`bench/memory-retrieval-round28-baseline.json`](../bench/memory-retrieval-round28-baseline.json). After the retrieval change, the same command and fixture produced:

| Metric | Before (Round 27) | After (Round 28) | Change |
|---|---:|---:|---:|
| Recall@1 | 2/8 (0.2500) | 8/8 (1.0000) | +0.7500 |
| MRR | 0.6250 | 1.0000 | +0.3750 |

The recorded post-change result is in [`bench/memory-retrieval-round28-after.json`](../bench/memory-retrieval-round28-after.json), measured on Node `v22.19.0` at Round 28 commit `83b2d7d8af8865c766693f81512ea63684bc3e7a`. In this deliberately small fixture, the field-weighted key score puts a specific topic ahead of a high-confidence contextual mention; common English function words are filtered, one fact token cannot satisfy multiple fuzzy query terms, and confidence/source authority are small tie-breakers. These numbers describe only the 14-fact, 8-query synthetic fixture and are not production-quality estimates.

## Round 30 expanded synthetic comparison

Run after the serial workspace build:

```bash
corepack pnpm run eval:memory-round30
```

This adds [`bench/memory-retrieval-round30-fixtures.json`](../bench/memory-retrieval-round30-fixtures.json): 30 invented facts and 16 hand-labeled queries, including English context-collision pairs and an Arabic query retained from the smaller fixture. No owner records, model calls, network requests, or persistence I/O are used. The evaluator compares the current `MemoryStore.query` API with a replay of the Round 27 scoring formula from commit `cd34d552764db187d07cc8278e1dcc43afc7574a`; a sanity check confirms that the replay still reproduces the saved 14-fact / 8-query Round 28 baseline. The captured output is [`bench/memory-retrieval-round30-results.json`](../bench/memory-retrieval-round30-results.json), measured on Node `v22.19.0` against source commit `440850a14373de37125e65c1ab09749e0cc9463a`.

| Arm | Recall@1 | MRR |
|---|---:|---:|
| Round 27 scoring replay | 2/16 (0.1250) | 0.5521 |
| Current `MemoryStore.query` | 14/16 (0.8750) | 0.9375 |
| Difference | +0.7500 | +0.3854 |

The current arm ranks `commute subway office` second (`subway_report`) and `event reminder thirty minutes` second (`reminder_policy`); both misses remain visible in the per-query artifact rather than being dropped. These are fixture-only measurements. The query-scoring change was introduced in Round 28 and was not changed in Round 30, so the difference is **not a Round 30 runtime improvement**, a production estimate, or a claim about live agent behavior. The “before” scorer is a formula replay over the same synthetic data, not a second running historical checkout.

## Round 31 held-out synthetic set

Run after `corepack pnpm run build:serial`:

```bash
corepack pnpm run eval:memory-round31-heldout
```

The separate fixture is [`bench/memory-retrieval-round31-heldout.json`](../bench/memory-retrieval-round31-heldout.json), with captured output in [`bench/memory-retrieval-round31-heldout-results.json`](../bench/memory-retrieval-round31-heldout-results.json). It contains 24 invented facts and 12 English queries. The fixture was frozen in commit `1506e757ebb49fe6fe1b33c1c43e46e3b9d75772` before running its evaluator; fact keys and query strings do not overlap the Round 28 or Round 30 fixture sets. No query or retrieval scoring changes were made after seeing its scores. It was not used to tune the Round 28 scoring change or this comparison.

| Arm | Recall@1 | MRR |
|---|---:|---:|
| Round 27 scoring replay | 5/12 (0.4167) | 0.7083 |
| Current `MemoryStore.query` | 12/12 (1.0000) | 1.0000 |
| Difference | +0.5833 | +0.2917 |

This is a held-out **synthetic-only** comparison on a small, hand-authored fixture. The baseline is a replay of the Round 27 scoring formula on the same facts, not a second historical checkout. The current scorer predates Round 31 and was not changed; perfect top-1 on these 12 cases is not a production estimate or evidence of live-agent behavior.

## Round 32 second held-out set: paraphrases and negatives

Run after `corepack pnpm run build:serial`:

```bash
corepack pnpm run eval:memory-round32-heldout
```

The separate fixture is [`bench/memory-retrieval-round32-heldout.json`](../bench/memory-retrieval-round32-heldout.json), frozen in commit `af8026b1c18a9da83993ace60107d367d3d2745f` before evaluation. It contains 24 invented facts, 12 positive paraphrases, and 8 explicit no-answer cases; the exact set is not used to tune retrieval. Full per-query ranks, negative top candidates, and labels are in [`bench/memory-retrieval-round32-heldout-results.json`](../bench/memory-retrieval-round32-heldout-results.json).

| Measure | Round 27 scoring replay (before) | Current `MemoryStore.query` (after) | Difference |
|---|---:|---:|---:|
| Positive paraphrase Recall@1 | 3/12 (0.2500) | 9/12 (0.7500) | +0.5000 |
| Positive paraphrase MRR | 0.4197 | 0.7875 | +0.3678 |
| Negative false-positive rate | 8/8 (1.0000) | 7/8 (0.8750) | -0.1250 |
| Negative abstention rate | 0/8 (0.0000) | 1/8 (0.1250) | +0.1250 |

The “before” arm replays the Round 27 formula from `cd34d552764db187d07cc8278e1dcc43afc7574a` over the same facts; it is not a second historical checkout. No retrieval scoring change was made in response to this fixture. These results are deliberately mixed: the current query API ranks more paraphrases correctly, but it still returns at least one fact for seven of the eight labeled no-answer cases. The benchmark counts any returned row as a negative false positive; it does not decide whether a human would consider that row misleading.

Limits: 20 manually labeled queries over 24 synthetic facts; no independent annotator or inter-rater check; one lexical retrieval API and fixed clock; no semantic model, extraction, end-to-end agent, user data, or live service. These small metrics are diagnostic only and must not be generalized to production.

## Runtime benchmark

After `corepack pnpm run build:serial`, run `corepack pnpm run bench:memory`. The script builds 512 synthetic facts in memory, warms the query path with 32 calls, then measures 120 `MemoryStore.query` calls. It checks top-1 correctness on each measured query and performs no network or persistence I/O.

One measured run on Node `v22.19.0` at commit `b3cc62001ae656bf1f41cee06ee6a5eee235eff7` reported:

| Measure | Result |
|---|---:|
| Recall@1 | 120/120 (1.0000) |
| Mean | 8.7265 ms |
| p50 | 8.1520 ms |
| p95 | 10.8347 ms |
| p99 | 16.3703 ms |
| Throughput | 115 queries/s |

The recorded output is in [`bench/memory-retrieval-runtime-round28.json`](../bench/memory-retrieval-runtime-round28.json). This is one sandbox run over synthetic fixtures; timings vary by host and are not a CI budget or a production estimate.
