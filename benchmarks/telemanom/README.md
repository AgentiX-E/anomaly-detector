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

## Results (current checkpoint: TSB-AD-M raw VUS-PR 0.5418, percentile VUS-PR 0.4516)

Raw causal score (`--field score`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.6035 | 0.7059 | 0.5889 | 0.9734 |
| PSM | 1 | 0.2194 | 0.1240 | 0.9502 | 0.9070 |
| SMAP | 25 | 0.6367 | 0.7221 | 0.6070 | 0.9815 |
| SMD | 20 | 0.5308 | 0.5474 | 0.5943 | 0.9157 |
| SWaT | 2 | 0.2841 | 0.1879 | 0.7469 | 0.8199 |
| **All** | **62** | **0.5770** | **0.6352** | **0.6089** | **0.9520** |

Calibrated causal percentile (`--field percentile`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.4612 | 0.4361 | 0.6372 | 0.9266 |
| PSM | 1 | 0.2736 | 0.1683 | 0.7307 | 0.9311 |
| SMAP | 25 | 0.5901 | 0.5918 | 0.6631 | 0.9731 |
| SMD | 20 | 0.4564 | 0.4370 | 0.5681 | 0.8890 |
| SWaT | 2 | 0.2792 | 0.1948 | 0.5661 | 0.8419 |
| **All** | **62** | **0.5028** | **0.4870** | **0.6246** | **0.9305** |

The raw score leads the calibrated percentile on best F1 (+0.0742) and
point-adjusted F1 (+0.0215); the percentile trades precision for recall
(0.4870 / 0.6246 vs 0.6352 / 0.6089). PSM and SWaT remain the weakest
families on point best F1, matching their low TSB-AD-M VUS-PR (PSM 0.1378,
SWaT 0.1745). Full per-series rows are written by `--csv`.
