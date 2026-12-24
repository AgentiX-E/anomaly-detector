# Changelog

All notable changes to `@agentix-e/anomaly-detector-core` are documented here.

## 2.0.0 — 2026-12-24

Major release aligned with the TimesFM-ts 3.x multi-model runtime. Detection
runtime, calibration behavior and benchmark metrics are unchanged from 1.0.0.

### Platform adapter contracts

- `DetectorConfig.forecaster.timesfm` accepts the TimesFM-ts 3.x model-family
  selector (`modelFamily?: 'timesfm' | 'chronos2' | 'chronos3'`, default
  `'timesfm'`) and `intraOpNumThreads?: number` for the Node ONNX Runtime
  engine; the core still has no TimesFM dependency and the fields are consumed
  only by the optional Node/Web adapters.
- The injected `modelInstance` union accepts both the TimesFM `forecast(horizon,
  inputs)` shape and the Chronos `forecast({ horizon, targets })` shape.

## 1.0.0 — 2026-12-21

First public release.

### Detection

- Streaming anomaly detection via RRCF (`TrcfDetector`) and the strictly causal
  robust residual detector: rolling median/IQR point z, seasonal phase residual
  with online period inference, first-difference shift z, contextual
  window-mean / shape / linear-trend channels, causal subsequence-neighbour
  distance, causal window-subspace residual, multi-scale fuzzy-ART
  prototype-novelty ensemble, five-scale causal subsequence kNN, causal local
  polynomial residual, anchored regime-shift detection, window-statistics kNN,
  RLS AR residual and anchored dispersion-collapse channels. The reported
  univariate causal percentile blends a concave power of the saturating grade
  into the rank calibration: `RobustConfig.percentileGradeExponent` (default
  `0.25`, validated finite and `> 0`) and `RobustConfig.percentileGradeWeight`
  (default `0.02`, validated in `[0, 1]`; `0` recovers pure rank calibration,
  exponent `1` recovers the linear blend) without changing `score` or
  `grade`. In the extreme rank tail (top `percentileTailGateRanks`, default
  `4`, order statistics of the calibration window; validated non-negative
  integer, `0` disables the gate) the percentile is further recalibrated by a
  causal peaks-over-threshold generalized Pareto tail model
  (`percentileTailAlpha` default `0.02` in `(0, 0.5)`,
  `percentileTailWeight` default `0.05` in `[0, 1]`, `0` disables; method of
  moments on strictly past window excesses). Below the tail the rank plateau
  is blended towards the saturating grade with a power-law tail-preserving
  fade: `RobustConfig.percentileBulkGradeWeight` (default `0.96`, validated in
  `[0, 1]`; `0` disables), `percentileBulkTailStart` (default `0.95`, validated
  in `[0, 1)`), `percentileBulkTailEnd` (default `0.99915`, validated in
  `(start, 1]`) and `percentileBulkFadeExponent` (default `0.055`, validated
  finite and `> 0`), full strength up to `start`, ramping from
  `percentileBulkRampWeight` (default `1`, validated in `[0, 1]`) at
  percentile 0 along `percentileBulkRampExponent` (default `4`, validated
  finite and `> 0`) to the bulk weight at the start, and
  `((end - p) / (end - start)) ^ exponent` fading to zero at `end` so the
  extreme tail is unchanged. Between `end` and the POT tail gate
  `1 - percentileTailGateRanks / calibrationWindow` a one-sided handover
  bridge (`percentileBulkBridgeWeight`, default `0.55`, validated in
  `[0, 1]`; `0` disables) pulls rank-inflated percentiles toward the grade
  ordering only when `grade < percentile`, without ever lifting a value into
  the gate. Below the gate a causal local-monotonicity refinement can move the
  percentile toward the saturating grade magnitude: the detector accumulates
  raw `score` and base percentile in blocks of `percentileMagnitudeBlockSize`
  observations (default `128`, validated integer `>= 16`), averages completed
  blocks' Pearson correlation, and once at least `percentileMagnitudeMinBlocks`
  blocks (default `2`, validated integer `>= 1`; the iteration-43 two-block early
  activation lowers the default from 3 to 2) reach the running threshold
  `percentileMagnitudeMinCorrelation` (default `0.975`, validated in `[0, 1]`)
  applies
  `percentile += percentileMagnitudeWeight * (min(grade * tailGate, cap) - percentile)`
  (default `0.6`, validated in `[0, 1]`; `0` disables), clamped strictly below
  `tailGate` so the POT tail and global thresholds stay unchanged; the
  accumulators are persisted in state and legacy snapshots reset them.
  None of these calibrations change `score` or `grade`.
- Causal multivariate path: per-dimension reliability weighting, configurable
  dimension-score fusion (`MultivariateFusionConfig.maxWeight`, default 0.35,
  i.e. `0.35 * max + 0.65 * mean`; validated by
  `normalizeMultivariateFusionConfig`, exposed through
  `detector.trcf.fusion`), warmup
  envelope channel with activity-gated fusion, percentile blending (trailing
  local rank of the de-trended fused score with the saturating grade via
  `percentileGradeWeight=0.985`, with the pooled-evidence importance gate fixed
  at `0.5` so the weight only affects the reported percentile, and a causal
  percentile score readout gain
  `score * (1 + percentileScoreGain * readoutPercentile)` with
  `percentileScoreGain=1` and a fixed `0.5` rank/grade readout blend so the
  emitted score stays independent of `percentileGradeWeight`), a
  causal sustained-evidence plateau envelope (`sustainWindow=512`,
  `sustainStrength=0.4`), volatility-CUSUM / slow-baseline excess /
  dispersion-expansion surge channel (evidence weights `cusumWeight=0.07`,
  `excessWeight=0.07`, `expansionWeight=0.175`), a causal pooled window-statistics
  kNN evidence channel (`PooledWindowStatsKnnChannel`, gated by the baseline
  percentile), a causal anchored window-statistics kNN evidence channel
  (`AnchoredWindowStatsKnnChannel`, frozen 1024-sample reference library,
  3-NN log-distance novelty standardised by post-anchor expanding Welford
  moments, `evidenceWeight=0.05`), and leave-one-out Shapley attribution over a bounded causal
  context (`detector.attribution.contextSize`, default 256, persisted in
  state) with context-median masking and reliability-weighted additive direct
  evidence: causal dispersion expansion (`DispersionShiftChannel.recentStdDev`,
  `RobustResidualDetector.dispersionExpansion`) and context level
  displacement (`contextDisplacementEvidence`), validated on a 21-scenario
  synthetic stress benchmark.
- Concept drift detection (ADWIN / KSWIN) with adaptive threshold adjustment.

### Forecasting and calibration

- Multi-model forecasting through `anofox-forecast` (40+ models) with automatic
  model selection, plus opt-in TimesFM adapters in the Node and Web packages.
- Forecast-guided, anomaly-guided and joint-confidence calibrators; causal
  percentile calibration; flapping suppression and level classification.

### Reproducibility and API contracts

- Deterministic mode: `createDetector({ deterministic: true })` seeds the
  Random Cut Forest (shared `detector.trcf.randomSeed`, default `42`, positive
  integer) so RCF-derived values and `confidence` are reproducible across
  processes. In deterministic mode `confidence` excludes the RNG-derived RCF
  term on the robust path (`max(grade, grade > threshold ? 1 : 0)`) and uses
  the seeded RCF grade otherwise; emitted `detectedAt`, `analyzedAt` and
  `predictedAt` derive from input timestamps instead of the wall clock.
- `analyze(point, context, { includeTimestamps: false })` sets `analyzedAt` to
  the sentinel `0`; `stripVolatile(result)` returns a copy without
  `detectedAt`/`analyzedAt`/`predictedAt`; `canonicalJson(value, { precision? })`
  serialises plain results with sorted keys and 15-significant-digit numeric
  rounding (precision integer in `[1, 21]`) for stable digests. Both helpers
  are exported from the root and `./utils`.
- Documented contracts: 32-point fixed `0.8` warm-up threshold then
  `max(0.5, quantile(1 - anomalyRate))` over 512 trailing grades; forecast
  horizon `max(1, min(32, floor(context.length / 4)))`, short-context skip,
  dispersion-capped intervals without `q10 <= predicted <= q90` reordering,
  and the opt-in TimesFM dynamic-import path (no core dependency).

### Tooling

- Framework-agnostic visualization output (`ChartData`), deterministic state
  serialization and restore, dual ESM/CJS builds with type declarations.
- Browser-safe shared entry points: `AnofoxForecaster` lazily loads Node
  built-ins (`node:module`, `node:fs/promises`) inside `getWasmModule()` and
  rejects in browsers with migration guidance toward
  `BrowserAnofoxForecaster`; CJS output uses tsup shims for `import.meta.url`;
  `pnpm verify:packages` runtime-imports every ESM and CJS entry point, and
  real-Chromium tests cover 12 core tests including 3 built-ESM `dist/` tests.
- Benchmarks: NAB Standard 75.14 (Low FP 68.65, Low FN 79.81; calibrated
  self-metrics AP 0.2649, AUC 0.6591, F1best 0.3378, RF1 0.2667, PA-F1
  0.9508), TSB-AD-U raw VUS-PR 0.4834 (1st of 33 published entries; calibrated
  percentile VUS-PR 0.4669, VUS-ROC 0.8750, AUC-PR 0.4048, AUC-ROC 0.8287),
  TSB-AD-M raw VUS-PR 0.5689 (1st of 32 published
  entries; causal percentile 0.5749 (above raw by +0.0061); raw lead over CHARM_kNN +0.0294 with
  100/180 pair wins, telemanom raw best F1 0.6087 / PA-F1 0.9513 and
  percentile best F1 0.6083), synthetic attribution benchmark
  (`benchmarks/attribution/`) and rolling-origin forecast backtest
  (`benchmarks/forecast/`: MASE median 0.7329, normalized CRPS 2.0666,
  interval score 26.4129, pooled 90% coverage 0.9113 under the causal
  interval dispersion guard).
  See the repository `docs/BENCHMARK.md` for full tables.
- Performance contract: `pnpm perf` (`benchmarks/perf/run.mjs`) enforces
  univariate <= 1.0 ms/point (measured 0.223716 ms/point), 3-dimension
  multivariate <= 1.0 ms/row (0.152547 ms/row) and saturated persisted state
  <= 4 MiB (1,825,610 bytes) with exact restore; `pnpm bench` runs the
  Vitest benchmark suite in `bench/detect.bench.ts`; CI runs a dedicated
  `performance` job.
