# @agentix-e/anomaly-detector-core

> Core anomaly detection engine for time-series — RRCF detection, multi-model forecasting, attribution, drift detection, and framework-agnostic visualization. Dual-runtime (Node.js + Browser).

[![npm](https://img.shields.io/npm/v/@agentix-e/anomaly-detector-core?color=blue)](https://www.npmjs.com/package/@agentix-e/anomaly-detector-core)
[![CI](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml/badge.svg)](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/badge/coverage-report-blue)](https://agentix-e.github.io/anomaly-detector/coverage/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/AgentiX-E/anomaly-detector/blob/master/LICENSE)

## Overview

`@agentix-e/anomaly-detector-core` is the engine powering the anomaly-detector
ecosystem. It provides:

- **Streaming anomaly detection** via RRCF (`TrcfDetector`) and the causal robust residual detector with point/seasonal/diff/context/window-mean/shape/trend/neighbor/prototype-novelty/window-subspace/multi-scale-subsequence-kNN/local-polynomial-residual/anchored-regime-shift channels plus a causal window-statistics kNN channel (`WindowStatsKnnChannel`: six dyadic raw-window scales with five summary statistics, causal Welford feature normalisation and a bounded 128-summary library), a causal RLS AR residual channel (`ArResidualChannel`: order-8 first-difference predictor with robust residual z-score and a past-only predictability ratio), and an anchored dispersion-collapse channel (`DispersionShiftChannel`: trailing log-standard-deviation over 32 samples standardised one-sided against a frozen 1024-sample warmup anchor with a provisional half-warmup anchor), gated capped-collective, kNN-novelty, polynomial-residual, regime-shift, predictability-gated AR residual and calibrated-percentile promotion views (`statsKnnView` promotes only the causal percentile under extreme-tail or sustained-collective corroboration; `score` is never modified; `arView` releases AR evidence scaled by the causal predictability ratio; `DispersionShiftChannel` enters both linear and capped-collective scoring at `weights.dispersion=0.2`, `minDeviation=1.7`; the reported univariate percentile blends a configurable concave grade power `pow(grade, percentileGradeExponent)` (default exponent `0.25`) into the causal rank calibration with `percentileGradeWeight` (default `0.02`)) — sub-millisecond per point; autocorrelation-inferred seasonal periods are down-weighted by `autoPeriod.trustWeight` (default `0.3`) while explicit/timestamp cycles keep full weight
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
weight does not change `score` or `grade`.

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

### Subpath Exports

```
@agentix-e/anomaly-detector-core          → createDetector, public types
@agentix-e/anomaly-detector-core/detect   → TrcfDetector, RobustResidualDetector, DimensionAttributor,
                                             DriftDetector, all causal channels and config normalizers
@agentix-e/anomaly-detector-core/forecast → AnofoxForecaster, BrowserAnofoxForecaster, AutoModelSelector,
                                             predictWithFallback, validateForecastInput
@agentix-e/anomaly-detector-core/calibrate → ForecastGuidedCalibrator, AnomalyGuidedCalibrator,
                                             JointConfidenceCalibrator, evaluateResidual, residualEvidence
@agentix-e/anomaly-detector-core/utils    → classifyByLevels, suppressFlapping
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
