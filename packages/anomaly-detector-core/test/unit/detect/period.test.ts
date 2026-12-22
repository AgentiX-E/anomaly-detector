/**
 * AutoPeriodEstimator — causal autocorrelation period inference, config
 * validation, state persistence and robust detector integration.
 */
import { describe, expect, it } from 'vitest'
import {
  AutoPeriodEstimator,
  DEFAULT_AUTO_PERIOD_CONFIG,
  normalizeAutoPeriodConfig,
} from '../../../src/detect/period.js'
import { RobustResidualDetector } from '../../../src/detect/robust.js'

function sine(length: number, period: number, amplitude = 1, offset = 0): number[] {
  return Array.from({ length }, (_, i) => offset + amplitude * Math.sin((2 * Math.PI * i) / period))
}

describe('normalizeAutoPeriodConfig', () => {
  it('returns a copy of the defaults', () => {
    expect(normalizeAutoPeriodConfig()).toEqual(DEFAULT_AUTO_PERIOD_CONFIG)
    const copy = { ...DEFAULT_AUTO_PERIOD_CONFIG }
    expect(normalizeAutoPeriodConfig(copy)).not.toBe(DEFAULT_AUTO_PERIOD_CONFIG)
  })

  it('validates every field', () => {
    expect(() => normalizeAutoPeriodConfig({ enabled: 1 as never })).toThrow(TypeError)
    expect(() => normalizeAutoPeriodConfig({ history: 7 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ history: 10.5 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ updateInterval: 0 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ updateInterval: 1.5 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ minLag: 1 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ minLag: 4.2 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ minLag: 10, maxLag: 9 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ threshold: 0 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ threshold: 1.5 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ threshold: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ minWindow: 3 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ minWindow: 4.5 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ trustWeight: -0.1 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ trustWeight: 1.1 })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ trustWeight: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeAutoPeriodConfig({ trustWeight: '0.3' as never })).toThrow(RangeError)
    expect(normalizeAutoPeriodConfig({ trustWeight: 0 }).trustWeight).toBe(0)
    expect(normalizeAutoPeriodConfig({ trustWeight: 1 }).trustWeight).toBe(1)
  })

  it('exposes a defensive config copy', () => {
    const estimator = new AutoPeriodEstimator({ history: 64 })
    const config = estimator.getConfig()
    config.history = 999
    expect(estimator.getConfig().history).toBe(64)
  })
})

describe('AutoPeriodEstimator', () => {
  it('returns null before the update cadence and ignores non-finite input', () => {
    const estimator = new AutoPeriodEstimator({
      history: 64,
      updateInterval: 8,
      minWindow: 16,
      minLag: 2,
      maxLag: 16,
      threshold: 0.5,
    })
    for (let i = 0; i < 8; i++) expect(estimator.update(Math.sin(i))).toBeNull()
    // Malformed non-finite values do not move the ring or count.
    estimator.update(Number.NaN)
    estimator.update(Number.POSITIVE_INFINITY)
    const state = estimator.getState()
    expect(state.count).toBe(8)
    expect(state.values).toHaveLength(8)
  })

  it('finds the period of a clean sine wave', () => {
    const estimator = new AutoPeriodEstimator({
      history: 128,
      updateInterval: 32,
      minWindow: 64,
      minLag: 2,
      maxLag: 32,
      threshold: 0.8,
    })
    let candidate: number | null = null
    for (const value of sine(256, 12)) candidate = estimator.update(value)
    expect(candidate).toBe(12)
  })

  it('returns zero for flat and non-periodic signals below threshold', () => {
    const flat = new AutoPeriodEstimator({
      history: 64,
      updateInterval: 16,
      minWindow: 32,
      minLag: 2,
      maxLag: 8,
      threshold: 0.5,
    })
    let last: number | null = null
    for (let i = 0; i < 64; i++) last = flat.update(5)
    expect(last).toBe(0)

    const ramp = new AutoPeriodEstimator({
      history: 64,
      updateInterval: 16,
      minWindow: 32,
      minLag: 2,
      maxLag: 8,
      threshold: 0.99,
    })
    for (let i = 0; i < 64; i++) last = ramp.update(i)
    expect(last).toBe(0)
  })

  it('returns zero when the history is too short for any candidate lag', () => {
    const estimator = new AutoPeriodEstimator({
      history: 32,
      updateInterval: 8,
      minWindow: 8,
      minLag: 4,
      maxLag: 16,
      threshold: 0.5,
    })
    const results: (number | null)[] = []
    for (let i = 0; i < 24; i++) results.push(estimator.update(i % 2 === 0 ? 1 : 0))
    // Only updated on multiples of 8; count=8 gives limit=2 < minLag=4.
    expect(results[7]).toBe(0)
    expect(results[8]).toBeNull()
    expect(results[14]).toBeNull()
  })

  it('accepts a peak at the maximum lag limit', () => {
    const estimator = new AutoPeriodEstimator({
      history: 64,
      updateInterval: 16,
      minWindow: 32,
      minLag: 2,
      maxLag: 2,
      threshold: 0.5,
    })
    let candidate: number | null = null
    for (let i = 0; i < 32; i++) candidate = estimator.update(i % 2 === 0 ? 1 : -1)
    expect(candidate).toBe(2)
  })

  it('is disabled by configuration', () => {
    const estimator = new AutoPeriodEstimator({ enabled: false, history: 64, updateInterval: 8, minWindow: 16 })
    for (let i = 0; i < 64; i++) expect(estimator.update(i)).toBeNull()
    expect(estimator.getState().count).toBe(0)
  })

  it('round-trips state and continues identically', () => {
    const config = { history: 64, updateInterval: 16, minWindow: 32, minLag: 2, maxLag: 16, threshold: 0.6 }
    const a = new AutoPeriodEstimator(config)
    const values = sine(200, 8)
    for (let i = 0; i < 90; i++) a.update(values[i]!)
    const state = a.getState()
    expect(state.values).toEqual(a.recentValues())
    const b = new AutoPeriodEstimator(config)
    b.setState(state)
    expect(b.getState()).toEqual(state)
    for (let i = 90; i < 200; i++) expect(b.update(values[i]!)).toBe(a.update(values[i]!))
  })

  it('persists long histories beyond capacity and tolerates malformed states', () => {
    const estimator = new AutoPeriodEstimator({ history: 16, updateInterval: 4, minWindow: 8, minLag: 2, maxLag: 4 })
    for (let i = 0; i < 40; i++) estimator.update(i)
    const state = estimator.getState()
    expect(state.count).toBe(40)
    expect(state.values).toHaveLength(16)
    const restored = new AutoPeriodEstimator({ history: 16, updateInterval: 4, minWindow: 8, minLag: 2, maxLag: 4 })
    restored.setState(state)
    expect(restored.recentValues()).toEqual(state.values)

    restored.setState(null)
    expect(restored.getState()).toEqual({ count: 0, values: [] })
    restored.setState({ count: 100, values: [1, Number.NaN, 2] } as never)
    expect(restored.getState()).toEqual({ count: 2, values: [1, 2] })
    restored.setState({ count: 3, values: 'bad' } as never)
    expect(restored.getState()).toEqual({ count: 0, values: [] })
    const full = new AutoPeriodEstimator({ history: 8 })
    full.setState({ count: Number.NaN, values: [1, 2, 3, 4, 5, 6, 7, 8] } as never)
    expect(full.getState()).toEqual({ count: 8, values: [1, 2, 3, 4, 5, 6, 7, 8] })
    full.setState({ count: 12, values: [1, 2, 3, 4, 5, 6, 7, 8] } as never)
    expect(full.getState().count).toBe(12)
    full.setState({ count: 4, values: [1, 2, 3, 4, 5, 6, 7, 8] } as never)
    expect(full.getState().count).toBe(8)
    restored.reset()
    expect(restored.getState()).toEqual({ count: 0, values: [] })
  })
})

describe('RobustResidualDetector auto period integration', () => {
  it('infers and applies a period causally without timestamps', () => {
    const detector = new RobustResidualDetector({
      autoPeriod: { history: 128, updateInterval: 32, minWindow: 64, minLag: 2, maxLag: 32, threshold: 0.85 },
    })
    const values = sine(300, 12, 5, 10)
    let period = 0
    let sawSeasonal = 0
    for (let i = 0; i < values.length; i++) {
      const signal = detector.update(values[i]!, 0)
      period = signal.period
      if (signal.seasonalZ > 0) sawSeasonal++
    }
    expect(period).toBe(12)
    expect(detector.seasonalPeriod).toBe(12)
    expect(sawSeasonal).toBeGreaterThan(0)
  })

  it('prefers explicit periods and timestamp-inferred periods over autocorrelation', () => {
    const explicit = new RobustResidualDetector({ seasonalPeriod: 7 })
    for (let i = 0; i < 200; i++) explicit.update(sine(1, 12, 1, i)[0]!, 0)
    expect(explicit.seasonalPeriod).toBe(7)

    const timestamped = new RobustResidualDetector({
      autoPeriod: { history: 64, updateInterval: 16, minWindow: 32, minLag: 2, maxLag: 8, threshold: 0.5 },
    })
    for (let i = 0; i < 200; i++) {
      // 5-minute timestamps infer a daily period (288) on the second point.
      timestamped.update(sine(1, 12, 1, i)[0]!, i * 5 * 60_000)
    }
    expect(timestamped.seasonalPeriod).toBe(288)
  })

  it('can be disabled and survives state round-trip', () => {
    const disabled = new RobustResidualDetector({
      autoPeriod: { enabled: false, history: 64, updateInterval: 16, minWindow: 32, minLag: 2, maxLag: 8 },
    })
    for (let i = 0; i < 80; i++) disabled.update(sine(1, 8, 1, i)[0]!, 0)
    expect(disabled.seasonalPeriod).toBe(0)

    const config = { autoPeriod: { history: 128, updateInterval: 32, minWindow: 64, minLag: 2, maxLag: 32, threshold: 0.85 } }
    const a = new RobustResidualDetector(config)
    const values = sine(260, 10, 3, 2)
    for (let i = 0; i < 200; i++) a.update(values[i]!, 0)
    expect(a.seasonalPeriod).toBe(10)
    const state = a.getState()
    expect(state.autoPeriod).toBeDefined()
    const b = new RobustResidualDetector(config)
    b.setState(state)
    expect(b.seasonalPeriod).toBe(10)
    for (let i = 200; i < 260; i++) expect(b.update(values[i]!, 0)).toEqual(a.update(values[i]!, 0))
    a.reset()
    expect(a.seasonalPeriod).toBe(10)
    expect(a.getState().autoPeriod!.count).toBe(0)
    // Reset restarts the estimator and its buffers but preserves warm knowledge.
    const afterReset = a.update(5, 0)
    expect(Number.isFinite(afterReset.score)).toBe(true)

    const legacy = new RobustResidualDetector(config)
    const legacyState = legacy.getState()
    delete legacyState.autoPeriod
    const restored = new RobustResidualDetector(config)
    restored.setState(legacyState)
    expect(restored.getState().autoPeriod!.count).toBe(0)
  })

  it('validates configuration through the detector', () => {
    expect(() => new RobustResidualDetector({ autoPeriod: { history: 1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ autoPeriod: { trustWeight: 2 } })).toThrow(RangeError)
  })

  const seasonalOnlyWeights = {
    point: 0,
    seasonal: 1,
    diff: 0,
    seasonalDiff: 0,
    windowMean: 0,
    shape: 0,
    novelty: 0,
    neighbor: 0,
    trend: 0,
    subspace: 0,
  }
  const seasonalOnlyGates = {
    knnView: { scale: 0 },
    polyView: { scale: 0 },
    regimeView: { scale: 0 },
    arView: { scale: 0 },
  }

  function spikeSeries(): number[] {
    const values = sine(300, 10, 5, 10)
    values.push(50)
    return values
  }

  function scoreSpike(
    options: Record<string, unknown>,
    timestampStep = 0,
    values = spikeSeries(),
  ): { score: number; seasonalZ: number; period: number } {
    const detector = new RobustResidualDetector({
      weights: seasonalOnlyWeights,
      ...seasonalOnlyGates,
      ...options,
    } as never)
    let last = { score: 0, seasonalZ: 0, period: 0 }
    for (let i = 0; i < values.length; i++) {
      const signal = detector.update(values[i]!, i * timestampStep)
      last = { score: signal.score, seasonalZ: signal.seasonalZ, period: signal.period }
    }
    return last
  }

  const baseAutoPeriod = { history: 64, updateInterval: 16, minWindow: 32, minLag: 2, maxLag: 32, threshold: 0.8 }

  it('down-weights seasonal evidence for autocorrelation periods only', () => {
    const full = scoreSpike({ autoPeriod: { ...baseAutoPeriod, trustWeight: 1 } })
    const reduced = scoreSpike({ autoPeriod: { ...baseAutoPeriod, trustWeight: 0.3 } })
    expect(full.period).toBe(10)
    expect(reduced.period).toBe(10)
    expect(full.seasonalZ).toBeGreaterThan(0)
    expect(reduced.seasonalZ).toBe(full.seasonalZ)
    expect(full.score).toBeCloseTo(reduced.score / 0.3, 9)

    const explicitReduced = scoreSpike({
      seasonalPeriod: 10,
      autoPeriod: { ...baseAutoPeriod, trustWeight: 0.3 },
    })
    const explicitFull = scoreSpike({
      seasonalPeriod: 10,
      autoPeriod: { ...baseAutoPeriod, trustWeight: 1 },
    })
    expect(explicitReduced.seasonalZ).toBeGreaterThan(0)
    expect(explicitReduced.seasonalZ).toBe(explicitFull.seasonalZ)
    expect(explicitReduced.score).toBeCloseTo(explicitFull.score, 9)
  })

  it('keeps full seasonal weight for timestamp-inferred periods', () => {
    const values = [...sine(700, 24, 5, 10), 50]
    const timestamped = scoreSpike(
      { autoPeriod: { ...baseAutoPeriod, trustWeight: 0.3 } },
      5 * 60_000,
      values,
    )
    const full = scoreSpike(
      { autoPeriod: { ...baseAutoPeriod, trustWeight: 1 } },
      5 * 60_000,
      values,
    )
    expect(timestamped.period).toBe(288)
    expect(timestamped.seasonalZ).toBeGreaterThan(0)
    expect(timestamped.seasonalZ).toBe(full.seasonalZ)
    expect(timestamped.score).toBeCloseTo(full.score, 9)
  })
})
