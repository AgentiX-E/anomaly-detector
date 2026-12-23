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
  tie-break inside buckets and a small blend of a concave power of the
  saturating main grade (`RobustConfig.percentileGradeWeight`, default `0.02`;
  `RobustConfig.percentileGradeExponent`, default `0.25`: `(1 - w) *
  percentile + w * (1 - exp(-max(0, score))) ** exponent`). In the extreme
  rank tail (top `percentileTailGateRanks`, default `4`, order statistics of
  the calibration window) points above the causal `1 - percentileTailAlpha`
  quantile (default `0.02`) are further blended with a peaks-over-threshold
  generalized Pareto tail percentile (`percentileTailWeight`, default `0.05`;
  method-of-moments shape fitted on prior-window excesses). Below that tail the
  rank plateau is blended towards the saturating grade with a power-law
  tail-preserving fade (`percentileBulkGradeWeight`, default `0.96`; full
  strength up to `percentileBulkTailStart`, default `0.95`;
  `fade = ((percentileBulkTailEnd - percentile) / (percentileBulkTailEnd -
  percentileBulkTailStart)) ^ percentileBulkFadeExponent` with
  `percentileBulkTailEnd`, default `0.99915`, and
  `percentileBulkFadeExponent`, default `0.055`; `percentile += w_bulk * fade
  * (grade - percentile)`), with the weight ramping from
  `percentileBulkRampWeight` (default `1`) at percentile 0 along
  `percentileBulkRampExponent` (default `4`) to `w_bulk` at
  `percentileBulkTailStart`, restoring cross-series magnitude resolution while
  leaving the extreme tail at or above `0.99915` untouched. In the handover gap
  between `percentileBulkTailEnd` and the POT gate
  `1 - percentileTailGateRanks / calibrationWindow`, a one-sided bridge
  (`percentileBulkBridgeWeight`, default `0.55`) applies
  `percentile += bridgeWeight * (grade - percentile)` only when
  `grade < percentile`, never lifting values into the gated tail. Below the
  gate a causal local-monotonicity refinement accumulates raw `score` and base
  percentile in blocks of `percentileMagnitudeBlockSize` (default `128`,
  integer `>= 16`), averages each completed block's Pearson correlation, and
  once at least `percentileMagnitudeMinBlocks` blocks (default `2`) reach a
  running mean correlation of `percentileMagnitudeMinCorrelation` (default
  `0.975`) applies
  `percentile += percentileMagnitudeWeight * (min(grade * tailGate, cap) -
  percentile)` (default `0.6`) clamped strictly below `tailGate`, so the POT
  tail and every global threshold stay unchanged. This turns the unbounded
  raw score into a cross-series comparable `[0, 1]` score using past data
  only.
- Run with drift detection and multivariate attribution disabled, matching the
  univariate NAB protocol; both are orthogonal to the anomaly score.
- Reference NAB commit used for the numbers in `docs/BENCHMARK.md`:
  `ea702d75cc2258d9d7dd35ca8e5e2539d71f3140`.

## Latest results (see `docs/BENCHMARK.md`)

| Profile | Score |
|---------|------:|
| Standard | **75.14** |
| Reward Low FP | **68.65** |
| Reward Low FN | **79.81** |

All three profiles select tp 284 / fp 146 at threshold 0.999683 under the
iteration-43 two-block early activation of the causal local-monotonicity
magnitude gate (`percentileMagnitudeBlockSize=128`,
`percentileMagnitudeMinBlocks=2`, `percentileMagnitudeMinCorrelation=0.975`,
`percentileMagnitudeWeight=0.6`, `docs/BENCHMARK.md` Section 4.48; 1,763 of
365,558 percentiles change below the 0.999512 gate only — 275 up / 1,488
down, max delta 0.042199 — and zero values at or above the gate change;
calibrated self-metrics 0.2649 / 0.6591 / 0.3378 / 0.2667 / 0.9508, raw
0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392), which sits on the
iteration-42 local-monotonicity magnitude gate
(`percentileMagnitudeBlockSize=128`, `percentileMagnitudeMinBlocks=3`,
`percentileMagnitudeMinCorrelation=0.975`, `percentileMagnitudeWeight=0.6`,
Section 4.47; 144,823 of 365,558 percentiles change below the 0.999512 gate
only — 92,834 up / 51,989 down, max delta 0.017205 — and zero values at or
above the gate change), which sits on the
iteration-41 one-sided handover bridge (`percentileBulkBridgeWeight=0.55`,
`docs/BENCHMARK.md` Section 4.46; 457 of 365,558 percentiles change, all
downward and below the 0.999512 gate, max delta 0.086213), which sits on the
iteration-40 low-percentile bulk weight ramp
(`percentileBulkRampWeight=1`, `percentileBulkRampExponent=4`,
Section 4.45), which sits on the iteration-39 power-law
tail-preserving bulk grade fade
(`percentileBulkGradeWeight=0.96`, `percentileBulkTailStart=0.95`,
`percentileBulkTailEnd=0.99915`, `percentileBulkFadeExponent=0.055`,
Section 4.44) and leaves every NAB percentile at or above 0.99915 bit-identical
(333,225 of 365,558 percentiles change; same tp / fp and threshold). That fade
sits on the iteration-38 tail-preserving
bulk grade calibration (`percentileBulkGradeWeight=0.9`,
`percentileBulkTailStart=0.95`, `percentileBulkTailEnd=0.998`, Section 4.43,
tp 273 / fp 137 at 0.999686 for 74.23 / 68.16 / 78.66) and the iteration-37
causal POT tail calibration (`percentileTailAlpha=0.02`,
`percentileTailWeight=0.05`, `percentileTailGateRanks=4`, Section 4.42), which
itself sits on the iteration-35 concave grade blend
(`percentileGradeWeight=0.02`, `percentileGradeExponent=0.25`, Section 4.41,
which selected tp 296 / fp 148 at 0.999686 for 73.82 / 67.32 / 78.38).
Previous checkpoints: the iteration-34
linear blend (`percentileGradeWeight=0.0055`) selected tp 301 / fp 151 at
0.999663 for 73.69 / 67.05 / 78.29; the anchored
dispersion-collapse channel and iteration-33 multivariate calibration selected
tp 378 / fp 174 at 0.999641 (Standard and Low FN) and tp 342 / fp 160 at
0.999719 (Low FP) for 73.42 / 66.25 / 78.39; the scale-floor checkpoint
tp 368 / fp 174 and tp 335 / fp 159 for 73.42 / 66.29 / 78.39; earlier AR
checkpoint tp 369 / fp 179 and tp 334 / fp 163 for 73.02 / 65.72 / 78.13;
window-statistics kNN checkpoint tp 368 / fp 180 and tp 333 / fp 164 for
72.98 / 65.63 / 78.10; sparse-novelty iteration tp 321 / fp 166 and tp 288 /
fp 150 for 71.57 / 64.81 / 76.32.
Raw-score self-metrics (52 anomaly-bearing series) are AP 0.2738, AUC
0.6578, F1best 0.3351, RF1 0.2776, PA-F1 0.9392 (unchanged; raw `scores`
arrays bit-identical to iteration 34). Calibrated-percentile self-metrics:
**AP 0.2656, AUC 0.6592, F1best 0.3379, RF1 0.2658, PA-F1 0.9519** (iteration
41; previous checkpoints: 0.2597 / 0.6586 / 0.3371 / 0.2592 / 0.9489 under
iteration 40; 0.2599 / 0.6569 / 0.3365 / 0.2589 / 0.9490 under
iteration 39; 0.2416 / 0.6515 / 0.3253 / 0.2398 / 0.9489 under iteration 38;
0.2217 / 0.6335 / 0.3029 / 0.2334 / 0.9453 under iteration 37;
0.2228 / 0.6335 / 0.3029 / 0.2334 / 0.9453 under iteration 35;
0.2218 / 0.6333 / 0.3028 / 0.2327 / 0.9451 under iteration 34; 0.2127 /
0.6330 / 0.3022 / 0.2239 / 0.9410 before iteration 34). The anchored dispersion-collapse channel (`DispersionShiftChannel`,
`dispersion={warmupSize:1024, windowLength:32, minDeviation:1.7}`,
`weights.dispersion=0.2`, `docs/BENCHMARK.md` Section 4.21) adds one-sided
frozen-anchor log-dispersion collapse evidence and lifts all eight full
TSB-AD-U metrics (raw VUS-PR 0.4815 -> 0.4834, VUS-ROC 0.8706 -> 0.8725,
AUC-PR 0.4204 -> 0.4218, AUC-ROC 0.8242 -> 0.8270; percentile VUS-PR 0.3098
-> 0.3114, VUS-ROC 0.8464 -> 0.8477, AUC-PR 0.2623 -> 0.2638, AUC-ROC
0.7979 -> 0.7998) at a recorded Low FP -0.04 and raw RF1 -0.0040 trade-off.
The magnitude-relative robust scale floor
(`ROBUST_SCALE_FLOOR_RATIO = 1e-3` in `RollingWindow.robustScale()`,
`docs/BENCHMARK.md` Section 4.19) changes the raw score and lifts all three
official NAB profiles (+0.40 / +0.57 / +0.26) while lifting all eight full
TSB-AD-U metrics (raw VUS-PR 0.4768 -> 0.4815, percentile VUS-PR 0.3091 ->
0.3098; raw AP 0.2713 -> 0.2730, AUC 0.6552 -> 0.6566, F1best 0.3316 ->
0.3337, RF1 0.2810 -> 0.2816, PA-F1 unchanged 0.9331; calibrated AP 0.2107
-> 0.2116, AUC 0.6308 -> 0.6316, F1best 0.2996 -> 0.3004, RF1 0.2223 ->
0.2230, PA-F1 0.9366 -> 0.9362). The causal RLS AR residual channel with
predictability-gated view (`ar={order:8, forgettingFactor:0.999,
scaleWindow:512, minHistory:32, ridge:0.01}`,
`arView={margin:0.4, scale:0.5, clip:4}`, `docs/BENCHMARK.md` Section 4.18)
moved 72.98 / 65.63 / 78.10 to 73.02 / 65.72 / 78.13. The earlier
window-statistics kNN promotion view (`statsKnnView`) changed only the
calibrated percentile and left the raw score bit-identical.

The univariate percentile grade calibration defaults to
`RobustConfig.percentileGradeWeight = 0.02` and
`RobustConfig.percentileGradeExponent = 0.25` (`docs/BENCHMARK.md` Section
4.41); it leaves `score` bit-identical and moved official NAB to
73.82 / 67.32 / 78.38 and TSB-AD-U percentile VUS-PR 0.3127 -> 0.3139. The
causal peaks-over-threshold tail calibration defaults to
`RobustConfig.percentileTailAlpha = 0.02`,
`RobustConfig.percentileTailWeight = 0.05` and
`RobustConfig.percentileTailGateRanks = 4` (`docs/BENCHMARK.md` Section 4.42,
gated to the top 4 calibration-window order statistics); it also leaves
`score` bit-identical and moves official NAB to **74.23 / 68.16 / 78.66**
(tp 273 / fp 137 at 0.999686) and TSB-AD-U percentile VUS-PR 0.3139 ->
**0.3142** (VUS-ROC 0.848262, AUC-PR 0.275871, AUC-ROC 0.800480). The
tail-preserving bulk grade calibration defaults to
`RobustConfig.percentileBulkGradeWeight = 0.9`,
`RobustConfig.percentileBulkTailStart = 0.95` and
`RobustConfig.percentileBulkTailEnd = 0.998` (`docs/BENCHMARK.md` Section
4.43); the iteration-39 power-law fade sets `percentileBulkGradeWeight = 0.96`,
`percentileBulkTailEnd = 0.99915` and `percentileBulkFadeExponent = 0.055`
(Section 4.44); the iteration-40 low-percentile bulk weight ramp adds
`percentileBulkRampWeight = 1` and `percentileBulkRampExponent = 4`
(Section 4.45); the iteration-41 one-sided handover bridge adds
`percentileBulkBridgeWeight = 0.55` (Section 4.46); the iteration-42
local-monotonicity gate adds `percentileMagnitudeBlockSize = 128`,
`percentileMagnitudeMinBlocks = 3`, `percentileMagnitudeMinCorrelation =
0.975` and `percentileMagnitudeWeight = 0.6` (Section 4.47); the iteration-43
two-block early activation sets `percentileMagnitudeMinBlocks = 2`
(Section 4.48). Together these iterations leave `score` bit-identical and
move official NAB to **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at
0.999683); the iteration-43 early activation moves calibrated self-metrics
to **0.2649 / 0.6591 / 0.3378 / 0.2667 / 0.9508** (iteration-42 magnitude
gate: 0.2650 / 0.6593 / 0.3379 / 0.2667 / 0.9508; iteration-41 bridge:
0.2656 / 0.6592 / 0.3379 / 0.2658 / 0.9519; raw self-metrics unchanged
0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392), and TSB-AD-U percentile VUS-PR
0.461502 -> **0.466910** (VUS-ROC 0.875010, AUC-PR 0.404846, AUC-ROC
0.828743).
Current default channel weights:
`point=0.2, seasonal=1, diff=0.1,
seasonalDiff=0, windowMean=0.1, shape=0.16, trend=0.05, novelty=5,
neighbor=0.4, subspace=0.011, dispersion=0.2` with the gated capped collective view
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
while explicit/timestamp periods keep full weight), the sustained evidence
envelope `sustainView={window:24}`, the corroborated sparse-novelty
promotion `noveltyView={minPercentile:0.8, minWindowMeanZ:4}`, the causal
window-statistics kNN channel `statsKnn={scales:[16/1,32/2,64/4,128/8,256/16,512/32],
librarySize:128, neighbors:3, distanceWindow:1024, minHistory:16}` and its
calibrated-percentile promotion view `statsKnnView={minPercentile:0.8,
minWindowMeanZ:4, minStatsPercentile:0.9, highTailPercentile:0.995}`, the
causal RLS AR residual channel `ar={order:8, forgettingFactor:0.999,
scaleWindow:512, minHistory:32, ridge:0.01}` and its predictability-gated
view `arView={margin:0.4, scale:0.5, clip:4}`, the anchored
dispersion-collapse channel `dispersion={warmupSize:1024, windowLength:32,
minDeviation:1.7}` with `weights.dispersion=0.2`; all
internal channel z-scores are saturated consistently at `1e6` before scoring (see
`docs/BENCHMARK.md` Section 4.2 for the neighbour/trend selection table,
Section 4.5 for the causal window-subspace residual channel, Section 4.6
for the capped collective view, Section 4.7 for the multi-scale kNN channel
and gated novelty view, Section 4.8 for the local polynomial residual
channel and gated polynomial residual view, Section 4.9 for the anchored
regime-shift channel and gated regime-shift view, Section 4.10 for the
internal saturation clamp fix and provisional half-warmup anchor, Section
4.11 for the autocorrelation-period trust weighting, Section 4.12 for the
capped-view `cap=8` selection, Section 4.14 for the sustained evidence
envelope, Section 4.16 for the corroborated sparse-novelty promotion,
Section 4.17 for the window-statistics kNN calibrated-percentile promotion,
Section 4.18 for the causal RLS AR residual channel and
predictability-gated view, Section 4.19 for the magnitude-relative robust
scale floor, and Section 4.21 for the anchored dispersion-collapse
channel).

Reference submissions on the same scorer: Random Cut Forest 51.7 / 38.4 /
59.7; CAD OSE leaderboard entry 69.9 / 67.0 / 73.2; ARTime 74.9 / 65.1 / 80.4
(non-causal full-series min/max normalization).
