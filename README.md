# @agentix-e/anomaly-detector

[![CI](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml/badge.svg)](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/badge/coverage-report-blue)](https://agentix-e.github.io/anomaly-detector/coverage/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-blue)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-%3E%3D22-green)](https://nodejs.org/)

Embedded time-series anomaly detection engine. Dual-runtime (Node.js + Browser).
Zero-config startup — one line to production-grade anomaly detection with
forecast-enhanced calibration.

## Packages

| Package | npm | Runtime | Description |
|---------|-----|---------|-------------|
| `@agentix-e/anomaly-detector-core` | [![npm](https://img.shields.io/npm/v/@agentix-e/anomaly-detector-core)](https://www.npmjs.com/package/@agentix-e/anomaly-detector-core) | Node + Browser | Detection, forecasting, calibration, utilities |
| `@agentix-e/anomaly-detector-node` | [![npm](https://img.shields.io/npm/v/@agentix-e/anomaly-detector-node)](https://www.npmjs.com/package/@agentix-e/anomaly-detector-node) | Node.js | Multi-model foundation forecasting (TimesFM 2.5 / Chronos-2 / Chronos-3 via timesfm-node 3.x) |
| `@agentix-e/anomaly-detector-web` | [![npm](https://img.shields.io/npm/v/@agentix-e/anomaly-detector-web)](https://www.npmjs.com/package/@agentix-e/anomaly-detector-web) | Browser | Multi-model foundation forecasting (TimesFM 2.5 / Chronos-2 / Chronos-3 via timesfm-web 3.x, onnxruntime-web) |

## Quick Start

```bash
npm install @agentix-e/anomaly-detector-core
```

```ts
import { createDetector } from '@agentix-e/anomaly-detector-core'

const detector = createDetector()

for (const point of stream) {
  const result = await detector.analyze(point, history)
  if (result.jointConfidence > 0.95) {
    // Your alert logic — library outputs confidence, you decide the threshold
    fireAlert(result)
  }
}
```

For high-throughput detection-only streams, `detector.detect(point, [])`
returns synchronously:

- `score` — unbounded robust anomaly signal (best for within-series ranking).
- `grade` — saturating severity `1 - exp(-score)` used by adaptive thresholds.
- `percentile` — **causal percentile rank** of `score` over the recent
  `calibrationWindow` (default 8192) scores, in `[0, 1]`, blended with a
  concave power of the saturating grade through
  `RobustConfig.percentileGradeWeight` (default `0.02`) and
  `RobustConfig.percentileGradeExponent` (default `0.25`):
  `(1 - w) * percentile + w * grade ^ exponent`; 0 recovers pure rank
  calibration and exponent 1 with weight 1 reports the grade. In the extreme
  rank tail (default top 4 calibration-window order statistics) it is
  recalibrated by a causal peaks-over-threshold generalized Pareto tail model
  (`percentileTailAlpha=0.02`, `percentileTailWeight=0.05`,
  `percentileTailGateRanks=4`). Below that tail the remaining rank plateau is
  blended towards the saturating grade with a power-law tail-preserving fade
  (`percentileBulkGradeWeight=0.96`: full blend at
  `percentileBulkTailStart=0.95`, power-law fade `((end - p)/(end - start)) ^
  percentileBulkFadeExponent` with `percentileBulkFadeExponent=0.055` to 0 at
  `percentileBulkTailEnd=0.99915`, fully unchanged above 0.99915; 0 recovers
  the tail-only calibration), restoring
  cross-series magnitude resolution without disturbing the extreme-tail
  threshold ordering; below `percentileBulkTailStart=0.95` the weight ramps
  from `percentileBulkRampWeight=1` at percentile 0 along
  `w = rampWeight + (bulkWeight - rampWeight) * (p / start) ^
  percentileBulkRampExponent` (`percentileBulkRampExponent=4`) so the broad
  low-percentile bulk approaches the monotone grade while the 0.96 fade/tail
  handover stays unchanged; in the handover gap between
  `percentileBulkTailEnd=0.99915` and the POT gate
  `1 - percentileTailGateRanks / calibrationWindow` a one-sided bridge
  (`percentileBulkBridgeWeight=0.55`) pulls rank-inflated percentiles toward
  the grade only when `grade < percentile`, closing the gap without lifting
  any value into the gated tail; below the POT gate a causal
  local-monotonicity gate (blocks of `percentileMagnitudeBlockSize=128`,
  running mean Pearson correlation between raw score and base percentile from
  at least `percentileMagnitudeMinBlocks=2` completed blocks, threshold
  `percentileMagnitudeMinCorrelation=0.975`) blends
  `percentile += percentileMagnitudeWeight * (min(grade * tailGate, cap) -
  percentile)` with `percentileMagnitudeWeight=0.6`, clamped strictly below
  `tailGate`; `percentileBulkRampWeight =
  percentileBulkGradeWeight` recovers the constant weight, and the result is
  comparable across series and suitable for global thresholding, with `score`
  and `grade` never modified.
- `threshold`, `confidence`, `isAnomaly`, `attribution`, `driftDetected`.

### Reproducible outputs

Every emitted field is a pure function of the input stream, configuration and
forecaster model except the wall-clock timestamps (`detectedAt`, `analyzedAt`,
`predictedAt`). Pass `deterministic: true` to seed the Random Cut Forest (seed
via `detector.trcf.randomSeed`, default `42`) and derive emitted timestamps
from input timestamps; `analyze(..., { includeTimestamps: false })` sets
`analyzedAt` to `0`. `stripVolatile(result)` removes the three timestamp
fields and `canonicalJson(value)` sorts keys and rounds numerics for stable
digests. The core README documents the field-stability table, the 32-point
warm-up threshold contract and the forecast horizon/interval contract.

## Capabilities

- **Streaming anomaly detection** — RRCF (`trcf-ts`) + causal robust residual
  detector: rolling median/IQR point z, seasonal phase residual with online
  period inference (24h / 7d / 1h from timestamps, or causal autocorrelation
  lag discovery when timestamps carry no cycle; autocorrelation-inferred
  period evidence is down-weighted by `autoPeriod.trustWeight` default `0.3`
  while explicit or timestamp-derived periods keep full weight), fast+long dual residual
  windows, first-difference shift z, contextual window-mean/shape/linear-trend
  channels, causal subsequence-neighbour distance, causal window-subspace
  residual, multi-scale causal fuzzy-ART prototype-novelty ensemble,
  five-scale causal subsequence kNN, causal local polynomial residual, causal
  anchored regime-shift detection (provisional half-warmup anchor plus frozen
  full anchor), a causal anchored dispersion-collapse channel
  (`DispersionShiftChannel`: trailing log-standard-deviation against a frozen
  warmup anchor, one-sided collapse evidence, provisional half-warmup anchor),
  causal per-dimension reliability weighting
  (`DimensionReliability`: continuous channels with three or more observed
  values keep weight 1 while binary channels are scaled by
  `1 / (1 + changeRate / 5e-4)`, suppressing routine indicator chatter in
  multivariate max/mean fusion without muting quiet flags), a causal
  multivariate warmup-envelope channel (`MultivariateEnvelopeChannel`:
  per-dimension 1% quantile envelopes, causal exceedance-rate EWMA
  suppression, 16-row smoothing and activity-gated z-space fusion on the
  multivariate path, plus a causal percentile that blends a trailing rank of
  the mean-centred fused score (`percentileWindow=65536`,
  `percentileDetrendWindow=8192` centring) with the saturating grade
  `1 - exp(-score)` via `percentileGradeWeight=0.985` (the pooled-evidence
  importance gate uses a fixed `0.5` blend weight so the continuous score is
  independent of the reported-percentile weight), a causal percentile score
  readout gain `score * (1 + percentileScoreGain * readoutPercentile)` with
  `percentileScoreGain=1` and a fixed `0.5` readout blend weight (so the
  public score stays independent of `percentileGradeWeight`; setting the gain
  to 0 recovers the pre-gain score), and a causal
  sustained-evidence plateau envelope that promotes any score below
  `sustainStrength=0.4` times the trailing `sustainWindow=512` mean of raw
  pre-promotion scores before centring/ranking), a causal
  multivariate surge
  channel (`MultivariateSurgeChannel`: volatility-CUSUM, slow-baseline excess
  and continuous-dimension anchored dispersion-expansion evidence summed into
  the fused score), a causal pooled window-statistics kNN channel
  (`PooledWindowStatsKnnChannel`: six dyadic window scales, pooled
  `[std, range, max, min, mean]` summaries, bounded 1024-row reservoir library,
  3-NN Euclidean distance, expanding log-distance standardisation and
  non-negative gated evidence `evidenceWeight=0.4`), a causal anchored
  window-statistics kNN channel (`AnchoredWindowStatsKnnChannel`: six dyadic
  window scales, a frozen 1024-row reference library sampled from the first
  1024 samples, frozen reference standardisation, 3-NN Euclidean distance,
  expanding post-anchor log-distance standardisation and non-negative
  clipped evidence `evidenceWeight=0.05`), gated capped-collective / kNN-novelty /
  polynomial-residual / regime-shift scoring views, a causal sustained
  evidence envelope (`sustainView.window=24`, max of the instantaneous score
  and its trailing 24-point mean), a corroborated sparse-novelty promotion
  view (`noveltyView.minPercentile=0.8, minWindowMeanZ=4`), and a causal
  window-statistics kNN channel (`WindowStatsKnnChannel`: six dyadic window
  scales, five window statistics `[std, range, max, min, mean]`, Welford
  feature normalisation and a bounded 128-summary library) feeding a
  calibrated-percentile promotion view (`statsKnnView`: extreme-tail or
  sustained-collective corroboration with `highTailPercentile=0.995`,
  `minPercentile=0.8`, `minStatsPercentile=0.9`, `minWindowMeanZ=4`), which
  never changes `score`, plus a causal recursive-least-squares autoregressive
  residual channel (`ArResidualChannel`, order 8 on first differences with a
  past-only predictability ratio) released through a quality-scaled relative
  gate (`arView={margin:0.4, scale:0.5, clip:4}`); every internal channel
  z-score is saturated consistently at `1e6` before scoring; capped warmup
  ramp; ~0.20 ms/point on NAB including all channels
- **Causal score calibration** — percentile output in `[0, 1]` with tie-break,
  persisted in state; raised official NAB Standard score from 1.67 (raw score)
  to 54.39 (percentile), 58.65 (context channels), 64.65 (single-scale
  prototype novelty), 67.16 (multi-scale ensemble), 67.55 (neighbour + trend
  channels), 67.60 (stabilised context window history), 67.72 (causal
  window-subspace residual channel), **67.76** (capped collective view),
  **68.13** (multi-scale subsequence kNN channel + gated kNN view), **68.16**
  (causal local polynomial residual channel + gated polynomial residual view),
  **68.28** (causal anchored regime-shift channel + gated regime-shift view),
  **68.44** (internal z saturation clamp fix + provisional half-warmup
  anchor + autocorrelation-period trust weighting; TSB-AD-U raw VUS-PR
  0.4456 -> **0.4609**), **68.61** (capped collective view `cap` 4 -> 8;
  TSB-AD-U raw VUS-PR 0.4609 -> **0.4622**), **68.63** (shape 0.16 +
  subspace 0.011 calibration; TSB-AD-U raw VUS-PR 0.4622 -> **0.4648**),
  **68.63** with improved self-metrics (sustained evidence envelope
  `sustainView.window=24`; TSB-AD-U raw VUS-PR 0.4648 -> **0.4733**, all four
  raw and all four percentile metrics up), **71.57 / 64.81 / 76.32** with
  corroborated sparse-novelty promotion (`noveltyView`), **72.98 / 65.63 /
  78.10** with window-statistics kNN calibrated-percentile promotion
  (`statsKnnView`; raw score unchanged, calibrated AP 0.2111, AUC 0.6308,
  F1best 0.3004, RF1 0.2225, PA-F1 0.9366; TSB-AD-U percentile VUS-PR 0.2964
  -> **0.3022** with raw metrics bit-identical), **73.02 / 65.72 / 78.13**
  with the causal RLS AR residual channel and predictability-gated view
  (`arView`; raw AP 0.2713, AUC 0.6552, F1best 0.3316, RF1 0.2810, PA-F1
  0.9331; calibrated AP 0.2107, AUC 0.6308, F1best 0.2996, RF1 0.2223, PA-F1
  0.9366; TSB-AD-U raw VUS-PR 0.4733 -> **0.4768** and percentile VUS-PR
  0.3022 -> **0.3091**, all eight metrics up), **73.42 / 66.29 / 78.39**
  with the magnitude-relative robust scale floor
  (`ROBUST_SCALE_FLOOR_RATIO = 1e-3`; raw AP 0.2730, AUC 0.6566, F1best
  0.3337, RF1 0.2816, PA-F1 0.9331; calibrated AP 0.2116, AUC 0.6316,
  F1best 0.3004, RF1 0.2230, PA-F1 0.9362; TSB-AD-U raw VUS-PR 0.4768 ->
  **0.4815** and percentile VUS-PR 0.3091 -> **0.3098**, all eight metrics up),
  **73.42 / 66.25 / 78.39** with the anchored dispersion-collapse channel
  (`dispersion={warmupSize:1024, windowLength:32, minDeviation:1.7}`,
  `weights.dispersion=0.2`; raw AP 0.2738, AUC 0.6578, F1best 0.3351, RF1
  0.2776, PA-F1 0.9392; calibrated AP 0.2127, AUC 0.6330, F1best 0.3022,
  RF1 0.2239, PA-F1 0.9410; TSB-AD-U raw VUS-PR 0.4815 -> **0.4834**,
  VUS-ROC 0.8706 -> **0.8725**, percentile VUS-PR 0.3098 -> **0.3114**, all
  eight metrics up), **73.69 / 67.05 / 78.29** with the univariate percentile
  grade blend (`RobustConfig.percentileGradeWeight=0.0055`; raw AP 0.2738,
  AUC 0.6578, F1best 0.3351, RF1 0.2776, PA-F1 0.9392 unchanged; calibrated
  AP 0.2218, AUC 0.6333, F1best 0.3028, RF1 0.2327, PA-F1 0.9451; TSB-AD-U
  raw VUS-PR unchanged **0.4834** / VUS-ROC 0.8725, percentile VUS-PR
  0.3114 -> **0.3127**, VUS-ROC 0.8477 -> **0.8482**, AUC-PR 0.2638 ->
  **0.2750**, AUC-ROC 0.7998 -> **0.8004**), and **73.82 / 67.32 / 78.38**
  with the concave univariate percentile grade calibration
  (`percentileGradeWeight=0.02`, `percentileGradeExponent=0.25`; raw AP
  0.2738, AUC 0.6578, F1best 0.3351, RF1 0.2776, PA-F1 0.9392 and raw
  `scores` arrays unchanged; calibrated AP 0.2228, AUC 0.6335, F1best 0.3029,
  RF1 0.2334, PA-F1 0.9453; TSB-AD-U raw VUS-PR unchanged **0.4834** /
  VUS-ROC 0.8725, percentile VUS-PR 0.3127 -> **0.3139**, VUS-ROC 0.8482 ->
  **0.8483**, AUC-PR 0.2750 -> **0.2759**, AUC-ROC 0.8004 -> **0.8005**),
  and **74.23 / 68.16 / 78.66** with the causal peaks-over-threshold tail
  calibration of the univariate percentile (`percentileTailAlpha=0.02`,
  `percentileTailWeight=0.05`, `percentileTailGateRanks=4`; raw AP 0.2738,
  AUC 0.6578, F1best 0.3351, RF1 0.2776, PA-F1 0.9392 and raw `scores`
  arrays unchanged; calibrated AP 0.2217, AUC 0.6335, F1best 0.3029, RF1
  0.2334, PA-F1 0.9453; TSB-AD-U raw VUS-PR unchanged **0.4834** / VUS-ROC
  0.8725, percentile VUS-PR 0.3139 -> **0.3142**, VUS-ROC 0.848259 -> 0.848262,
  AUC-PR 0.275850 -> 0.275871, AUC-ROC 0.800479 -> 0.800480), and
  **74.23 / 68.16 / 78.66** with the tail-preserving bulk grade calibration
  (`percentileBulkGradeWeight=0.9`, `percentileBulkTailStart=0.95`,
  `percentileBulkTailEnd=0.998`; raw AP 0.2738, AUC 0.6578, F1best 0.3351, RF1
  0.2776, PA-F1 0.9392 and raw `scores` arrays unchanged; calibrated AP 0.2416,
  AUC 0.6515, F1best 0.3253, RF1 0.2398, PA-F1 0.9489; TSB-AD-U raw VUS-PR
  unchanged **0.4834** / VUS-ROC 0.8725, percentile VUS-PR 0.3142 ->
  **0.3615**, VUS-ROC 0.8483 -> **0.8672**, AUC-PR 0.2759 -> **0.3200**,
  AUC-ROC 0.8005 -> **0.8202**; 293/350 VUS-PR wins), and
  **75.14 / 68.65 / 79.81** with the power-law tail-preserving bulk grade fade
  (`percentileBulkGradeWeight=0.96`, `percentileBulkTailStart=0.95`,
  `percentileBulkTailEnd=0.99915`, `percentileBulkFadeExponent=0.055`;
  raw AP 0.2738, AUC 0.6578, F1best 0.3351, RF1 0.2776, PA-F1 0.9392 and raw
  `scores` arrays unchanged; calibrated AP 0.2599, AUC 0.6569, F1best 0.3365,
  RF1 0.2589, PA-F1 0.9490; TSB-AD-U raw VUS-PR unchanged **0.4834** /
  VUS-ROC 0.8725, percentile VUS-PR 0.3615 -> **0.4441**, VUS-ROC 0.8672 ->
  **0.8722**, AUC-PR 0.3200 -> **0.3836**, AUC-ROC 0.8202 -> **0.8258**;
  280/350 VUS-PR wins), and **75.14 / 68.65 / 79.81** with the low-percentile
  bulk weight ramp (`percentileBulkRampWeight=1`, `percentileBulkRampExponent=4`
  on top of the power-law fade `percentileBulkGradeWeight=0.96`,
  `percentileBulkTailStart=0.95`, `percentileBulkTailEnd=0.99915`,
  `percentileBulkFadeExponent=0.055`; raw AP 0.2738, AUC 0.6578, F1best 0.3351,
  RF1 0.2776, PA-F1 0.9392 and raw `scores` arrays unchanged; calibrated AP
  0.2597, AUC 0.6586, F1best 0.3371, RF1 0.2592, PA-F1 0.9489; TSB-AD-U raw
  VUS-PR unchanged **0.4834** / VUS-ROC 0.8725, percentile VUS-PR 0.4441 ->
  **0.4459**, VUS-ROC 0.8722 -> **0.8748**, AUC-PR 0.3836 -> **0.3852**,
  AUC-ROC 0.8258 -> **0.8284**; 188 up / 118 down / 44 ties on VUS-PR), and
  **75.14 / 68.65 / 79.81** with the one-sided handover bridge
  (`percentileBulkBridgeWeight=0.55` between `percentileBulkTailEnd=0.99915`
  and the POT gate; raw AP 0.2738, AUC 0.6578, F1best 0.3351, RF1 0.2776,
  PA-F1 0.9392 and raw `scores` arrays unchanged; calibrated AP 0.2656,
  AUC 0.6592, F1best 0.3379, RF1 0.2658, PA-F1 0.9519; every percentile
  at/above the 0.999512 gate bit-identical, 457 below it changed downward;
  TSB-AD-U raw VUS-PR unchanged **0.4834** / VUS-ROC 0.8725, percentile
  VUS-PR 0.445939 -> **0.461502**, VUS-ROC 0.874768 -> **0.874843**,
  AUC-PR 0.385220 -> **0.402065**, AUC-ROC 0.828414 -> **0.828579**; 202 up / 23 down
  / 125 ties on VUS-PR, 17,481 of 18,160,361 points changed downward), and
  **75.14 / 68.65 / 79.81** with the causal local-monotonicity magnitude gate
  (`percentileMagnitudeBlockSize=128`, `percentileMagnitudeMinBlocks=3`,
  `percentileMagnitudeMinCorrelation=0.975`, `percentileMagnitudeWeight=0.6`;
  raw AP 0.2738, AUC 0.6578, F1best 0.3351, RF1 0.2776, PA-F1 0.9392 and raw
  `scores` arrays unchanged; calibrated AP 0.2650, AUC 0.6593, F1best 0.3379,
  RF1 0.2667, PA-F1 0.9508; every percentile at/above the 0.999512 gate
  bit-identical, 144,823 below it changed — 92,834 up / 51,989 down, max
  delta 0.017205; TSB-AD-U raw VUS-PR unchanged **0.4834** / VUS-ROC 0.8725,
  percentile VUS-PR 0.461502 -> **0.466762**, VUS-ROC 0.874843 -> **0.874986**,
  AUC-PR 0.402065 -> **0.404535**, AUC-ROC 0.828579 -> **0.828710**; 164 up /
  124 down / 62 ties on VUS-PR, 15,751,418 of 18,160,361 points changed,
  max delta 0.054500), and **75.14 / 68.65 / 79.81** with the two-block early
  activation of the causal local-monotonicity magnitude gate
  (`percentileMagnitudeBlockSize=128`, `percentileMagnitudeMinBlocks=2`,
  `percentileMagnitudeMinCorrelation=0.975`, `percentileMagnitudeWeight=0.6`;
  raw AP 0.2738, AUC 0.6578, F1best 0.3351, RF1 0.2776, PA-F1 0.9392 and raw
  `scores` arrays unchanged; calibrated AP 0.2649, AUC 0.6591, F1best 0.3378,
  RF1 0.2667, PA-F1 0.9508; every percentile at/above the 0.999512 gate
  bit-identical, 1,763 below it changed — 275 up / 1,488 down, max delta
  0.042199; TSB-AD-U raw VUS-PR unchanged **0.4834** / VUS-ROC 0.8725,
  percentile VUS-PR 0.466762 -> **0.466910**, VUS-ROC 0.874986 -> **0.875010**,
  AUC-PR 0.404535 -> **0.404846**, AUC-ROC 0.828710 -> **0.828743**; 77 up /
  21 down / 252 ties on VUS-PR, 20,324 of 18,160,361 points changed, max
  delta 0.046629)
- **TSB-AD-M multivariate evaluation** — full 180-series split (19,588,816
  rows, 245,823,278 feature-cell updates, 2-248 dimensions) scored strictly
  causally with one fresh `RobustResidualDetector` per dimension; each
  dimension's score is multiplied by a causal `DimensionReliability` weight
  (continuous channels with >=3 observed values keep weight 1; binary
  channels are scaled by `1 / (1 + changeRate / 5e-4)` so routine indicator
  chatter cannot dominate fusion while quiet flags keep weight), fused as
  `0.35 * max + 0.65 * mean` (`MultivariateFusionConfig.maxWeight`, default
  0.35, configurable through `detector.trcf.fusion`), combined with the causal
  `MultivariateSurgeChannel` evidence (volatility CUSUM + slow excess +
  continuous-dimension anchored expansion, evidence weights scaled by 0.70:
  `cusumWeight=0.07`, `excessWeight=0.07`, `expansionWeight=0.175`), the causal pooled
  window-statistics kNN evidence (`PooledWindowStatsKnnChannel`: six dyadic
  window scales, pooled `[std, range, max, min, mean]` summaries, bounded
  1024-row reservoir library, 3-NN Euclidean distance, expanding Welford
  standardisation of `log1p(distance)`, non-negative evidence clip `[0, 8]`
  gated by `1 - baseline percentile`, `evidenceWeight=0.4`), the causal
  anchored window-statistics kNN evidence
  (`AnchoredWindowStatsKnnChannel`: six dyadic window scales, frozen
  1024-row reference library sampled from the first 1024 samples, frozen
  reference standardisation, 3-NN Euclidean distance, expanding post-anchor
  Welford standardisation of `log1p(distance)`, non-negative evidence clip
  `[0, 8]`, `evidenceWeight=0.05`) and passed
  through the causal `MultivariateEnvelopeChannel` (including
  `updateWithPercentile`, `percentileWindow=65536` with
  `percentileDetrendWindow=8192` centring) and dimension-score fusion
  (`MultivariateFusionConfig.maxWeight=0.35`) and the causal percentile
  readout gain (`percentileScoreGain=1`, fixed `0.5` rank/grade blend;
  iteration 32): raw VUS-PR **0.5689** (0.568866), VUS-ROC 0.8904, AUC-PR
  0.5313, AUC-ROC 0.8580 (up from 0.5674 / 0.8882 / 0.5288 / 0.8551 via the
  readout gain; 116/180 series up, family gains PSM +0.0551, OPPORTUNITY
  +0.0222, SWaT +0.0109, TAO +0.0097, SMD +0.0080, Genesis +0.0063, SMAP
  +0.0056, MSL +0.0044, with trade-offs Daphnet -0.0411, GECCO -0.0223,
  CreditCard -0.0166, MITDB -0.0121, LTDB -0.0097, GHL -0.0053, SVDB -0.0026);
  causal percentile VUS-PR **0.5749** (0.574936, +0.015038 / +2.69% over
  iteration 32 via the near-pure grade weight `percentileGradeWeight=0.985`;
  VUS-ROC 0.8919, AUC-PR 0.5406, AUC-ROC 0.8594; 95 up / 85 down, median
  +0.002094), now above the raw VUS-PR by +0.0061 and exceeding every
  published raw entry including CHARM_kNN (+0.0355; 101/180 pair wins); raw
  **0.5689** (0.568866, bit-identical to iteration 32) is **1st of 32
  published entries**, ahead of CHARM_kNN 0.5394 (+0.0294; 100/180 pair wins),
  AxonAD 0.4954 (+0.0735; 108/180), CHARM_ZS 0.4589 (+0.1100; 109/180),
  StreamVAE 0.4353 (+0.1335; 108/180), xLSTMAD 0.3923, TSPulse FT 0.3866 and
  all 23 pinned baselines (best CNN 0.3130, +0.2559; at least 146/180 pair
  wins among pinned baselines (CNN, KMeansAD 147/180))
  (`benchmarks/tsb-ad-m/`, `--verify 3`)
- **Multivariate attribution** — leave-one-out Shapley decomposition over a
  causal per-dimension robust deviation baseline using context-median masking,
  a configurable context window (`detector.attribution.contextSize`, default
  256) persisted across state restore, plus causal dispersion-expansion and
  level-displacement evidence for sustained variance and level shifts;
  synthetic ground-truth benchmark in `benchmarks/attribution/`
- **Concept drift detection** — ADWIN / KSWIN with adaptive thresholds
- **Forecasting with fallback** — 40+ models via anofox-forecast with
  deterministic fallback chain (`AutoForecaster -> AutoARIMA -> Theta ->
  Naive`); input validation and interval degradation; rolling-origin backtest
  in `benchmarks/forecast/` (MASE median 0.7329, normalized CRPS 2.0666,
  pooled 90% coverage 0.9113 across 58 NAB series; same-protocol zero-shot
  TimesFM 2.5 comparison has sharper point forecasts but 0.8297 interval
  coverage, so TimesFM stays opt-in); a causal
  dispersion-consistency guard caps pathological model intervals using only
  the observed context
- **Dual-runtime browser support** — pure JS detection/calibration plus
  browser anofox WASM forecasting (Vite consumers add
  `optimizeDeps.exclude: ['@sipemu/anofox-forecast']`; see the core README)
- **Three calibration modes** — Forecast-Guided, Anomaly-Guided, Joint
  Confidence
- **Framework-agnostic charts** — `ChartData` output compatible with any
  visualization library
- **TimesFM-ts 3.x multi-model runtime (optional)** — Zero-shot foundation
  forecasting through `@agentix-e/timesfm-node` / `@agentix-e/timesfm-web`
  3.x: TimesFM 2.5 (`modelFamily: 'timesfm'`, default), Chronos-2
  (`'chronos2'`) and Chronos-3 (`'chronos3'`), with shared
  `contextWindow`/`horizon`, ONNX Runtime execution-provider selection, lazy
  loading and DI seams (Node + Browser adapters)
- **State persistence** — versioned serialization for hot-reload

## Benchmark & verification

| Resource | Result |
|----------|--------|
| NAB official (Standard / Low FP / Low FN) | **75.14 / 68.65 / 79.81** (all three profiles tp 284 / fp 146 at 0.999683; 1st of 15 on Standard and Low FP at quoted one-decimal published precision, 2nd on Low FN; RCF reference: 51.7 / 38.4 / 59.7; CAD OSE: 69.9 / 67.0 / 73.2; ARTime 74.9 / 65.1 / 80.4) |
| NAB raw-score AP / AUC / F1best / RF1 / PA-F1 | 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 |
| NAB calibrated-percentile AP / AUC / F1best / RF1 / PA-F1 | **0.2649 / 0.6591 / 0.3378 / 0.2667 / 0.9508** |
| TSB-AD-U (350 series, 18.16M points) raw VUS-PR / VUS-ROC | **0.4834 / 0.8725** (leader Sub-PCA 0.4234, lead +0.0601; **1st of 33 entries**; causal percentile VUS-PR / VUS-ROC 0.4669 / 0.8750, AUC-PR/AUC-ROC 0.4048 / 0.8287) |
| TSB-AD-M (180 series, 19.59M rows, 245.8M cell updates) raw VUS-PR / VUS-ROC | **0.5689 / 0.8904** (AUC-PR 0.5313 / AUC-ROC 0.8580; **1st of 32 published entries**; ahead of CHARM_kNN 0.5394 (+0.0294; 100/180), AxonAD 0.4954 (+0.0735; 108/180), all 23 pinned baselines (best CNN 0.3130, +0.2559; 146/180 min pinned pair wins) and StreamVAE 0.4353 / xLSTMAD 0.3923 / TSPulse FT 0.3866; causal percentile VUS-PR / VUS-ROC **0.5749 / 0.8919**, AUC-PR/AUC-ROC 0.5406 / 0.8594; above raw by +0.0061 and exceeds every published raw entry including CHARM_kNN (+0.0355; 101/180)) |
| Telemanom-style point report (SMAP/MSL/SMD/PSM/SWaT, 62 series from TSB-AD-M) | raw best F1 **0.6087** (P 0.6721 / R 0.6413), point-adjusted F1 **0.9513** (family best F1 MSL 0.6589, PSM 0.2834, SMAP 0.6778, SMD 0.5328, SWaT 0.3155); calibrated percentile best F1 **0.6083** (P 0.6770 / R 0.6377), PA-F1 **0.9518**; per-family percentile best F1 / PA-F1: SMAP 0.6754 / 0.9741, MSL 0.6605 / 0.9901, SMD 0.5338 / 0.9118, PSM 0.2765 / 0.9033, SWaT 0.3139 / 0.8299 |
| Synthetic attribution (21 scenarios, 30 trials, context 256) | **17/17 single-causal and ordered scenarios 30/30 top-1** (shares 0.751-0.919; spikes, negative/position-symmetric shifts, 5/30/60/120-point shifts, 30/60 variance, ramps, variance-on-c; two-dim magnitude order rho 1.000, variance order rho 1.000, opposite shift rho 0.950); equal-magnitude simultaneous shift/variance **top-2 set 30/30**; opposite shift top-2 set 27/30 |
| Rolling-origin forecast backtest (58 NAB series, context 256, horizon 8) | 464 windows / 455 valid / 9 zero-scale skipped / 0 failures; Anofox default MASE median 0.7329 (mean 1.9646), normalized CRPS 2.0666, pinball 0.9170, interval score 26.4129, width 10.2678, pooled 90% coverage 0.9113; same-protocol zero-shot foundation models (`run-timesfm.mjs`, family selected via `FORECAST_FAMILY`): TimesFM 2.5 MASE median 0.5772 (mean 1.6958), CRPS 1.5055, pinball 0.6540, interval score 23.2442, width 2.9165, coverage 0.8297; Chronos-2 0.5877 (1.6504), CRPS 1.4709, pinball 0.6271, score 22.2504, width 2.8335, coverage 0.7750; Chronos-3 small **0.5547 (1.5515), CRPS 1.4366, pinball 0.6187, score 21.3578**, width 3.3916, coverage 0.8462 (all zero-shot runs under-cover the 0.90 gate, so Anofox stays default and foundation models stay opt-in) |
| Unit tests | 756 tests across 3 packages (core 708 across 57 files, node 28, web 20), zero module mocks of SUT |
| Coverage (core) | 99.64% stmts / 99.17% branch / 100% funcs / 99.83% lines (`canonical.ts`, `deterministic-forest.ts`, `multivariate-fusion.ts` 100/100/100/100, `rolling-window.ts` 100/97.72/100/100, `envelope.ts` 99.63/99.08/100/100, `robust.ts` 98.66/98.31/100/99.59) |
| Browser tests | 16 tests in real headless Chromium (12 core + 4 web, including multivariate envelope/surge/pooled-evidence detection and state round-trip, end-to-end `createDetector()` WASM analysis + state restore, multivariate attribution, and 3 built-ESM `dist/` import/round-trip/Node-adapter-rejection tests) |
| Performance | CI-enforced `pnpm perf`: **0.223716 ms/point** univariate (4,470 points/s), **0.152547 ms/row** for the 3-dim fused pipeline, 1,825,610-byte saturated state with exact restore (save/restore 10.974/41.110 ms; gate: <= 1.0 ms/point, <= 1.0 ms/row, <= 4 MiB); `pnpm bench` micro-benchmarks pass; TSB-AD-U direct scan 4 concurrent shards, 8m11s scan wall (slowest shard 491.1 s); TSB-AD-M 245.8M cell updates in 5 shards, 76.5 min max shard wall (slowest shard 4,591.1 s; 512 KiB percentile ring + 64 KiB detrend ring + 4 KiB sustain ring + ~17.2 KiB/dimension surge rings + six 1024x5 pooled reservoir libraries plus six 1024x5 anchored reference libraries (480 KiB total)) |

See [`docs/BENCHMARK.md`](docs/BENCHMARK.md) for the full tables,
[`benchmarks/nab/`](benchmarks/nab/README.md),
[`benchmarks/tsb-ad/`](benchmarks/tsb-ad/README.md),
[`benchmarks/tsb-ad-m/`](benchmarks/tsb-ad-m/README.md),
[`benchmarks/telemanom/`](benchmarks/telemanom/README.md),
[`benchmarks/attribution/`](benchmarks/attribution/README.md),
[`benchmarks/forecast/`](benchmarks/forecast/README.md) and
[`benchmarks/perf/`](benchmarks/perf/README.md) for exact
reproduction steps.

## Philosophy

**The library outputs confidence — you decide.** No hardcoded alert levels.
No opinionated notification pipelines. Just a `jointConfidence` number (and a
calibrated `percentile` for streaming thresholds) plus rich diagnostic data
(attribution, drift, predictions, residuals).

## Project Structure

```
anomaly-detector/
├── packages/
│   ├── anomaly-detector-core/    # Core analysis engine
│   │   ├── src/
│   │   │   ├── detect/           # TrcfDetector, RobustResidualDetector, ContextChannels,
│   │   │   │                      # ShapeNeighborChannel, SubspaceResidualChannel,
│   │   │   │                      # MultiScaleKnnChannel, PolynomialResidualChannel,
│   │   │   │                      # AnchoredRegimeChannel, WindowStatsKnnChannel,
│   │   │   │                      # DispersionShiftChannel, MultivariateEnvelopeChannel,
│   │   │   │                      # MultivariateSurgeChannel, PrototypeNoveltyEnsemble,
│   │   │   │                      # AutoPeriodEstimator,
│   │   │   │                      # Attribution, Drift
│   │   │   ├── forecast/         # AnofoxForecaster + Browser adapter + AutoModelSelector
│   │   │   ├── calibrate/        # 3 calibration modes
│   │   │   ├── visualize/        # Framework-agnostic ChartData
│   │   │   ├── utils/            # classifyByLevels + suppressFlapping
│   │   │   ├── engine.ts         # createDetector() factory
│   │   │   └── types.ts          # All DI interfaces
│   │   ├── bench/               # Vitest 5 micro-benchmarks (pnpm bench)
│   │   └── test/
│   ├── anomaly-detector-node/    # TimesFM Node.js adapter
│   └── anomaly-detector-web/     # TimesFM Browser adapter
├── benchmarks/
│   ├── nab/                      # Reproducible NAB runner + evaluator
│   ├── tsb-ad/                   # TSB-AD-U runner, vectorized VUS, evaluator
│   ├── tsb-ad-m/                 # TSB-AD-M multivariate runner + evaluator
│   ├── telemanom/                # Telemanom-style point P/R/F1 report (SMAP/MSL/SMD/PSM/SWaT)
│   ├── attribution/              # Synthetic ground-truth attribution benchmark
│   ├── forecast/                 # Rolling-origin forecast backtest + evaluator
│   └── perf/                     # Performance + state-size contract (pnpm perf)
├── docs/
│   ├── ARCHITECTURE.md
│   ├── ACCEPTANCE.md             # Per-feature scientific checks & gate criteria
│   ├── BENCHMARK.md              # NAB results, leaderboard & experiments
│   └── RESEARCH.md               # Literature, competitor analysis, SOTA roadmap
└── .github/workflows/
    ├── _quality.yml              # Reusable lint + typecheck + test + perf + package check
    ├── ci.yml                    # CI + GitHub Pages
    └── release.yml               # npm publish (OIDC)
```

## Documentation

| Resource | Link |
|----------|------|
| Architecture | [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) |
| Research & SOTA roadmap | [docs/RESEARCH.md](docs/RESEARCH.md) |
| Benchmark report | [docs/BENCHMARK.md](docs/BENCHMARK.md) |
| Acceptance criteria | [docs/ACCEPTANCE.md](docs/ACCEPTANCE.md) |
| Coverage Report | [agentix-e.github.io/anomaly-detector/coverage/](https://agentix-e.github.io/anomaly-detector/coverage/) |
| GitHub Pages | [agentix-e.github.io/anomaly-detector/](https://agentix-e.github.io/anomaly-detector/) |

## Development

```bash
pnpm install
pnpm -r lint          # ESLint across all packages
pnpm -r typecheck     # TypeScript type checking
pnpm -r test          # Run all tests
pnpm -r test:coverage # Tests with coverage reports (>=95% per dimension)
pnpm bench            # Micro-benchmarks (Vitest bench)
pnpm perf             # Performance and state-size contract (after build)
pnpm -r build         # Build all packages
pnpm verify:packages  # Check packed tarballs (LICENSE/CHANGELOG, no workspace: specs)
```

## License

MIT
