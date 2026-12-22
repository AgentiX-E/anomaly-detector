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

## Results (current checkpoint: TSB-AD-M raw VUS-PR 0.5568, percentile VUS-PR 0.5272)

Raw causal score (`--field score`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.6241 | 0.7080 | 0.6187 | 0.9749 |
| PSM | 1 | 0.2177 | 0.1224 | 0.9828 | 0.9069 |
| SMAP | 25 | 0.6446 | 0.7317 | 0.6041 | 0.9827 |
| SMD | 20 | 0.5310 | 0.5417 | 0.6029 | 0.9157 |
| SWaT | 2 | 0.2825 | 0.1861 | 0.7551 | 0.8188 |
| **All** | **62** | **0.5848** | **0.6376** | **0.6180** | **0.9528** |

Calibrated causal percentile (`--field percentile`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.6185 | 0.6801 | 0.6285 | 0.9756 |
| PSM | 1 | 0.2873 | 0.2011 | 0.5024 | 0.9355 |
| SMAP | 25 | 0.6792 | 0.7630 | 0.6588 | 0.9867 |
| SMD | 20 | 0.4805 | 0.4958 | 0.5574 | 0.9087 |
| SWaT | 2 | 0.2862 | 0.2128 | 0.5194 | 0.8453 |
| **All** | **62** | **0.5824** | **0.6313** | **0.6122** | **0.9536** |

Iteration 27 (decoupled percentile weight 0.6, `docs/BENCHMARK.md` §4.33)
moves percentile best F1 0.5790 -> 0.5824, precision 0.6205 -> 0.6313,
recall 0.6204 -> 0.6122 and PA-F1 0.9531 -> 0.9536 while raw is unchanged.
The raw score leads calibrated percentile on best F1 by +0.0024 (0.5848 vs
0.5824), precision (0.6376 vs 0.6313) and recall (0.6180 vs 0.6122), while
percentile leads PA-F1 by +0.0008 (0.9536 vs 0.9528); SMAP percentile best
F1 0.6792 exceeds raw 0.6446. PSM and SWaT remain the weakest families on
point best F1, matching their low TSB-AD-M VUS-PR (PSM 0.1348, SWaT 0.1776). Full per-series rows are written by `--csv`.
