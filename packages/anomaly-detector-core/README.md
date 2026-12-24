# @agentix-e/anomaly-detector-core

> Core anomaly detection engine for time-series — RRCF detection, multi-model forecasting, attribution, drift detection, and framework-agnostic visualization. Dual-runtime (Node.js + Browser).

[![npm](https://img.shields.io/npm/v/@agentix-e/anomaly-detector-core?color=blue)](https://www.npmjs.com/package/@agentix-e/anomaly-detector-core)
[![CI](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml/badge.svg)](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/badge/coverage-report-blue)](https://agentix-e.github.io/anomaly-detector/coverage/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/AgentiX-E/anomaly-detector/blob/master/LICENSE)

## Overview

`@agentix-e/anomaly-detector-core` is the engine powering the anomaly-detector
ecosystem. It provides:

- **Streaming anomaly detection** via RRCF (`TrcfDetector`) and the causal robust residual detector with point/seasonal/diff/context/window-mean/shape/trend/neighbor/prototype-novelty/window-subspace/multi-scale-subsequence-kNN/local-polynomial-residual/anchored-regime-shift channels plus a causal window-statistics kNN channel (`WindowStatsKnnChannel`: six dyadic raw-window scales with five summary statistics, causal Welford feature normalisation and a bounded 128-summary library), a causal RLS AR residual channel (`ArResidualChannel`: order-8 first-difference predictor with robust residual z-score and a past-only predictability ratio), and an anchored dispersion-collapse channel (`DispersionShiftChannel`: trailing log-standard-deviation over 32 samples standardised one-sided against a frozen 1024-sample warmup anchor with a provisional half-warmup anchor), gated capped-collective, kNN-novelty, polynomial-residual, regime-shift, predictability-gated AR residual and calibrated-percentile promotion views (`statsKnnView` promotes only the causal percentile under extreme-tail or sustained-collective corroboration; `score` is never modified; `arView` releases AR evidence scaled by the causal predictability ratio; `DispersionShiftChannel` enters both linear and capped-collective scoring at `weights.dispersion=0.2`, `minDeviation=1.7`; the reported univariate percentile blends a configurable concave grade power `pow(grade, percentileGradeExponent)` (default exponent `0.25`) into the causal rank calibration with `percentileGradeWeight` (default `0.02`), applies the causal POT tail calibration and a power-law tail-preserving bulk grade fade with `percentileBulkGradeWeight` (default `0.96`) from `percentileBulkTailStart` (0.95) via exponent `percentileBulkFadeExponent` (default `0.055`) to `percentileBulkTailEnd` (0.99915), ramping from `percentileBulkRampWeight` (default `1`) along exponent `percentileBulkRampExponent` (default `4`) below the tail start, and bridging the handover gap before the POT gate with a one-sided `percentileBulkBridgeWeight` (default `0.55`) pull toward the grade only when `grade < percentile`, and refining below-gate values toward `min(grade * tailGate, cap)` by `percentileMagnitudeWeight` (default `0.6`) only while causal running score/percentile block correlation (block size `percentileMagnitudeBlockSize` default `128`, at least `percentileMagnitudeMinBlocks` default `2` blocks, mean >= `percentileMagnitudeMinCorrelation` default `0.975`) confirms local monotonicity) — sub-millisecond per point; autocorrelation-inferred seasonal periods are down-weighted by `autoPeriod.trustWeight` (default `0.3`) while explicit/timestamp cycles keep full weight
- **Multi-model forecasting** via anofox-forecast (40+ models: ARIMA, ETS, Theta, TBATS, GARCH, VAR) with a
  deterministic fallback chain and a causal dispersion-consistency guard on
  10/90% intervals (model intervals wider than `1.2 * sigma_context * (1 + 0.15 * (h - 1))`
  per side are capped using only the observed context)
- **Auto model selection** based on data characteristics (trend, seasonality, intermittency)
- **Three calibration modes**: Forecast-Guided, Anomaly-Guided, Joint Confidence
- **Leave-one-out Shapley attribution** for multivariate anomaly root cause analysis
- **Concept drift detection** via ADWIN / KSWIN with adaptive threshold adjustment
- **Framework-agnostic visualization** output (`ChartData`) compatible with any charting library
- **DI-ready architecture** — inject custom detectors, forecasters, or calibrators via `createDetector(config)`

All components are platform-agnostic. Platform-specific adapters (TimesFM for Node.js / Browser)
live in the corresponding entry packages.

## Installation

```bash
npm install @agentix-e/anomaly-detector-core
```

Requires **Node.js >= 22** or a modern browser with WebAssembly support.

### Browser bundling note (Vite)

The browser forecaster loads the `anofox_forecast_js_bg.wasm` binary relative
to the `@sipemu/anofox-forecast` module URL. Vite's dependency pre-bundling
rewrites that URL to a `.vite/deps` chunk where the binary does not exist, so
add the package to `optimizeDeps.exclude` in `vite.config.ts`:

```ts
export default defineConfig({
  optimizeDeps: {
    exclude: ['@sipemu/anofox-forecast'],
  },
})
```

This is the same configuration used by this repository's real-Chromium
browser tests (`vitest.browser.config.ts`). Alternatively, inject a custom
loader into `BrowserAnofoxForecaster` that supplies the WASM URL or bytes.

### Node-only `AnofoxForecaster`

The shared `@agentix-e/anomaly-detector-core/forecast` entry can be imported
in browser bundles without errors: `AnofoxForecaster` loads `node:module` and
`node:fs/promises` lazily on first use. It is a Node.js adapter only — calling
`forecast()` in a browser rejects with an actionable error that points to
`BrowserAnofoxForecaster`. The package ships dual ESM/CJS builds (tsup `shims`
rewrites `import.meta.url` in CJS), and `pnpm verify:packages` runtime-imports
every published entry point.

## Quick Start

```ts
import { createDetector } from '@agentix-e/anomaly-detector-core'

// Zero-config startup — auto-selects the best forecaster
const detector = createDetector()

const history = [
  { value: 50, timestamp: Date.now() - 60000 },
  { value: 51, timestamp: Date.now() - 30000 },
]
const current = { value: 95, timestamp: Date.now() }

const result = await detector.analyze(current, history)

console.log(result.jointConfidence)   // 0.0–1.0
console.log(result.score)             // raw anomaly score
console.log(result.scorePercentile)   // causal percentile in [0, 1]
console.log(result.attribution)       // per-dimension contribution
console.log(result.driftDetected)     // whether drift was detected
console.log(result.driftDetails)      // optional drift details
console.log(result.residual)          // normalised forecast residual
console.log(result.intervalBreached)  // whether the point breached q10/q90
console.log(result.calibrationMode)   // 'forecast-guided' | 'anomaly-guided' | 'joint'

if (result.jointConfidence > 0.95) {
  // Your alert logic — library outputs confidence, you decide the threshold
}
```

### Reproducible outputs and runtime contracts

By default the upstream Random Cut Forest derives its seed from the wall clock
and results carry wall-clock timestamps. Pass `deterministic: true` to make
every emitted value a pure function of the input stream, configuration and
`detector.trcf.randomSeed` (default `42`):

```ts
import {
  createDetector,
  canonicalJson,
  stripVolatile,
} from '@agentix-e/anomaly-detector-core'

const detector = createDetector({ deterministic: true })
const result = await detector.analyze(point, history, {
  includeTimestamps: false,
})
const digest = canonicalJson(stripVolatile(result))
```

**Stable result contract.**

| Field group | Default mode | `deterministic: true` |
|---|---|---|
| `isAnomaly`, `grade`, `score`, `scorePercentile`, `threshold`, `attribution`, `driftDetected`, `driftDetails`, `predicted`, `q10`, `q90`, `horizon`, `jointConfidence`, `residual`, `intervalBreached`, `calibrationMode`, `forecasterUsed` | Pure functions of the processed stream, config and forecaster model; robust fields do not depend on RCF randomness | Same, with the RCF forest seeded from `randomSeed` |
| `confidence` / `detectionConfidence` | Robust path blends `raw.confidence * 0.5` from the RCF; varies across processes because upstream seeds from `Date.now()` | Robust path uses `max(grade, grade > threshold ? 1 : 0)` only (RNG term removed); with `robust: false` uses the seeded RCF grade |
| `metadata.trcfScore`, `metadata.trcfGrade` | RCF diagnostics; vary across processes | Seeded and reproducible across processes for the same stream |
| `detectedAt`, `analyzedAt`, `predictedAt` | Volatile wall-clock `Date.now()` | Input timestamps: point timestamp for detection/analysis, last finite context timestamp for forecast |
| `analyze(..., { includeTimestamps: false })` | Sets `analyzedAt` to the sentinel `0` | Same |

`setState` restores all causal robust channels, thresholds, score history and
the deterministic config (`deterministic`, `randomSeed`). Upstream `trcf-ts`
exposes no forest checkpoint, so the RCF itself restarts on the next point;
exclude `metadata` (or use `stripVolatile`/`canonicalJson`) when comparing
digests that span a restore.

`canonicalJson(value, { precision? })` serialises plain result objects to
compact JSON with lexicographically sorted keys at every depth, arrays kept in
order, numbers rounded to `precision` significant digits (default `15`,
integer in `[1, 21]`), `-0` normalised to `0`, non-finite numbers mapped to
`null`, and `undefined`/function/symbol object properties omitted (array slots
become `null`) like `JSON.stringify`. `stripVolatile(result)` returns a shallow
copy without `detectedAt`, `analyzedAt` and `predictedAt`. Both are exported
from the root and from `@agentix-e/anomaly-detector-core/utils`.

**Warm-up contract.** The adaptive threshold is fixed at `0.8` for the first
32 processed points. From the 33rd processed point onward it is
`max(0.5, quantile(1 - anomalyRate))` over the trailing grades in a rolling
window of 512 (default `anomalyRate = 0.005`). On the robust path a point is
flagged when `grade > threshold && grade > 0` (multivariate also flags when
`raw.isAnomaly`). Only the robust path records grades, so with
`detector.trcf.robust: false` the threshold stays `0.8`. Feed at least 32
baseline points before evaluating anomalies; the rule applies to `detect()`
and `analyze()` alike.

**Forecast contract.** `analyze(point, context)` derives
`horizon = max(1, min(32, floor(context.length / 4)))` when the sanitized
context has at least 2 finite points; otherwise it skips forecasting
(`horizon: 0`, `predicted: [point.value]`, empty `q10`/`q90`,
`forecasterUsed: 'none'`). Direct `forecast(context, horizon)` requires at
least 2 finite points and an integer `horizon >= 1` (`RangeError` otherwise).
Model intervals are forwarded length-matched to `predicted` or emptied; the
causal dispersion cap clamps each side at
`1.2 * sigma_context * (1 + 0.15 * (h - 1))` independently, preserving
asymmetry. The core does **not** reorder bounds to enforce
`q10 <= predicted <= q90`; the forecast-guided calibrator treats an interval
as valid only when `q90 >= q10`, and `intervalBreached` requires both bounds.
The core package has no TimesFM dependency: it uses anofox or an injected
`forecaster.adapter`. `createNodeDetector` / `createWebDetector` wire a
multi-model TimesFM-ts 3.x adapter when `forecaster.type === 'timesfm'`
(`forecaster.timesfm.modelFamily`: `'timesfm'` TimesFM 2.5 default,
`'chronos2'`, or `'chronos3'`), and that adapter lazily imports
`@agentix-e/timesfm-node` / `@agentix-e/timesfm-web` on first forecast;
default and anofox paths never load it.

### With Custom Configuration

```ts
import { createDetector } from '@agentix-e/anomaly-detector-core'

const detector = createDetector({
  // Disable auto model selection and pin a specific anofox model
  forecaster: {
    type: 'anofox',
    anofox: {
      autoSelect: false,
      forceModel: 'ThetaForecaster',
    },
  },
  // Tune joint-confidence weights (mode: 'forecast-guided' by default)
  calibrator: {
    mode: 'joint',
    jointWeights: { grade: 0.4, spread: 0.3, hitRate: 0.2, drift: 0.1 },
  },
  // Retain more (or fewer) recent points for attribution baselines
  detector: {
    attribution: { enabled: true, contextSize: 256 },
  },
  // Hook into analysis lifecycle
  hooks: {
    onAnomaly: (result) => console.warn('Anomaly detected:', result.score),
  },
})
```

### Multivariate Detection

```ts
const detector = createDetector()

// Data points with multiple dimensions
const point = {
  value: 100,
  timestamp: Date.now(),
  dimensions: { cpu: 90, memory: 85, disk_io: 40 },
}

const result = await detector.analyze(point, history)
// result.attribution → [{ dimension: 'cpu', contribution: 0.72, confidence: 0.6 }, ...]
// Pass attribution: { enabled: true, contextSize: 256 } to tune the causal
// context window used for the leave-one-out baseline medians.
```

The multivariate path additionally fuses causal `MultivariateSurgeChannel`
evidence, gated `PooledWindowStatsKnnChannel` evidence and ungated
`AnchoredWindowStatsKnnChannel` evidence (six dyadic scales, frozen
1024-sample reference library, 3-NN log-distance novelty standardised by
expanding post-anchor Welford moments) before `MultivariateEnvelopeChannel`
computes the score and calibrated percentile; per-dimension weighted scores are
combined as `0.35 * max + 0.65 * mean` (`fusion.maxWeight`, default `0.35`).
Surge evidence weights default to `cusumWeight=0.07`, `excessWeight=0.07`,
`expansionWeight=0.175`, the percentile blend defaults to
`percentileGradeWeight=0.985`, and the emitted score carries a causal
percentile readout gain `score * (1 + percentileScoreGain * readoutPercentile)`
with `percentileScoreGain=1` (fixed `0.5` rank/grade blend weight, so the
score remains independent of `percentileGradeWeight`; setting the gain to 0
recovers the pre-gain score). All are configured through `detector.trcf`
(`fusion`, `surge`, `pooledStatsKnn`, `anchoredStatsKnn`, `envelope`). On the
univariate path, `detector.trcf.robustConfig.percentileGradeWeight` (default
`0.02`, validated in `[0, 1]`) and `percentileGradeExponent` (default `0.25`,
validated finite and `> 0`) blend a concave power of the saturating grade into
the reported percentile
(`percentile = (1 - w) * percentile + w * pow(grade, exponent)`); `0` weight
recovers pure rank calibration, exponent `1` recovers the linear blend and the
weight does not change `score` or `grade`. In the extreme rank tail (top
`percentileTailGateRanks` calibration-window order statistics, default `4`;
validated non-negative integer, `0` disables the gate) the percentile is
further recalibrated by a causal peaks-over-threshold generalized Pareto fit
of strictly past window excesses above the `1 - percentileTailAlpha` quantile
(`percentileTailAlpha` default `0.02`, validated in `(0, 0.5)`) blended with
`percentileTailWeight` (default `0.05`, validated in `[0, 1]`; `0` disables).
Below that tail the remaining rank plateau is blended towards the saturating
grade with a power-law tail-preserving fade: `percentileBulkGradeWeight`
(default `0.96`, validated in `[0, 1]`; `0` disables), `percentileBulkTailStart`
(default `0.95`, validated in `[0, 1)`), `percentileBulkTailEnd` (default
`0.99915`, validated in `(percentileBulkTailStart, 1]`) and
`percentileBulkFadeExponent` (default `0.055`, validated finite and `> 0`);
the fade is `1` up to `start` and `((end - p) / (end - start)) ^ exponent`
down to zero at `end`, so the extreme tail at or above `0.99915` is untouched
at the defaults. Below `start` the weight ramps from `percentileBulkRampWeight`
(default `1`, validated in `[0, 1]`) at percentile 0 to `percentileBulkGradeWeight`
at the start as `rampWeight + (bulkWeight - rampWeight) * (p / start) ^
percentileBulkRampExponent` (`percentileBulkRampExponent` default `4`,
validated finite `> 0`); `rampWeight == bulkWeight` recovers the constant
bulk weight and `start = 0` skips the ramp. Between `percentileBulkTailEnd`
and the POT tail gate `1 - percentileTailGateRanks / calibrationWindow` a
one-sided bridge (`percentileBulkBridgeWeight` default `0.55`, validated in
`[0, 1]`; `0` disables) applies
`percentile += bridgeWeight * (grade - percentile)` only when
`grade < percentile`, closing the handover gap without lifting any value into
the gated tail; the gap is empty when the gate is disabled
(`percentileTailGateRanks <= 0`) or at or below `percentileBulkTailEnd`. Below
the POT gate the detector streams raw `score` and the pre-refinement percentile
through causal blocks of `percentileMagnitudeBlockSize` observations (default
`128`, validated integer `>= 16`), averages each completed block's Pearson
correlation, and once at least `percentileMagnitudeMinBlocks` blocks (default
`2`, validated integer `>= 1`) have been completed with running mean at least
`percentileMagnitudeMinCorrelation` (default `0.975`, validated in `[0, 1]`)
applies `percentile += percentileMagnitudeWeight * (min(grade * tailGate, cap)
- percentile)` (default `0.6`, validated in `[0, 1]`; `0` disables) clamped to
`tailGate * (1 - 1e-12)`, so the refinement never moves a value into the gated
tail. All magnitude accumulators and the gate state round-trip through
`getState()`/`setState()`, reset on `reset()`, and legacy snapshots restore
closed-gate defaults. None of these calibrations change `score` or `grade`.

### Visualization Output

```ts
import { buildChartData, buildSparkline } from '@agentix-e/anomaly-detector-core/visualize'
import { classifyByLevels, suppressFlapping } from '@agentix-e/anomaly-detector-core/utils'

// Produce framework-agnostic chart data for one analyzed point + its context
const chart = buildChartData(result, history, { metricName: 'cpu', unit: '%' })
// chart.series, chart.annotations, chart.axes — universal format
// Map to your preferred charting library (ECharts, Chart.js, D3, etc.)

// Compact dashboard card data
const spark = buildSparkline(result, history, 'cpu')

// Map jointConfidence to caller-defined severity levels (returns string | null)
const level = classifyByLevels(result.jointConfidence, {
  critical: 0.9,
  warning: 0.7,
})

// Detect alert fatigue: true when >= 3 alerts fall inside the trailing window
const flapping = suppressFlapping(alertHistory, {
  windowMs: 5 * 60_000,
  maxInWindow: 3,
})
```

## API Documentation

### Key Exports

The package root exposes the factory and all public types. Detector,
forecaster, calibrator, utility and visualization classes are available from
their subpath entry points (or are re-exported by the platform packages):

| Export | Module | Kind | Description |
|--------|--------|------|-------------|
| `createDetector(config?)` | root | function | Factory — returns an `IAnomalyDetector` instance |
| `TrcfDetector` | `detect` | class | RRCF + causal robust streaming detector |
| `RobustResidualDetector` | `detect` | class | Per-series causal robust residual detector |
| `DimensionAttributor` | `detect` | class | Leave-one-out Shapley attribution |
| `DriftDetector` | `detect` | class | ADWIN / KSWIN concept drift detection |
| `MultivariateEnvelopeChannel` | `detect` | class | Causal multivariate envelope + percentile channel |
| `MultivariateSurgeChannel` | `detect` | class | Causal multivariate surge-evidence channel |
| `PooledWindowStatsKnnChannel` | `detect` | class | Causal pooled window-statistics kNN channel |
| `AnchoredWindowStatsKnnChannel` | `detect` | class | Causal anchored window-statistics kNN channel |
| `fuseMultivariateBaseScore(max, mean, config?)` | `detect` | function | `maxWeight * max + (1 - maxWeight) * mean` fusion (default `maxWeight=0.35`) |
| `normalizeMultivariateFusionConfig(input?)` | `detect` | function | Validates `multivariateFusion.maxWeight` in `[0, 1]`, default 0.35 |
| `AnofoxForecaster` | `forecast` | class | Node.js forecasting adapter (anofox-forecast WASM) |
| `BrowserAnofoxForecaster` | `forecast` | class | Browser forecasting adapter |
| `AutoModelSelector` | `forecast` | class | Selects the forecasting model from data characteristics |
| `predictWithFallback` | `forecast` | function | Runs a model with the deterministic fallback chain |
| `ForecastGuidedCalibrator` | `calibrate` | class | Calibrates scores using forecast residuals |
| `AnomalyGuidedCalibrator` | `calibrate` | class | Calibrates scores using detection confidence |
| `JointConfidenceCalibrator` | `calibrate` | class | Weighted fusion of grade, residual, hit rate and drift |
| `buildChartData(point, context, opts?)` | `visualize` | function | Produces `ChartData` for any visualization library |
| `buildSparkline(point, context, metricName?)` | `visualize` | function | Compact sparkline for dashboard cards |
| `classifyByLevels(confidence, levels)` | `utils` | function | Maps `jointConfidence` to a named severity or `null` |
| `suppressFlapping(history, options)` | `utils` | function | Detects alert fatigue patterns |
| `canonicalJson(value, options?)` | root, `utils` | function | Canonical JSON with sorted keys and rounded numerics for stable digests |
| `stripVolatile(result)` | root, `utils` | function | Removes `detectedAt`, `analyzedAt` and `predictedAt` from a result copy |
| `SeededAnomalyDetector` | `detect` | class | Fixed-seed Random Cut Forest wrapper used by deterministic mode |

### Subpath Exports

```
@agentix-e/anomaly-detector-core          → createDetector, public types
@agentix-e/anomaly-detector-core/detect   → TrcfDetector, RobustResidualDetector, DimensionAttributor,
                                             DriftDetector, all causal channels and config normalizers
@agentix-e/anomaly-detector-core/forecast → AnofoxForecaster, BrowserAnofoxForecaster, AutoModelSelector,
                                             predictWithFallback, validateForecastInput
@agentix-e/anomaly-detector-core/calibrate → ForecastGuidedCalibrator, AnomalyGuidedCalibrator,
                                             JointConfidenceCalibrator, evaluateResidual, residualEvidence
@agentix-e/anomaly-detector-core/utils    → classifyByLevels, suppressFlapping, canonicalJson,
                                             stripVolatile, DEFAULT_CANONICAL_PRECISION
@agentix-e/anomaly-detector-core/visualize → buildChartData, buildSparkline
```

### Core Interfaces (DI Tokens)

```ts
interface IAnomalyDetector {
  analyze(point: DataPoint, context: DataPoint[]): Promise<AnalyzedPoint>
  getState(): AnalyzerState
  setState(state: AnalyzerState): void
  reset(): void
}

interface IDetector {
  detect(point: DataPoint, context: DataPoint[]): DetectionResult
}

interface IForecaster {
  forecast(context: DataPoint[], horizon: number): Promise<ForecastResult>
}

interface ICalibrator {
  readonly mode: CalibrationMode
  calibrate(detection: DetectionResult, forecast: ForecastResult, currentPoint: DataPoint): CalibrationResult
}
```

Inject custom implementations via `createDetector({ forecaster: { type: 'custom', adapter: customForecaster }, calibrator: { mode: 'joint', jointWeights: { grade: 0.5 } } })`; every detector, forecaster and calibrator is optional and defaults to the production implementation.

## License

MIT
