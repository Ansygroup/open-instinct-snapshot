# Round 37 analysis: retrieval abstention

**Date:** 2026-11-27 (Africa/Cairo)

**Protocol:** Frozen Round 36 split, SHA-256 `17a19ca0b069d5f44909e6c441c067511861f15018d0db1e350dad0a3071c985`. Each half contains 30 positive and 16 negative queries across the Round 32, 34 and 35 fixtures. Scores below are `MemoryStore.query` combined-score units, not probabilities; margins are top score minus runner-up. Quartiles are omitted; each cell reports min / median / max.

## Why score plus margin did not generalize

The tuning grid selected `minTopScore=0.1` and `minScoreMargin=0.005` after considering 165 pairs. On tuning, positive Recall@1 stayed at 28/30 while negative abstentions rose from 1/16 to 3/16. The per-fixture distributions show why this small gain is fragile: negatives can have strong scores and wide margins, while positives can have comparatively weak scores or close runners-up. For example, in Round 32 tuning, every negative top score (0.4020–0.5828) exceeded every positive top score (0.1212–0.3487). A low global cutoff therefore cannot be interpreted as confidence that the top result is relevant.

| Split | Fixture | n (+/−) | Positive top score | Negative top score | Positive margin | Negative margin |
|---|---:|---:|---:|---:|---:|---:|
| Tuning | Round 32 | 6 / 4 | 0.1212 / 0.2076 / 0.3487 | 0.4020 / 0.4640 / 0.5828 | 0.0086 / 0.0519 / 0.0891 | 0.0692 / 0.1201 / 0.1973 |
| Tuning | Round 34 | 12 / 6 | 0.1876 / 0.4660 / 0.8026 | 0.0000 / 0.1626 / 0.6377 | 0.0664 / 0.4202 / 0.6614 | 0.0000 / 0.1269 / 0.4249 |
| Tuning | Round 35 | 12 / 6 | 0.1949 / 0.4246 / 0.5854 | 0.3904 / 0.5079 / 0.6965 | 0.0151 / 0.1246 / 0.3254 | 0.0000 / 0.2180 / 0.6965 |
| Validation | Round 32 | 6 / 4 | 0.1130 / 0.1794 / 0.2344 | 0.0000 / 0.2895 / 0.6380 | 0.0121 / 0.0321 / 0.0953 | 0.0000 / 0.0629 / 0.1560 |
| Validation | Round 34 | 12 / 6 | 0.0878 / 0.3263 / 0.8355 | 0.1626 / 0.3733 / 0.4812 | 0.0000 / 0.2064 / 0.6727 | 0.0089 / 0.1642 / 0.4377 |
| Validation | Round 35 | 12 / 6 | 0.2153 / 0.3234 / 0.5814 | 0.2968 / 0.4525 / 0.6790 | 0.0121 / 0.1129 / 0.4596 | 0.0758 / 0.2740 / 0.4826 |

The selected gate was applied once to the untouched validation half. Positive Recall@1 fell from 27/30 (0.9000) to 26/30 (0.8667), while negative abstentions stayed at 1/16 (0.0625). It lost one positive hit and produced no negative-abstention gain, so the gate was rejected. No retrieval code or config change was shipped.

## Different signal considered, not shipped

I evaluated `keyTermCoverage`: the fraction of unique canonical query tokens matched by the baseline top fact key. Thresholds were selected only on tuning. No threshold that preserved positive Recall@1 improved negative abstention; the tuning selection was the zero-threshold no-op. The single validation evaluation at that selected threshold likewise left positive Recall@1 at 27/30 and negative abstentions at 1/16. This signal was rejected as well; it remains analysis-only.

## Limits and evidence

All queries and facts are synthetic and manually authored; the halves share the fixtures' fact banks, so they are not independent samples. These distributions explain behavior on the checked-in fixtures only, not production calibration or owner-memory performance. No validation result was used to select either threshold. Detailed machine-readable results are in `bench/memory-retrieval-round36-tuning-results.json`, `bench/memory-retrieval-round36-validation-results.json`, `bench/memory-retrieval-round37-lexical-tuning-results.json`, and `bench/memory-retrieval-round37-lexical-validation-results.json`.
