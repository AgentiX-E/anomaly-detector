/**
 * Browser integration tests — REAL Chromium execution.
 *
 * Tests source modules that are genuinely browser-compatible:
 * - TrcfDetector (pure JS, no Node APIs)
 * - Calibrators (pure JS)
 * - classifyByLevels / suppressFlapping (pure functions)
 * - BrowserAnofoxForecaster (native fetch()-based WASM loader through createDetector)
 *
 * The Node-only AnofoxForecaster adapter is tested in Node; its Node built-ins
 * are loaded lazily so importing shared entry points remains browser-safe.
 */
import { describe, it, expect } from 'vitest'
import { TrcfDetector } from '../../src/detect/trcf-detector.js'
import { createDetector } from '../../src/engine.js'
import { ForecastGuidedCalibrator } from '../../src/calibrate/forecast-guided.js'
import { JointConfidenceCalibrator } from '../../src/calibrate/joint.js'
import { classifyByLevels, suppressFlapping } from '../../src/utils/index.js'
import type { DataPoint, DetectionResult, ForecastResult } from '../../src/types.js'

function fakeForecast(predicted: number[], q10?: number[], q90?: number[]): ForecastResult {
  return {
    predicted,
    q10: q10 ?? predicted.map(v => v - 2),
    q90: q90 ?? predicted.map(v => v + 2),
    horizon: predicted.length,
    modelName: 'test',
    predictedAt: Date.now(),
  }
}

describe('Browser-compatible modules in real Chromium', () => {
  it('TrcfDetector creates and detects without Node APIs', () => {
    const d = new TrcfDetector({ windowSize: 64, attributionEnabled: false, driftEnabled: false })
    for (let i = 0; i < 100; i++) {
      d.detect({ value: 50 + (Math.random() - 0.5) * 10, timestamp: Date.now() + i * 60000 }, [])
    }
    const r = d.detect({ value: 200, timestamp: Date.now() + 100 * 60000 }, [])
    expect(r.isAnomaly).toBe(true)
    expect(r.grade).toBeGreaterThan(0.5)
  })

  it('ForecastGuidedCalibrator works in browser', () => {
    const cal = new ForecastGuidedCalibrator()
    const detection: DetectionResult = {
      isAnomaly: true, grade: 0.9, score: 5, threshold: 2,
      confidence: 0.95, attribution: [], driftDetected: false, detectedAt: Date.now(),
    }
    const r = cal.calibrate(detection, fakeForecast([50], [45], [55]), { value: 200, timestamp: Date.now() })
    expect(r.jointConfidence).toBeGreaterThan(0)
    expect(r.jointConfidence).toBeLessThanOrEqual(1)
  })

  it('JointConfidenceCalibrator works in browser', () => {
    const cal = new JointConfidenceCalibrator()
    const detection: DetectionResult = {
      isAnomaly: true, grade: 0.9, score: 5, threshold: 2,
      confidence: 0.95, attribution: [], driftDetected: false, detectedAt: Date.now(),
    }
    const r = cal.calibrate(detection, fakeForecast([50], [48], [52]), { value: 50, timestamp: Date.now() })
    expect(r.jointConfidence).toBeGreaterThan(0)
  })

  it('classifyByLevels works in browser', () => {
    expect(classifyByLevels(0.93, { critical: 0.95, warning: 0.85 })).toBe('warning')
  })

  it('suppressFlapping works in browser', () => {
    const h = [
      { confidence: 0.9, timestamp: Date.now() - 1000 },
      { confidence: 0.85, timestamp: Date.now() - 2000 },
      { confidence: 0.88, timestamp: Date.now() - 3000 },
    ]
    expect(suppressFlapping(h, { window: 5, maxInWindow: 3 })).toBe(true)
  })

  it('TrcfDetector state round-trips in browser', () => {
    const d = new TrcfDetector({ windowSize: 64, attributionEnabled: false, driftEnabled: false })
    const state = d.getState()
    expect(state).toBeInstanceOf(Uint8Array)
    d.setState(state)
    expect(() => d.detect({ value: 50, timestamp: Date.now() }, [])).not.toThrow()
  })

  it('createDetector analyzes with the browser WASM forecaster and restores state', async () => {
    const now = Date.now()
    const history = Array.from({ length: 32 }, (_, i) => ({
      value: 50 + Math.sin(i / 4) * 3,
      timestamp: now - (32 - i) * 60_000,
    }))
    const detector = createDetector()
    const result = await detector.analyze({ value: 80, timestamp: now + 60_000 }, history)
    expect(result.calibrationMode).toBe('forecast-guided')
    expect(result.forecasterUsed).not.toBe('none')
    expect(result.predicted.length).toBeGreaterThan(0)
    expect(result.predicted.every((v) => Number.isFinite(v))).toBe(true)
    expect(result.jointConfidence).toBeGreaterThanOrEqual(0)
    expect(result.jointConfidence).toBeLessThanOrEqual(1)

    const state = detector.getState()
    expect(state.version).toBe(2)
    const restored = createDetector()
    restored.setState(state)
    const replay = await restored.analyze({ value: 81, timestamp: now + 120_000 }, history)
    expect(replay.forecasterUsed).not.toBe('none')
    expect(replay.jointConfidence).toBeGreaterThanOrEqual(0)
    expect(replay.jointConfidence).toBeLessThanOrEqual(1)
  })

  it('createDetector computes multivariate attribution in browser', () => {
    const detector = createDetector({ detector: { drift: { enabled: false } } })
    for (let i = 0; i < 120; i++) {
      const a = 50 + (i % 5) * 0.1
      const b = 30 + (i % 7) * 0.1
      detector.detect({ value: a, timestamp: i * 1000, dimensions: { a, b } }, [])
    }
    const result = detector.detect({
      value: 90,
      timestamp: 120_000,
      dimensions: { a: 90, b: 30 },
    }, [])
    expect(result.attribution).toHaveLength(2)
    const top = [...result.attribution].sort(
      (x, y) => Math.abs(y.contribution) - Math.abs(x.contribution)
    )[0]
    expect(top!.dimension).toBe('a')
    expect(top!.contribution).toBeGreaterThan(0)
  })

  it('multivariate envelope and surge channels run and round-trip in browser', () => {
    const config = {
      windowSize: 64,
      attributionEnabled: false,
      driftEnabled: false,
      envelope: { warmupSize: 16, calibrationSplit: 24, calibrationSize: 32 },
      surge: {
        dispersionWindow: 8,
        standardizeWindow: 32,
        baselineWindow: 64,
        expansionWindow: 8,
        expansionWarmup: 32,
      },
      pooledStatsKnn: {
        scales: [{ windowLength: 4, stride: 1 }],
        librarySize: 8,
        neighbors: 2,
        minLibrary: 2,
        standardizeMinHistory: 4,
      },
    }
    const d = new TrcfDetector(config)
    let latest = d.detect({ value: 0, timestamp: 0, dimensions: { a: 0, b: 0 } }, [])
    for (let i = 1; i < 96; i++) {
      const a = ((i * 37) % 101) / 100 + (i % 7 === 0 ? 2.5 : 0)
      const b = ((i * 53) % 97) / 100
      latest = d.detect({ value: a, timestamp: i * 1000, dimensions: { a, b } }, [])
    }
    expect(Number.isFinite(latest.score)).toBe(true)
    expect(latest.score).toBeGreaterThan(0)
    expect(latest.percentile).toBeGreaterThanOrEqual(0)
    expect(latest.percentile).toBeLessThanOrEqual(1)
    expect(latest.attribution).toEqual([])

    const restored = new TrcfDetector(config)
    restored.setState(d.getState())
    const probe = { value: 3, timestamp: 96_000, dimensions: { a: 3, b: -2 } }
    const original = d.detect(probe, [])
    const replay = restored.detect(probe, [])
    expect(replay.score).toBeCloseTo(original.score, 12)
    expect(replay.percentile).toBeCloseTo(original.percentile, 12)
    expect(replay.grade).toBeCloseTo(original.grade, 12)
    const parsed = JSON.parse(new TextDecoder().decode(d.getState())) as Record<string, unknown>
    expect(parsed.pooledStatsKnnState).toBeDefined()
  })
})
