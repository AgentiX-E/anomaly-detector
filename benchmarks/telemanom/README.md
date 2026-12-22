# Telemanom-Style Point-Level Report (SMAP / MSL / SMD / PSM / SWaT)

Evaluation-only companion to the TSB-AD-M harness
([`benchmarks/tsb-ad-m/`](../tsb-ad-m/README.md)). It reuses the per-row
`[score, percentile]` streams written by `benchmarks/tsb-ad-m/run.mjs` and
reports the Hundman et al. (KDD 2018, *Detecting Spacecraft Anomalies Using
LSTMs and Nonparametric Dynamic Thresholding*) point-level metrics for the
five families that share the telemanom-style evaluation convention:
`SMAP` (25 series), `MSL` (14 series), `SMD` (20 series), `PSM` (1 series)
and `SWaT` (2 series), 62 series in total.

No detector code is duplicated and no labels are ever seen during streaming:
the script only post-processes the strictly causal score streams produced by
the production detector on the TSB-AD-M evaluation split.

## Requirements

Same as the TSB-AD-M harness:

- Output directory produced by `benchmarks/tsb-ad-m/run.mjs` (one
  `<stem>.f64` file per series containing interleaved little-endian Float64
  `[score, percentile]` pairs).
- Extracted TSB-AD-M dataset directory and `TSB-AD-M-Eva.csv` file list.
- Python 3 with `numpy` and `pandas`.

## Protocol

For each series of a target family:

1. Read the CSV with `pandas.read_csv(...).dropna()`, exactly like the
   official TSB-AD-M runners, so row indices match the score stream. Assert
   `len(scores) == len(labels)`.
2. Select the field: `--field score` uses the unbounded causal fused score,
   `--field percentile` uses the causal calibrated percentile.
3. `best_f1`: exact sweep over every unique score threshold. Points are
   visited in descending score order and equal-score groups are added
   together before a threshold is evaluated (matching the strict
   `score >= threshold` prediction rule), so no threshold boundary is missed
   and no floating-point tie is split arbitrarily. At the maximizing
   threshold, `best_precision` and `best_recall` are recorded.
4. `pa_f1`: exact point-adjusted best F1 over the same sweep. A contiguous
   labeled anomaly range (maximal run of `Label == 1`) is credited in full
   the first time any point inside it enters the predicted set
   (`tp_pa += range_length` once per range); precision is
   `tp_pa / (tp_pa + fp)` and recall is `tp_pa / positive`.
5. Family and overall values are macro-averages over series (each series is
   evaluated with its own best threshold, mirroring the telemanom per-channel
   threshold convention).

This mirrors the telemanom reporting protocol while keeping the score
strictly online and training-free. Note that point-adjusted F1 is known to
inflate apparent performance (Kim et al., AAAI 2022; Liu & Paparrizos, NeurIPS
2024), which is why both `best_f1` and `pa_f1` are reported side by side and
the primary leaderboard metrics remain TSB-AD VUS-PR.

## Run

```bash
python3 benchmarks/telemanom/evaluate.py \
  --scores /tmp/tsb-ad-m-results \
  --data-dir /path/to/TSB-AD/Datasets/TSB-AD-M \
  --file-list /path/to/TSB-AD/Datasets/File_List/TSB-AD-M-Eva.csv \
  --field score \
  --out /tmp/telemanom-score.json \
  --csv /tmp/telemanom-score.csv

python3 benchmarks/telemanom/evaluate.py \
  --scores /tmp/tsb-ad-m-results \
  --data-dir /path/to/TSB-AD/Datasets/TSB-AD-M \
  --file-list /path/to/TSB-AD/Datasets/File_List/TSB-AD-M-Eva.csv \
  --field percentile \
  --out /tmp/telemanom-percentile.json \
  --csv /tmp/telemanom-percentile.csv
```

Optional flags: `--families SMAP,MSL,SMD,PSM,SWaT` (subset of families) and
`--out` / `--csv` (summary JSON and per-series CSV; stdout always prints the
summary JSON).

## Results (current checkpoint: TSB-AD-M raw VUS-PR 0.5661, percentile VUS-PR 0.5536)

Raw causal score (`--field score`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.6520 | 0.7135 | 0.6817 | 0.9777 |
| PSM | 1 | 0.2317 | 0.1482 | 0.5310 | 0.9029 |
| SMAP | 25 | 0.6654 | 0.7479 | 0.6553 | 0.9675 |
| SMD | 20 | 0.5273 | 0.5305 | 0.6240 | 0.9015 |
| SWaT | 2 | 0.2889 | 0.1926 | 0.7589 | 0.8348 |
| **All** | **62** | **0.5987** | **0.6424** | **0.6525** | **0.9432** |

Calibrated causal percentile (`--field percentile`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.6490 | 0.7211 | 0.6775 | 0.9835 |
| PSM | 1 | 0.3016 | 0.2173 | 0.4929 | 0.9131 |
| SMAP | 25 | 0.6937 | 0.7993 | 0.6657 | 0.9605 |
| SMD | 20 | 0.5157 | 0.5889 | 0.5643 | 0.9047 |
| SWaT | 2 | 0.3066 | 0.1998 | 0.7977 | 0.8387 |
| **All** | **62** | **0.6074** | **0.6850** | **0.6371** | **0.9430** |

Iteration 30 (dimension-score fusion `maxWeight = 0.35`,
`docs/BENCHMARK.md` §4.36) raises raw best F1 0.5966 -> 0.5987 (+0.0021;
SMAP 0.6584 -> 0.6654, MSL 0.6494 -> 0.6520, PSM 0.2232 -> 0.2317, SWaT
0.2855 -> 0.2889; SMD 0.5322 -> 0.5273), raw recall 0.6146 -> 0.6525 with
precision 0.6606 -> 0.6424 and PA-F1 0.9566 -> 0.9432, and percentile best
F1 0.5921 -> 0.6074 (+0.0153; MSL 0.6346 -> 0.6490, SMAP 0.6932 -> 0.6937,
SMD 0.4799 -> 0.5157, PSM 0.2926 -> 0.3016, SWaT 0.3021 -> 0.3066), precision
0.6545 -> 0.6850, recall 0.6173 -> 0.6371 and PA-F1 0.9548 -> 0.9430. The
point-adjusted F1 drop is recorded as a trade-off of the higher-recall
operating point; best F1, both best F1 outputs and all four VUS/AUC metrics
rise. Calibrated percentile now leads raw on best F1 (+0.0087: 0.6074 vs
0.5987) and precision (+0.0426) while raw leads recall (+0.0154); PA-F1 is
0.9430 vs 0.9432. PSM and SWaT remain the weakest families on point best F1,
matching their low TSB-AD-M VUS-PR (PSM 0.1399, SWaT 0.1969). Earlier steps:
iteration 29 (anchored evidence, §4.35) moved raw best F1 0.5848 -> 0.5966
and percentile 0.5824 -> 0.5921; iteration 27 (decoupled percentile weight
0.6, §4.33) moved percentile 0.5790 -> 0.5824 while raw stayed unchanged.
Full per-series rows are written by `--csv`.
