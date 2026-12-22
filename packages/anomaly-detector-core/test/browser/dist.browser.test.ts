/**
 * Built-package browser smoke tests — REAL Chromium execution.
 *
 * Imports the published ESM artifacts from `dist/` (not source files) to
 * verify that package exports are loadable in a browser without Node-only
 * top-level code. CI builds every package before running browser tests.
 */
import { describe, it, expect } from 'vitest'
import { createDetector } from '../../dist/index.js'
import {
  TrcfDetector,
  MultivariateEnvelopeChannel,
  RobustResidualDetector,
} from '../../dist/detect/index.js'
import {
  AnofoxForecaster,
  BrowserAnofoxForecaster,
  AutoModelSelector,
} from '../../dist/forecast/index.js'
import { ForecastGuidedCalibrator } from '../../dist/calibrate/index.js'
import { classifyByLevels } from '../../dist/utils/index.js'
import { buildSparkline } from '../../dist/visualize/index.js'

describe('Built ESM package in real Chromium', () => {
  it('loads root and all subpath entry points without Node built-ins', () => {
    expect(typeof createDetector).toBe('function')
    expect(typeof TrcfDetector).toBe('function')
    expect(typeof MultivariateEnvelopeChannel).toBe('function')
    expect(typeof RobustResidualDetector).toBe('function')
    expect(typeof AnofoxForecaster).toBe('function')
    expect(typeof BrowserAnofoxForecaster).toBe('function')
    expect(typeof AutoModelSelector).toBe('function')
    expect(typeof ForecastGuidedCalibrator).toBe('function')
    expect(classifyByLevels(0.9, { critical: 0.95, warning: 0.85 })).toBe('warning')
    expect(typeof buildSparkline).toBe('function')
  })

  it('runs detection and state round-trip from the built bundle', () => {
    const detector = createDetector({
      detector: { drift: { enabled: false }, attribution: { enabled: false } },
      forecaster: { type: 'custom', adapter: new BrowserAnofoxForecaster(false) },
    })
    const history = Array.from({ length: 80 }, (_, i) => ({
      value: 50 + Math.sin(i / 5) * 2 + (i % 3) * 0.1,
      timestamp: i * 60_000,
    }))
    let last = detector.detect(history[0]!, [])
    for (let i = 1; i < history.length; i++) last = detector.detect(history[i]!, [])
    expect(Number.isFinite(last.score)).toBe(true)
    expect(last.percentile).toBeGreaterThanOrEqual(0)
    expect(last.percentile).toBeLessThanOrEqual(1)

    const restored = createDetector({
      detector: { drift: { enabled: false }, attribution: { enabled: false } },
      forecaster: { type: 'custom', adapter: new BrowserAnofoxForecaster(false) },
    })
    restored.setState(detector.getState())
    const probe = { value: 140, timestamp: 81 * 60_000 }
    const a = detector.detect(probe, [])
    const b = restored.detect(probe, [])
    expect(b.score).toBeCloseTo(a.score, 9)
    expect(b.percentile).toBeCloseTo(a.percentile, 9)
  })

  it('rejects the Node AnofoxForecaster in the browser with an actionable error', async () => {
    const forecaster = new AnofoxForecaster(false)
    const points = Array.from({ length: 30 }, (_, i) => ({
      value: 50 + i * 0.1,
      timestamp: i * 60_000,
    }))
    await expect(forecaster.forecast(points, 3)).rejects.toThrow(
      /AnofoxForecaster requires Node\.js/
    )
  })
})
