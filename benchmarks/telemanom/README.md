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

## Results (current checkpoint: TSB-AD-M raw VUS-PR 0.5689, percentile VUS-PR 0.5749)

Raw causal score (`--field score`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.6589 | 0.7182 | 0.6788 | 0.9903 |
| PSM | 1 | 0.2834 | 0.2014 | 0.4784 | 0.9032 |
| SMAP | 25 | 0.6778 | 0.7926 | 0.6519 | 0.9730 |
| SMD | 20 | 0.5328 | 0.5594 | 0.5920 | 0.9115 |
| SWaT | 2 | 0.3155 | 0.2056 | 0.8206 | 0.8301 |
| **All** | **62** | **0.6087** | **0.6721** | **0.6413** | **0.9513** |

Calibrated causal percentile (`--field percentile`, 62 series):

| Family | Series | best F1 | precision @bestF1 | recall @bestF1 | point-adjusted F1 |
|--------|-------:|--------:|------------------:|---------------:|------------------:|
| MSL | 14 | 0.6605 | 0.7376 | 0.6647 | 0.9901 |
| PSM | 1 | 0.2765 | 0.1948 | 0.4759 | 0.9033 |
| SMAP | 25 | 0.6754 | 0.7970 | 0.6481 | 0.9741 |
| SMD | 20 | 0.5338 | 0.5561 | 0.5952 | 0.9118 |
| SWaT | 2 | 0.3139 | 0.2036 | 0.8260 | 0.8299 |
| **All** | **62** | **0.6083** | **0.6770** | **0.6377** | **0.9518** |

Iteration 33 (near-pure grade weight `percentileGradeWeight=0.985`,
`docs/BENCHMARK.md` §4.39) leaves the raw report bit-identical and moves the
percentile report to best F1 0.6135 -> 0.6083, precision 0.6919 -> 0.6770,
recall 0.6326 -> 0.6377, PA-F1 0.9504 -> 0.9518 (SMD best F1 0.5200 -> 0.5338,
MSL 0.6651 -> 0.6605, PSM 0.3115 -> 0.2765, SMAP 0.6951 -> 0.6754, SWaT 0.3176
-> 0.3139) while TSB-AD-M percentile VUS-PR rises +0.015038. Iteration 32
(causal percentile score readout gain `percentileScoreGain=1`,
`docs/BENCHMARK.md` §4.38) raises raw best F1 0.6062 -> 0.6087 (+0.0025; MSL
0.6608 -> 0.6589, PSM 0.2341 -> 0.2834, SMAP 0.6735 -> 0.6778, SMD 0.5326 ->
0.5328, SWaT 0.3033 -> 0.3155; precision 0.6696 -> 0.6721, recall 0.6445 ->
0.6413, PA-F1 0.9505 -> 0.9513) while leaving the percentile report
bit-identical (best F1 0.6135, precision 0.6919, recall 0.6326, PA-F1 0.9504).
Iteration 31 (surge evidence scaling 0.70 and `percentileGradeWeight` 0.6 ->
0.65, `docs/BENCHMARK.md` §4.37) raises raw best F1 0.5987 -> 0.6062 (+0.0075;
MSL 0.6520 -> 0.6608, PSM 0.2317 -> 0.2341, SMAP 0.6654 -> 0.6735, SMD
0.5273 -> 0.5326, SWaT 0.2889 -> 0.3033), raw precision 0.6424 -> 0.6696,
recall 0.6525 -> 0.6445 and PA-F1 0.9432 -> 0.9505, and percentile best F1
0.6074 -> 0.6135 (+0.0061; MSL 0.6490 -> 0.6651, PSM 0.3016 -> 0.3115, SMAP
0.6937 -> 0.6951, SMD 0.5157 -> 0.5200, SWaT 0.3066 -> 0.3176), precision
0.6850 -> 0.6919, recall 0.6371 -> 0.6326 and PA-F1 0.9430 -> 0.9504. Iteration 31 improved every family in best F1 on both outputs; at iteration 33
calibrated percentile best F1 is 0.6083 (precision 0.6770, recall 0.6377,
PA-F1 0.9518) versus raw 0.6087 (0.6721, 0.6413, 0.9513), so recall and PA-F1
lead on percentile while raw leads best F1 and precision. PSM and SWaT remain the weakest families on point
best F1, matching their low TSB-AD-M raw VUS-PR (PSM 0.1935, SWaT 0.2156;
percentile 0.1872 / 0.2127). Earlier
steps: iteration 30 (dimension-score fusion, §4.36) moved raw best F1 0.5966
-> 0.5987 and percentile 0.5921 -> 0.6074; iteration 29 (anchored evidence,
§4.35) moved raw best F1 0.5848 -> 0.5966 and percentile 0.5824 -> 0.5921;
iteration 27 (decoupled percentile weight 0.6, §4.33) moved percentile 0.5790
-> 0.5824 while raw stayed unchanged. Full per-series rows are written by
`--csv`.
