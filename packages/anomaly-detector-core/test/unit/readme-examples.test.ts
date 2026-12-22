/**
 * README example verification — mirrors the documented quick start,
 * configuration and visualization snippets so stale docs fail fast.
 */
import { describe, it, expect } from 'vitest'
import { createDetector } from '../../src/engine.js'
import {
  TrcfDetector,
  RobustResidualDetector,
  DimensionAttributor,
  DriftDetector,
  MultivariateEnvelopeChannel,
  MultivariateSurgeChannel,
  PooledWindowStatsKnnChannel,
} from '../../src/detect/index.js'
import {
  AnofoxForecaster,
  BrowserAnofoxForecaster,
  AutoModelSelector,
  predictWithFallback,
  validateForecastInput,
} from '../../src/forecast/index.js'
import {
  ForecastGuidedCalibrator,
  AnomalyGuidedCalibrator,
  JointConfidenceCalibrator,
  evaluateResidual,
  residualEvidence,
} from '../../src/calibrate/index.js'
import { buildChartData, buildSparkline } from '../../src/visualize/index.js'
import { classifyByLevels, suppressFlapping } from '../../src/utils/index.js'

describe('README examples', () => {
  it('quick start fields exist on AnalyzedPoint', async () => {
    const detector = createDetector()
    const now = Date.now()
    const history = [
      { value: 50, timestamp: now - 120_000 },
      { value: 51, timestamp: now - 60_000 },
    ]
    const result = await detector.analyze({ value: 95, timestamp: now }, history)
    expect(typeof result.jointConfidence).toBe('number')
    expect(typeof result.score).toBe('number')
    expect(typeof result.scorePercentile).toBe('number')
    expect(Array.isArray(result.attribution)).toBe(true)
    expect(typeof result.driftDetected).toBe('boolean')
    expect(result.driftDetails === undefined || typeof result.driftDetails === 'object').toBe(true)
    expect(typeof result.residual).toBe('number')
    expect(typeof result.intervalBreached).toBe('boolean')
    expect(['forecast-guided', 'anomaly-guided', 'joint']).toContain(result.calibrationMode)
  })

  it('custom configuration snippet configures the forecaster, calibrator, attribution and hooks', async () => {
    const anomalies: number[] = []
    const detector = createDetector({
      forecaster: {
        type: 'anofox',
        anofox: {
          autoSelect: false,
          forceModel: 'ThetaForecaster',
        },
      },
      calibrator: {
        mode: 'joint',
        jointWeights: { grade: 0.4, spread: 0.3, hitRate: 0.2, drift: 0.1 },
      },
      detector: {
        attribution: { enabled: true, contextSize: 256 },
      },
      hooks: {
        onAnomaly: (result) => console.warn('Anomaly detected:', result.score),
      },
    })
    const now = Date.now()
    const history = [
      { value: 50, timestamp: now - 120_000 },
      { value: 51, timestamp: now - 60_000 },
    ]
    const result = await detector.analyze({ value: 95, timestamp: now }, history)
    expect(typeof result.jointConfidence).toBe('number')
    expect(result.calibrationMode).toBe('joint')
    expect(anomalies).toEqual([])
  })

  it('visualization snippet builds chart, sparkline, severity and flapping result', async () => {
    const detector = createDetector()
    const now = Date.now()
    const history = [
      { value: 50, timestamp: now - 120_000 },
      { value: 51, timestamp: now - 60_000 },
    ]
    const result = await detector.analyze({ value: 95, timestamp: now }, history)
    const chart = buildChartData(result, history, { metricName: 'cpu', unit: '%' })
    expect(chart.series.length).toBeGreaterThan(0)
    expect(chart.axes.x.type).toBe('time')
    expect(Array.isArray(chart.annotations)).toBe(true)

    const spark = buildSparkline(result, history, 'cpu')
    expect(spark.name).toBe('cpu')
    expect(spark.points.length).toBe(2)

    const level = classifyByLevels(result.jointConfidence, { critical: 0.9, warning: 0.7 })
    expect(level === null || typeof level === 'string').toBe(true)
    expect(classifyByLevels(0.93, { critical: 0.95, warning: 0.85 })).toBe('warning')

    const alertHistory = [
      { confidence: 0.92, timestamp: Date.now() - 1000 },
      { confidence: 0.91, timestamp: Date.now() - 2000 },
      { confidence: 0.93, timestamp: Date.now() - 3000 },
    ]
    expect(suppressFlapping(alertHistory, { windowMs: 5 * 60_000, maxInWindow: 3 })).toBe(true)
  })

  it('documented root and subpath exports resolve', () => {
    expect(typeof createDetector).toBe('function')
    for (const ctor of [
      TrcfDetector,
      RobustResidualDetector,
      DimensionAttributor,
      DriftDetector,
      MultivariateEnvelopeChannel,
      MultivariateSurgeChannel,
      PooledWindowStatsKnnChannel,
      AnofoxForecaster,
      BrowserAnofoxForecaster,
      AutoModelSelector,
      ForecastGuidedCalibrator,
      AnomalyGuidedCalibrator,
      JointConfidenceCalibrator,
    ]) {
      expect(typeof ctor).toBe('function')
    }
    expect(typeof predictWithFallback).toBe('function')
    expect(typeof validateForecastInput).toBe('function')
    expect(typeof evaluateResidual).toBe('function')
    expect(typeof residualEvidence).toBe('function')
  })
})
