/**
 * Detrended causal percentile and surge-evidence fusion in the multivariate
 * envelope channel, plus TrcfDetector / engine configuration wiring.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_ENVELOPE_CONFIG,
  MultivariateEnvelopeChannel,
  normalizeEnvelopeConfig,
  type EnvelopeConfigInput,
} from '../../../src/detect/envelope.js'
import { TrcfDetector } from '../../../src/detect/index.js'
import { createDetector } from '../../../src/index.js'

const SMALL: EnvelopeConfigInput = {
  warmupSize: 8,
  calibrationSplit: 12,
  calibrationSize: 16,
  smoothing: 2,
  activityThreshold: 0.01,
  activityFloor: 0.05,
  activityPrior: 4,
  activityPower: 2,
  scaleFloor: 1e-3,
  maxExcess: 10,
  quantile: 0.01,
  rateAlpha: 0.01,
  rateScale: 0.05,
  minIqrRatio: 1e-9,
  percentileWindow: 32,
  percentileDetrendWindow: 2,
  sustainStrength: 0,
  percentileScoreGain: 0,
}

const SURGE = {
  dispersionWindow: 4,
  standardizeWindow: 4,
  standardizeFloor: 0.05,
  clip: 5,
  cusumAllowance: 0.25,
  cusumWeight: 0.1,
  baselineWindow: 4,
  excessWeight: 0.1,
  expansionWindow: 4,
  expansionWarmup: 12,
  expansionMinDeviation: 0.5,
  expansionWeight: 0.25,
}

describe('detrended multivariate envelope percentiles', () => {
  it('exposes the detrend window default and validates its range', () => {
    expect(DEFAULT_ENVELOPE_CONFIG.percentileDetrendWindow).toBe(8192)
    expect(normalizeEnvelopeConfig({ percentileDetrendWindow: 64 }).percentileDetrendWindow).toBe(64)
    expect(normalizeEnvelopeConfig({ percentileDetrendWindow: 2 }).percentileDetrendWindow).toBe(2)
    expect(() => normalizeEnvelopeConfig({ percentileDetrendWindow: 1 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileDetrendWindow: 2.5 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileDetrendWindow: Number.NaN })).toThrow(
      RangeError,
    )
  })

  it('blends the trailing-mean-centred rank with the saturating raw grade', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    const w = channel.getConfig().percentileGradeWeight
    const grade = 1 - Math.exp(-1)
    const first = channel.updateWithPercentile([1], 1, 0)
    expect(first.score).toBe(1)
    expect(first.percentile).toBeCloseTo(1 * (1 - w) + grade * w, 12)
    const second = channel.updateWithPercentile([1], 1, 0)
    expect(second.percentile).toBeCloseTo(0.75 * (1 - w) + grade * w, 12)
    const third = channel.updateWithPercentile([1], 1, 0)
    expect(third.percentile).toBeCloseTo((2 / 3) * (1 - w) + grade * w, 12)
    const burst = channel.updateWithPercentile([1], 10, 0)
    expect(burst.score).toBe(10)
    expect(burst.percentile).toBeGreaterThan(0.9)
    const drop = channel.updateWithPercentile([1], -10, 0)
    expect(drop.score).toBe(-10)
    expect(drop.percentile).toBeCloseTo(0.2 * (1 - w), 12)
  })

  it('defaults to a near-pure grade percentile with a bounded local-rank tie-break', () => {
    expect(DEFAULT_ENVELOPE_CONFIG.percentileGradeWeight).toBe(0.985)
    const channel = new MultivariateEnvelopeChannel(SMALL)
    const w = channel.getConfig().percentileGradeWeight
    const grade = 1 - Math.exp(-2)
    const first = channel.updateWithPercentile([1], 2, 0)
    expect(first.percentile).toBeCloseTo((1 - w) + grade * w, 12)
    // Tied raw magnitude can still be separated by the causal trailing rank,
    // which prevents full grade saturation at the top of the tail.
    expect(first.percentile).toBeGreaterThan(grade)
  })

  it('supports pure-rank and pure-grade percentile endpoints and validates the weight', () => {
    expect(DEFAULT_ENVELOPE_CONFIG.percentileGradeWeight).toBe(0.985)
    expect(normalizeEnvelopeConfig({ percentileGradeWeight: 0 }).percentileGradeWeight).toBe(0)
    expect(normalizeEnvelopeConfig({ percentileGradeWeight: 1 }).percentileGradeWeight).toBe(1)
    expect(() => normalizeEnvelopeConfig({ percentileGradeWeight: -0.01 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileGradeWeight: 1.01 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileGradeWeight: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileGradeWeight: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    )
    const pureRank = new MultivariateEnvelopeChannel({ ...SMALL, percentileGradeWeight: 0 })
    expect(pureRank.updateWithPercentile([1], 1, 0).percentile).toBeCloseTo(1, 12)
    expect(pureRank.updateWithPercentile([1], 1, 0).percentile).toBeCloseTo(0.75, 12)
    expect(pureRank.updateWithPercentile([1], -10, 0).percentile).toBeCloseTo(1 / 3, 12)
    const pureGrade = new MultivariateEnvelopeChannel({ ...SMALL, percentileGradeWeight: 1 })
    const a = pureGrade.updateWithPercentile([1], 2, 0)
    expect(a.percentile).toBeCloseTo(1 - Math.exp(-2), 12)
    const b = pureGrade.updateWithPercentile([1], -2, 0)
    expect(b.percentile).toBe(0)
    const partial = new MultivariateEnvelopeChannel({ ...SMALL, percentileGradeWeight: 0.25 })
    const restored = new MultivariateEnvelopeChannel(SMALL)
    restored.setState(partial.getState())
    expect(restored.getConfig().percentileGradeWeight).toBe(0.25)
    const nextA = partial.updateWithPercentile([1], 3, 0)
    const nextB = restored.updateWithPercentile([1], 3, 0)
    expect(nextB.percentile).toBeCloseTo(nextA.percentile, 12)
  })

  it('keeps raw scores independent of percentileGradeWeight while the percentile varies', () => {
    const weights = [0, 0.25, 0.6, 1]
    const traces = weights.map((percentileGradeWeight) => {
      const channel = new MultivariateEnvelopeChannel({ ...SMALL, percentileGradeWeight })
      const out: Array<{ score: number; percentile: number }> = []
      for (let i = 0; i < 40; i++) {
        const row = [Math.sin(i / 2), 2 * Math.cos(i / 3)]
        const base = 1 + (i % 5)
        const surge = i % 3 === 0 ? 0.2 : 0
        const pooled = i % 4 === 0 ? 0.7 : i % 4 === 2 ? -0.4 : 0
        out.push(channel.updateWithPercentile(row, base, 0, surge, pooled))
      }
      return out
    })
    for (let step = 0; step < 40; step++) {
      for (let k = 1; k < traces.length; k++) {
        expect(traces[k]![step]!.score).toBe(traces[0]![step]!.score)
      }
    }
    const pctSpread = traces[0]!.map((_, step) => {
      const values = traces.map((trace) => trace[step]!.percentile)
      return Math.max(...values) - Math.min(...values)
    })
    expect(Math.max(...pctSpread)).toBeGreaterThan(0.05)

    // The pooled-evidence gate uses the fixed 0.5 grade weight regardless of
    // the configured percentile blend weight.
    const grade = 1 - Math.exp(-1)
    const expectedGate = 1 - (0.5 + 0.5 * grade)
    for (const percentileGradeWeight of [0, 0.6, 1]) {
      const channel = new MultivariateEnvelopeChannel({ ...SMALL, percentileGradeWeight })
      const first = channel.updateWithPercentile([1], 1, 0, 0, 1)
      expect(first.score).toBeCloseTo(1 + expectedGate, 12)
    }
  })

  it('adds finite surge evidence after envelope fusion and ignores non-finite values', () => {
    const plain = new MultivariateEnvelopeChannel(SMALL)
    const shifted = new MultivariateEnvelopeChannel(SMALL)
    for (let i = 0; i < 24; i++) {
      const row = [Math.sin(i / 2), 2 * Math.cos(i / 3)]
      const base = 1 + (i % 5)
      const surge = i === 10 || i % 2 === 1 ? 0.25 : 0
      const a = plain.updateWithPercentile(row, base, 0)
      const b = shifted.updateWithPercentile(row, base, 0, surge)
      if (i < 8 || i === 10) expect(b.score - a.score).toBeCloseTo(surge, 12)
      expect(b.percentile).toBeGreaterThanOrEqual(0)
      expect(b.percentile).toBeLessThanOrEqual(1)
    }
    const direct = new MultivariateEnvelopeChannel(SMALL)
    const withSurge = new MultivariateEnvelopeChannel(SMALL)
    expect(withSurge.updateWithPercentile([1], 2, 0.3, 0.5)).toEqual(
      direct.updateWithPercentile([1], 2.5, 0.3),
    )
    const ignored = new MultivariateEnvelopeChannel(SMALL)
    expect(ignored.updateWithPercentile([1], 2, 0.3, Number.NaN)).toEqual(
      new MultivariateEnvelopeChannel(SMALL).updateWithPercentile([1], 2, 0.3),
    )
    expect(new MultivariateEnvelopeChannel(SMALL).updateWithPercentile([1], Number.NaN, 0.2, 5)).toEqual(
      { score: 0, percentile: 0.2 },
    )
  })

  it('adds finite anchored evidence after pooled gating and ignores non-finite values', () => {
    const plain = new MultivariateEnvelopeChannel(SMALL)
    const anchored = new MultivariateEnvelopeChannel(SMALL)
    const a = plain.updateWithPercentile([1], 1, 0.2, 0.3, 1)
    const b = anchored.updateWithPercentile([1], 1, 0.2, 0.3, 1, 0.5)
    expect(b.score - a.score).toBeCloseTo(0.5, 12)
    expect(b.percentile).toBeGreaterThanOrEqual(0)
    expect(b.percentile).toBeLessThanOrEqual(1)
    for (const invalid of [Number.NaN, Number.POSITIVE_INFINITY, 0]) {
      const c = new MultivariateEnvelopeChannel(SMALL)
      const d = new MultivariateEnvelopeChannel(SMALL)
      expect(c.updateWithPercentile([1], 2, 0.3, 0, 0, invalid)).toEqual(
        d.updateWithPercentile([1], 2, 0.3),
      )
    }
  })

  it('gates pooled window-statistics evidence by baseline percentile', () => {
    const plain = new MultivariateEnvelopeChannel(SMALL)
    const positive = new MultivariateEnvelopeChannel(SMALL)
    const negative = new MultivariateEnvelopeChannel(SMALL)
    const invalid = new MultivariateEnvelopeChannel(SMALL)
    const assertSame = (a: { score: number; percentile: number }, b: { score: number; percentile: number }) => {
      expect(b.score).toBeCloseTo(a.score, 12)
      expect(b.percentile).toBeCloseTo(a.percentile, 12)
    }
    let changedPositive = 0
    let changedNegative = 0
    for (let i = 0; i < 24; i++) {
      const row = [Math.sin(i / 2), 2 * Math.cos(i / 3)]
      const base = 1 + (i % 5)
      const a = plain.updateWithPercentile(row, base, 0)
      const b = positive.updateWithPercentile(row, base, 0, 0, 1)
      const c = negative.updateWithPercentile(row, base, 0, 0, -1)
      const d = invalid.updateWithPercentile(row, base, 0, 0, i % 2 === 0 ? Number.NaN : Number.POSITIVE_INFINITY)
      if (i < 8) {
        expect(b.score).toBeGreaterThan(a.score)
        expect(c.score).toBeLessThan(a.score)
        changedPositive++
        changedNegative++
      } else {
        if (Math.abs(b.score - a.score) > 1e-12) changedPositive++
        if (Math.abs(c.score - a.score) > 1e-12) changedNegative++
      }
      expect(b.percentile).toBeGreaterThanOrEqual(0)
      expect(b.percentile).toBeLessThanOrEqual(1)
      assertSame(a, d)
    }
    expect(changedPositive).toBeGreaterThan(0)
    expect(changedNegative).toBeGreaterThan(0)
    const zero = new MultivariateEnvelopeChannel(SMALL)
    expect(zero.updateWithPercentile([1], 1, 0, 0, 0)).toEqual(
      new MultivariateEnvelopeChannel(SMALL).updateWithPercentile([1], 1, 0),
    )
    const negativeBase = new MultivariateEnvelopeChannel({ ...SMALL, sustainStrength: 0 })
    const withNegativeBase = negativeBase.updateWithPercentile([1], -2, 0, 0, 1)
    expect(withNegativeBase.score).toBeGreaterThan(-2)
    expect(Number.isFinite(withNegativeBase.percentile)).toBe(true)
  })

  it('freezes envelope quantiles when the quantile position is an integer', () => {
    const channel = new MultivariateEnvelopeChannel({
      ...SMALL,
      warmupSize: 101,
      calibrationSplit: 102,
      calibrationSize: 103,
    })
    for (let i = 0; i < 102; i++) {
      channel.updateWithPercentile([Math.sin(i / 5) + (i % 3)], (i % 5) + 1, 0)
    }
    const state = channel.getState()
    expect(state.quantilesReady).toBe(true)
    expect(state.qLo).toHaveLength(1)
    expect(state.invSpan[0]).toBeGreaterThan(0)
  })

  it('round-trips the score centring ring and tolerates malformed snapshots', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    for (let i = 0; i < 20; i++) {
      channel.updateWithPercentile([10 * Math.sin(i / 2), i % 2], 1 + (i % 4), 0)
    }
    const snapshot = channel.getState()
    expect(snapshot.scoreMeanRing).toHaveLength(2)
    expect(Number.isFinite(snapshot.scoreMeanSum)).toBe(true)
    const restored = new MultivariateEnvelopeChannel(SMALL)
    restored.setState(snapshot)
    const a = channel.updateWithPercentile([3, 1], 2.5, 0)
    const b = restored.updateWithPercentile([3, 1], 2.5, 0)
    expect(b.score).toBe(a.score)
    expect(b.percentile).toBeCloseTo(a.percentile, 12)
    channel.reset()
    expect(channel.getState().scoreMeanRing).toEqual([])
    expect(channel.getState().scoreMeanSum).toBe(0)

    const malformed = new MultivariateEnvelopeChannel(SMALL)
    malformed.setState({
      ...snapshot,
      scoreMeanRing: 'bad' as never,
      scoreMeanSum: Number.NaN,
    })
    expect(malformed.getState().scoreMeanRing).toEqual([])
    expect(malformed.getState().scoreMeanSum).toBe(0)
    malformed.setState({
      ...snapshot,
      scoreMeanRing: [1, Number.NaN, 2, 3],
      scoreMeanSum: undefined,
    })
    expect(malformed.getState().scoreMeanRing).toEqual([2, 3])
    expect(malformed.getState().scoreMeanSum).toBe(5)
    malformed.setState({
      ...snapshot,
      scoreMeanRing: [1, 2, 3, 4, 5],
      scoreMeanSum: 15,
    })
    expect(malformed.getState().scoreMeanRing).toEqual([4, 5])
    expect(malformed.getState().scoreMeanSum).toBe(15)
  })

  it('wires surge and pooled-evidence channels through TrcfDetector and createDetector', () => {
    const config = {
      envelope: SMALL,
      surge: SURGE,
      pooledStatsKnn: {
        scales: [{ windowLength: 4, stride: 1 }],
        librarySize: 8,
        neighbors: 2,
        minLibrary: 2,
        standardizeMinHistory: 4,
      },
      anchoredStatsKnn: {
        scales: [{ windowLength: 4, stride: 1 }],
        anchorWindow: 8,
        librarySize: 8,
        neighbors: 2,
        minLibrary: 2,
        clipZ: 3,
        evidenceClipLow: -2,
        evidenceClipHigh: 4,
        evidenceWeight: 1,
      },
      attributionEnabled: false,
      driftEnabled: false,
      numberOfTrees: 1,
      windowSize: 8,
    }
    const detector = new TrcfDetector(config)
    const low = [10, 11, 12, 11]
    const pointAt = (i: number) => {
      const a = i < 12 ? low[i % 4]! : i % 2 === 0 ? 10 : 110
      return {
        value: a,
        timestamp: i,
        dimensions: { a, b: 0.1 * (i % 3) + (i >= 12 ? i % 2 : 0) },
      }
    }
    for (let i = 0; i < 24; i++) {
      const result = detector.detect(pointAt(i), [])
      expect(Number.isFinite(result.score)).toBe(true)
      expect(result.percentile).toBeGreaterThanOrEqual(0)
      expect(result.percentile).toBeLessThanOrEqual(1)
    }
    const state = JSON.parse(new TextDecoder().decode(detector.getState())) as Record<string, unknown>
    expect(state.surgeState).toBeDefined()
    expect(state.pooledStatsKnnState).toBeDefined()
    expect(state.anchoredStatsKnnState).toBeDefined()
    const restored = new TrcfDetector(config)
    restored.setState(detector.getState())
    const next = pointAt(24)
    const a = detector.detect(next, [])
    const b = restored.detect(next, [])
    expect(b.score).toBeCloseTo(a.score, 9)
    expect(b.percentile).toBeCloseTo(a.percentile, 9)
    detector.reset()
    expect(() => detector.detect({ value: 1, timestamp: 99, dimensions: { a: 1, b: 2 } }, [])).not.toThrow()

    expect(() =>
      createDetector({ detector: { trcf: { surge: { clip: 0 } } } }),
    ).toThrow(RangeError)
    expect(() =>
      createDetector({ detector: { trcf: { pooledStatsKnn: { scales: [] } } } }),
    ).toThrow(RangeError)
    expect(() =>
      createDetector({ detector: { trcf: { anchoredStatsKnn: { scales: [] } } } }),
    ).toThrow(RangeError)
    const engine = createDetector({
      detector: {
        trcf: {
          envelope: SMALL,
          surge: SURGE,
          pooledStatsKnn: config.pooledStatsKnn,
          anchoredStatsKnn: config.anchoredStatsKnn,
        },
        drift: { enabled: false },
        attribution: { enabled: false },
      },
    })
    for (let i = 0; i < 24; i++) {
      const result = engine.detect(pointAt(i), [])
      expect(Number.isFinite(result.score)).toBe(true)
      expect(result.percentile).toBeGreaterThanOrEqual(0)
      expect(result.percentile).toBeLessThanOrEqual(1)
    }
  })
})
