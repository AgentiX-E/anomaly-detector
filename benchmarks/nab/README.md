# NAB Benchmark Harness

Reproducible evaluation of the detector on the Numenta Anomaly Benchmark (NAB).

## Requirements

- The official NAB repository (labels, profiles and the `nab` Python package):
  `git clone https://github.com/numenta/NAB`
- Python 3 with `numpy`, `pandas`, `scikit-learn`
- Built workspace: `pnpm -r build`

The NAB data is **not** vendored here. Point the runner at your local clone.

## Run

```bash
node benchmarks/nab/run.mjs /path/to/NAB /tmp/nab-results.json
python3 benchmarks/nab/evaluate.py \
  --results /tmp/nab-results.json \
  --nab-dir /path/to/NAB \
  --score percentile
```

`run.mjs` streams all 58 CSV files (365,558 points) through
`createDetector()` and stores both the raw robust `score` and the causal
`percentile` output. `evaluate.py` reports:

- **Official NAB scores** (standard, reward_low_FP_rate, reward_low_FN_rate)
  using the unmodified `nab.sweeper.Sweeper`, 15% probation and the profile
  cost matrices from `NAB/config/profiles.json`.
- **Point/range self-metrics** over the 52 series that contain anomalies:
  AP, AUC, best-F1, range-based F1 (RF1) and point-adjusted F1 (PA-F1).

Add `--fast` to skip the F1/RF1/PA-F1 threshold sweep (about 2s instead of 14s).

## Reference implementation details

- `probability`-style scoring for NAB uses the detector's **causal percentile**
  (`DetectionResult.percentile`): the average percentile rank of the raw score
  among the previous `calibrationWindow` (8192) scores, with a bounded-grade
  tie-break. This turns the unbounded raw score into a cross-series comparable
  `[0, 1]` score using past data only.
- Run with drift detection and multivariate attribution disabled, matching the
  univariate NAB protocol; both are orthogonal to the anomaly score.
- Reference NAB commit used for the numbers in `docs/BENCHMARK.md`:
  `ea702d75cc2258d9d7dd35ca8e5e2539d71f3140`.

## Latest results (see `docs/BENCHMARK.md`)

| Profile | Score |
|---------|------:|
| Standard | **68.63** |
| Reward Low FP | **62.82** |
| Reward Low FN | **72.70** |

All three profiles select tp 265 / fp 129 at threshold 0.999722 (previous
iteration: tp 257 / fp 130 at 68.61 / 62.75 / 72.68; before that tp 254 / fp
134 at 68.44 / 62.42 / 72.57). Raw-score self-metrics (52 anomaly-bearing
series): AP 0.2455, AUC 0.6352, F1best 0.3049, RF1 0.2702, PA-F1 0.9328.
Calibrated-percentile self-metrics: AP 0.1940, AUC 0.6059, F1best 0.2809,
RF1 0.2177, PA-F1 0.9278 (the earlier raw PA-F1 / calibrated RF1 trade-offs
are analysed in `docs/BENCHMARK.md` Sections 4.9 and 4.10; the capped-view
`cap 4 -> 8` default in Section 4.12 lifted NAB to 68.61 / 62.75 / 72.68 and
the shape 0.16 + subspace 0.011 weight recalibration in Section 4.13 lifted
it to 68.63 / 62.82 / 72.70 with every raw and calibrated self-metric up).

Current default channel weights: `point=0.2, seasonal=1, diff=0.1,
seasonalDiff=0, windowMean=0.1, shape=0.16, trend=0.05, novelty=5,
neighbor=0.4, subspace=0.011` with the gated capped collective view
`cappedView={cap:8, margin:0.3, windowMeanScale:5, subspaceScale:20}`,
five-scale causal subsequence kNN `knn` (scales `64/4/512, 128/4/256,
256/8/256, 32/4/512, 512/16/256`, `distanceCap=2.2`), gated kNN view
`knnView={scale:0.82, margin:0.52}`, the causal local polynomial residual
channel `poly={windowLength:64, degree:2, scaleWindow:512, minHistory:32}`
with gated polynomial residual view `polyView={scale:0.5, margin:0.5,
clip:4}`, and the causal anchored regime-shift channel
`regime={warmupSize:1024, windowLength:64}` (frozen full anchor plus the
deterministic provisional half-warmup anchor frozen at 512 samples, scale
inflated by `sqrt(1024/512)`) with gated regime-shift view
`regimeView={scale:0.6, margin:0.35, clip:5}`, and autocorrelation period
inference with `autoPeriod={history:1024, updateInterval:256, minLag:4,
maxLag:128, threshold:0.9, minWindow:128, trustWeight:0.3}` (seasonal
evidence for autocorrelation-inferred periods is scaled by `trustWeight`
while explicit/timestamp periods keep full weight); all internal channel
z-scores are saturated consistently at `1e6` before scoring (see
`docs/BENCHMARK.md` Section 4.2 for the neighbour/trend selection table,
Section 4.5 for the causal window-subspace residual channel, Section 4.6
for the capped collective view, Section 4.7 for the multi-scale kNN channel
and gated novelty view, Section 4.8 for the local polynomial residual
channel and gated polynomial residual view, Section 4.9 for the anchored
regime-shift channel and gated regime-shift view, Section 4.10 for the
internal saturation clamp fix and provisional half-warmup anchor and
Section 4.11 for the autocorrelation-period trust weighting and Section
4.12 for the capped-view `cap=8` selection).

Reference submissions on the same scorer: Random Cut Forest 51.7 / 38.4 /
59.7; CAD OSE leaderboard entry 69.9 / 67.0 / 73.2; ARTime 74.9 / 65.1 / 80.4
(non-causal full-series min/max normalization).
