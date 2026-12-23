import { describe, it, expect } from 'vitest'
import { createDetector } from '../../../src/engine.js'
import { SeededAnomalyDetector } from '../../../src/detect/deterministic-forest.js'
import { RollingWindow } from '../../../src/detect/rolling-window.js'
import { TrcfDetector } from '../../../src/detect/trcf-detector.js'
import type { DataPoint, ForecastResult, IForecaster } from '../../../src/types.js'

class ConstantForecaster implements IForecaster {
  readonly type = 'custom' as const
  readonly modelName = 'constant'

  async forecast(context: DataPoint[], horizon: number): Promise<ForecastResult> {
    const last = context[context.length - 1]?.value ?? 0
    return {
      predicted: Array.from({ length: horizon }, () => last),
      q10: Array.from({ length: horizon }, () => last - 1),
      q90: Array.from({ length: horizon }, () => last + 1),
      horizon,
      modelName: this.modelName,
      predictedAt: 999,
    }
  }
}

function syntheticSeries(count: number): DataPoint[] {
  return Array.from({ length: count }, (_, i) => ({
    value: i % 9 === 0 ? 40 + i : 10 + (i % 5),
    timestamp: 1_700_000_000_000 + i * 60_000,
  }))
}

function runSeries(
  detector: ReturnType<typeof createDetector>,
  series: DataPoint[]
): ReturnType<typeof detector.detect>[] {
  return series.map((point) => detector.detect(point, []))
}

const seededConfig = {
  windowSize: 32,
  anomalyRate: 0.01,
  numberOfTrees: 8,
  normalize: true,
  shingleSize: 4,
  randomSeed: 42,
}

describe('SeededAnomalyDetector — deterministic Random Cut Forest wrapper', () => {
  it('returns null state before the first point and a descriptor afterwards', () => {
    const detector = new SeededAnomalyDetector(seededConfig)
    expect(detector.getState()).toBeNull()
    const result = detector.detect([10, 11], 1000)
    expect(typeof result.score).toBe('number')
    expect(typeof result.grade).toBe('number')
    expect(typeof result.confidence).toBe('number')
    expect(typeof result.threshold).toBe('number')
    expect(result.isAnomaly).toBe(result.grade > 0)
    expect(detector.getState()).not.toBeNull()
  })

  it('produces identical results across instances with the same seed', () => {
    const values = syntheticSeries(80)
    const first = new SeededAnomalyDetector(seededConfig)
    const second = new SeededAnomalyDetector({ ...seededConfig })
    for (let i = 0; i < values.length; i++) {
      expect(first.detect([values[i]!.value], values[i]!.timestamp)).toEqual(
        second.detect([values[i]!.value], values[i]!.timestamp),
      )
    }
  })

  it('defaults missing timestamps deterministically and validates dimensions', () => {
    const first = new SeededAnomalyDetector(seededConfig)
    const second = new SeededAnomalyDetector(seededConfig)
    expect(first.detect([1, 2])).toEqual(second.detect([1, 2]))
    expect(() => first.detect([1, 2, 3])).toThrow(/Expected 2 dimensions/)
  })

  it('supports raw normalisation opt-out without affecting determinism', () => {
    const config = { ...seededConfig, normalize: false }
    const first = new SeededAnomalyDetector(config)
    const second = new SeededAnomalyDetector(config)
    expect(first.detect([1, 2], 100)).toEqual(second.detect([1, 2], 100))
    expect(typeof first.detect([3, 4], 200).confidence).toBe('number')
  })
})

describe('detector deterministic mode', () => {
  it('reproduces identical detect results and stable confidence across engines', () => {
    const series = syntheticSeries(70)
    const a = createDetector({ deterministic: true })
    const b = createDetector({ deterministic: true })
    const first = runSeries(a, series)
    const second = runSeries(b, series)
    expect(first).toEqual(second)
    expect(first.some((result) => result.confidence > 0)).toBe(true)
    expect(first[40]!.metadata).toEqual(second[40]!.metadata)
    expect(first[40]!.confidence).toBe(second[40]!.confidence)
  })

  it('uses the configured seed and keeps robust scores independent of it', () => {
    const series = syntheticSeries(50)
    const seedA = createDetector({ deterministic: true, detector: { trcf: { randomSeed: 7 } } })
    const seedB = createDetector({ deterministic: true, detector: { trcf: { randomSeed: 8 } } })
    const outA = runSeries(seedA, series)
    const outB = runSeries(seedB, series)
    expect(outA[40]!.metadata!.trcfScore).not.toBe(outB[40]!.metadata!.trcfScore)
    expect(outA[40]!.score).toBe(outB[40]!.score)
    expect(outA[40]!.grade).toBe(outB[40]!.grade)
    expect(outA[40]!.confidence).toBe(outB[40]!.confidence)
  })

  it('seeds the raw forest when robust detection is disabled', () => {
    const series = syntheticSeries(60)
    const config = { deterministic: true, detector: { trcf: { robust: false } } }
    const first = runSeries(createDetector(config), series)
    const second = runSeries(createDetector(config), series)
    expect(first).toEqual(second)
    expect(first[40]!.confidence).toBe(second[40]!.confidence)
    expect(first[40]!.score).toBe(second[40]!.score)
  })

  it('validates randomSeed and restores deterministic configuration through state', () => {
    for (const randomSeed of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => createDetector({ deterministic: true, detector: { trcf: { randomSeed } } })).toThrow(
        RangeError,
      )
    }
    const series = syntheticSeries(40)
    const original = createDetector({ deterministic: true, detector: { trcf: { randomSeed: 123 } } })
    const head = runSeries(original, series.slice(0, 20))
    const state = original.getState()
    const restored = createDetector()
    restored.setState(state)
    const tail = runSeries(original, series.slice(20))
    const restoredTail = runSeries(restored, series.slice(20))
    // Robust signals, thresholds and confidence restore exactly. The RCF
    // diagnostics in metadata depend on the upstream forest, which trcf-ts
    // does not checkpoint, so they are excluded from this restore check.
    const stable = (results: typeof tail) => results.map(({ metadata: _metadata, ...rest }) => rest)
    expect(stable(restoredTail)).toEqual(stable(tail))
    expect(head[10]!.detectedAt).toBe(series[10]!.timestamp)
    expect(JSON.parse(new TextDecoder().decode(state.detectorState)).config).toMatchObject({
      deterministic: true,
      randomSeed: 123,
    })
  })

  it('emits deterministic wall-clock fields and honours includeTimestamps: false', async () => {
    const forecaster = { type: 'custom' as const, adapter: new ConstantForecaster() }
    const detector = createDetector({ deterministic: true, forecaster })
    const history = syntheticSeries(8)
    const point = history[history.length - 1]!
    const detection = detector.detect(point, [])
    expect(detection.detectedAt).toBe(point.timestamp)
    const analyzed = await detector.analyze(point, history.slice(0, -1))
    expect(analyzed.analyzedAt).toBe(point.timestamp)
    const untimed = await detector.analyze(point, history.slice(0, -1), { includeTimestamps: false })
    expect(untimed.analyzedAt).toBe(0)
    const forecast = await detector.forecast(history, 2)
    expect(forecast.predictedAt).toBe(point.timestamp)
    const plain = createDetector({ forecaster })
    const plainUntimed = await plain.analyze(point, history.slice(0, -1), { includeTimestamps: false })
    expect(plainUntimed.analyzedAt).toBe(0)
  })

  it('reproduces identical analyze output across deterministic engines', async () => {
    const forecaster = { type: 'custom' as const, adapter: new ConstantForecaster() }
    const history = syntheticSeries(12)
    const point = history[history.length - 1]!
    const a = createDetector({ deterministic: true, forecaster })
    const b = createDetector({ deterministic: true, forecaster })
    const first = await a.analyze(point, history.slice(0, -1))
    const second = await b.analyze(point, history.slice(0, -1))
    expect(first).toEqual(second)
  })

  it('documents the 32-point warm-up threshold contract and quantile transition', () => {
    const detector = new TrcfDetector({ deterministic: true, driftEnabled: false, attributionEnabled: false })
    const series = syntheticSeries(45)
    const results = series.map((point) => detector.detect(point, []))
    expect(results.slice(0, 32).every((result) => result.threshold === 0.8)).toBe(true)
    const grades = new RollingWindow(512)
    for (const result of results.slice(0, 32)) grades.push(result.grade)
    const expected = Math.max(0.5, grades.quantile(1 - 0.005))
    expect(results[32]!.threshold).toBeCloseTo(expected, 12)
    expect(results[44]!.threshold).toBeGreaterThanOrEqual(0.5)
  })

  it('derives analyze horizons by context length and skips short contexts', async () => {
    const forecaster = new ConstantForecaster()
    const detector = createDetector({ forecaster: { type: 'custom', adapter: forecaster } })
    const history = syntheticSeries(200)
    const point = history[history.length - 1]!
    for (const [length, horizon] of [
      [2, 1],
      [10, 2],
      [128, 32],
      [200, 32],
    ] as const) {
      const result = await detector.analyze(point, history.slice(0, length))
      expect(result.horizon).toBe(horizon)
      expect(result.predicted).toHaveLength(horizon)
    }
    const short = await detector.analyze(point, history.slice(0, 1))
    expect(short.horizon).toBe(0)
    expect(short.predicted).toEqual([point.value])
    expect(short.q10).toEqual([])
    expect(short.q90).toEqual([])
    expect(short.forecasterUsed).toBe('none')
  })
})
