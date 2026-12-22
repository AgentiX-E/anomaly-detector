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

## Results (current checkpoint: TSB-AD-M raw VUS-PR 0.5608, percentile VUS-PR 0.5307)

Raw causal score (`--field score`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.6494 | 0.7474 | 0.6336 | 0.9861 |
| PSM | 1 | 0.2232 | 0.1428 | 0.5109 | 0.9074 |
| SMAP | 25 | 0.6584 | 0.7531 | 0.6156 | 0.9843 |
| SMD | 20 | 0.5322 | 0.5571 | 0.5912 | 0.9170 |
| SWaT | 2 | 0.2855 | 0.1893 | 0.7556 | 0.8220 |
| **All** | **62** | **0.5966** | **0.6606** | **0.6146** | **0.9566** |

Calibrated causal percentile (`--field percentile`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.6346 | 0.7159 | 0.6299 | 0.9945 |
| PSM | 1 | 0.2926 | 0.2036 | 0.5198 | 0.9354 |
| SMAP | 25 | 0.6932 | 0.7961 | 0.6631 | 0.9823 |
| SMD | 20 | 0.4799 | 0.5025 | 0.5532 | 0.9044 |
| SWaT | 2 | 0.3021 | 0.2011 | 0.6444 | 0.8477 |
| **All** | **62** | **0.5921** | **0.6545** | **0.6173** | **0.9548** |

Iteration 29 (anchored window-statistics kNN evidence, `docs/BENCHMARK.md`
§4.35) moves raw best F1 0.5848 -> 0.5966 (+0.0118; MSL 0.6241 -> 0.6494,
SMAP 0.6446 -> 0.6584, PSM 0.2177 -> 0.2232, SWaT 0.2825 -> 0.2855, SMD
0.5310 -> 0.5322), raw precision 0.6376 -> 0.6606, recall 0.6180 -> 0.6146
and PA-F1 0.9528 -> 0.9566, and percentile best F1 0.5824 -> 0.5921 (+0.0097;
MSL 0.6185 -> 0.6346, SMAP 0.6792 -> 0.6932, SWaT 0.2862 -> 0.3021, PSM
0.2873 -> 0.2926, SMD 0.4805 -> 0.4799), precision 0.6313 -> 0.6545, recall
0.6122 -> 0.6173 and PA-F1 0.9536 -> 0.9548. Iteration 27 (decoupled
percentile weight 0.6, `docs/BENCHMARK.md` §4.33) had moved percentile best
F1 0.5790 -> 0.5824, precision 0.6205 -> 0.6313, recall 0.6204 -> 0.6122 and
PA-F1 0.9531 -> 0.9536 while raw stayed unchanged. The raw score leads
calibrated percentile on best F1 by +0.0046 (0.5966 vs 0.5921), precision
and PA-F1 (+0.0018, 0.9566 vs 0.9548), while percentile leads recall
(0.6173 vs 0.6146); SMAP percentile best F1 0.6932 exceeds raw 0.6584. PSM
and SWaT remain the weakest families on point best F1, matching their low
TSB-AD-M VUS-PR (PSM 0.1383, SWaT 0.1842). Full per-series rows are written
by `--csv`.
