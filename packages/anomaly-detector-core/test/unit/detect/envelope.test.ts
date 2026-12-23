/**
 * Causal multivariate envelope channel — configuration validation,
 * warmup/calibration gating, sparse-burst activation, state round-trip and
 * malformed-state tolerance.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_ENVELOPE_CONFIG,
  MultivariateEnvelopeChannel,
  normalizeEnvelopeConfig,
} from '../../../src/detect/envelope.js'
import {
  DEFAULT_ENVELOPE_CONFIG as EXPORTED_DEFAULT,
  MultivariateEnvelopeChannel as ExportedChannel,
  normalizeEnvelopeConfig as exportedNormalize,
  TrcfDetector,
} from '../../../src/detect/index.js'

const SMALL = {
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
  sustainStrength: 0,
  percentileScoreGain: 0,
} as const

/** Three-channel stream with a sparse out-of-envelope burst after calibration. */
function sparseBurstStream(): { rows: number[][]; bases: number[] } {
  const rows: number[][] = []
  const bases: number[] = []
  for (let i = 0; i < 40; i++) {
    const a = 10 * Math.sin(i / 2)
    const b = 5 // constant channel, ignored
    const c = 2 * Math.cos(i / 3)
    let value = a
    if (i >= 20) value = 40 + i // sustained exceedance after calibration
    rows.push([value, b, c])
    bases.push(i >= 20 ? 3 : 2)
  }
  return { rows, bases }
}

describe('multivariate envelope channel', () => {
  it('exports defaults and normalizers through the detect entry point', () => {
    expect(EXPORTED_DEFAULT).toEqual(DEFAULT_ENVELOPE_CONFIG)
    expect(exportedNormalize({})).toEqual(DEFAULT_ENVELOPE_CONFIG)
    expect(exportedNormalize(null)).toEqual(DEFAULT_ENVELOPE_CONFIG)
    expect(ExportedChannel).toBe(MultivariateEnvelopeChannel)
    expect(DEFAULT_ENVELOPE_CONFIG.warmupSize).toBe(4096)
    expect(DEFAULT_ENVELOPE_CONFIG.calibrationSize).toBe(16384)
    expect(DEFAULT_ENVELOPE_CONFIG.percentileWindow).toBe(65536)
    expect(DEFAULT_ENVELOPE_CONFIG.percentileGradeWeight).toBe(0.985)
    expect(DEFAULT_ENVELOPE_CONFIG.percentileScoreGain).toBe(1)
  })

  it('normalizes partial configurations', () => {
    expect(normalizeEnvelopeConfig({ warmupSize: 16, calibrationSplit: 24, calibrationSize: 32 })).toEqual({
      ...DEFAULT_ENVELOPE_CONFIG,
      warmupSize: 16,
      calibrationSplit: 24,
      calibrationSize: 32,
    })
    expect(normalizeEnvelopeConfig({ smoothing: 4, activityPower: 3 })).toEqual({
      ...DEFAULT_ENVELOPE_CONFIG,
      smoothing: 4,
      activityPower: 3,
    })
    expect(normalizeEnvelopeConfig({ quantile: 0.05 })).toEqual({
      ...DEFAULT_ENVELOPE_CONFIG,
      quantile: 0.05,
    })
  })

  it('validates configuration ranges', () => {
    expect(() => normalizeEnvelopeConfig({ warmupSize: 7 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ warmupSize: 8.5 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ warmupSize: 8, calibrationSplit: 8 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ warmupSize: 8, calibrationSplit: 12.5 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ calibrationSplit: 12, calibrationSize: 12 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ calibrationSize: 12.5 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ quantile: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ quantile: 0.5 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ quantile: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ maxExcess: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ maxExcess: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ rateScale: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ rateAlpha: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ rateAlpha: 1 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ rateAlpha: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ smoothing: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ smoothing: 1.5 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ activityThreshold: -1 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ activityThreshold: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ activityFloor: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ activityPrior: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ activityPrior: 1.2 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ activityPower: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ scaleFloor: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ minIqrRatio: -1 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileWindow: 15 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileWindow: 16.5 })).toThrow(RangeError)
    expect(normalizeEnvelopeConfig({ percentileWindow: 16 }).percentileWindow).toBe(16)
    expect(() => normalizeEnvelopeConfig({ percentileGradeWeight: -0.1 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileGradeWeight: 1.1 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileGradeWeight: Number.NaN })).toThrow(RangeError)
    expect(normalizeEnvelopeConfig({ percentileGradeWeight: 0.25 }).percentileGradeWeight).toBe(0.25)
    expect(() => normalizeEnvelopeConfig({ percentileScoreGain: -0.1 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileScoreGain: 2.1 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ percentileScoreGain: Number.NaN })).toThrow(RangeError)
    expect(normalizeEnvelopeConfig({ percentileScoreGain: 0 }).percentileScoreGain).toBe(0)
    expect(normalizeEnvelopeConfig({ percentileScoreGain: 2 }).percentileScoreGain).toBe(2)
  })

  it('returns a defensive configuration copy and tracks dimension count', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    expect(channel.dimensionCount).toBe(0)
    const config = channel.getConfig()
    config.warmupSize = 999
    expect(channel.getConfig().warmupSize).toBe(8)
    channel.update([1, 2], 0)
    expect(channel.dimensionCount).toBe(2)
  })

  it('ignores non-finite and empty observations without mutating state', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    const stateBefore = channel.getState()
    expect(channel.update([1, 2], 1)).toBe(1)
    expect(channel.update([1, Number.NaN], 2)).toBe(2)
    expect(channel.update([], 3)).toBe(3)
    expect(channel.update([1, 2], Number.NaN)).toBe(0)
    const after = channel.getState()
    expect(after.count).toBe(stateBefore.count + 1) // only the first valid update advanced
    expect(channel.update(null as unknown as number[], 4)).toBe(4)
    const weird = { length: 1, 0: 1 } as unknown as number[]
    expect(channel.update(weird, 5)).toBe(5) // array-like numeric input is accepted
  })

  it('leaves the base score untouched before calibration completes', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    const { rows, bases } = sparseBurstStream()
    for (let i = 0; i < 16; i++) {
      expect(channel.update(rows[i]!, bases[i]!)).toBe(bases[i]!)
    }
    expect(channel.getState().finalized).toBe(false)
    channel.update(rows[16]!, bases[16]!)
    expect(channel.getState().finalized).toBe(true)
    expect(channel.getState().quantilesReady).toBe(true)
  })

  it('activates on a sustained out-of-envelope burst with low activity', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    const { rows, bases } = sparseBurstStream()
    let outputs: number[] = []
    for (let i = 0; i < rows.length; i++) outputs.push(channel.update(rows[i]!, bases[i]!))
    // Pre-calibration points preserve the base score exactly.
    expect(outputs.slice(0, 16)).toEqual(bases.slice(0, 16))
    // A sustained burst spikes the fused score far above the quiet regime.
    const peak = Math.max(...outputs.slice(20))
    expect(peak).toBeGreaterThan(50)
    const state = channel.getState()
    expect(state.invSpan[1]).toBe(0) // constant channel suppressed
    expect(state.rate[0]).toBeGreaterThan(0)
    expect(state.envScale).toBeGreaterThan(0)
    expect(state.postActiveCount).toBeGreaterThan(0)
  })

  it('suppresses persistently active noisy families while keeping sparse bursts', () => {
    const noisy = new MultivariateEnvelopeChannel(SMALL)
    const noisyRows = sparseBurstStream().rows.map((row, i) => [
      (i % 2 === 0 ? 40 : -40) + i,
      row[1]!,
      row[2]!,
    ])
    for (let i = 0; i < noisyRows.length; i++) noisy.update(noisyRows[i]!, 2)
    const noisyState = noisy.getState()
    expect(noisyState.proxyActivityRate).toBeGreaterThanOrEqual(0.5)
    const quiet = new MultivariateEnvelopeChannel(SMALL)
    const quietStream = sparseBurstStream()
    for (let i = 0; i < 16; i++) quiet.update(quietStream.rows[i]!, quietStream.bases[i]!)
    const quietState = quiet.getState()
    expect(quietState.proxyActivityRate).toBeLessThan(noisyState.proxyActivityRate)
    // Fused value stays finite even when base scores are constant.
    expect(Number.isFinite(quiet.update(quietStream.rows[16]!, 2))).toBe(true)
  })

  it('handles smoothing = 1 and single-dimension input', () => {
    const channel = new MultivariateEnvelopeChannel({ ...SMALL, smoothing: 1 })
    for (let i = 0; i < 16; i++) expect(channel.update([Math.sin(i)], 1)).toBe(1)
    for (let i = 0; i < 10; i++) {
      const fused = channel.update([i >= 5 ? 100 : Math.sin(i)], 1)
      expect(Number.isFinite(fused)).toBe(true)
    }
  })

  it('resets when a different dimension count arrives', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    for (let i = 0; i < 4; i++) channel.update([1, 2, 3], 1)
    expect(channel.getState().dimensionCount).toBe(3)
    channel.update([1, 2], 1)
    const state = channel.getState()
    expect(state.dimensionCount).toBe(2)
    expect(state.count).toBe(1)
    expect(state.quantilesReady).toBe(false)
  })

  it('round-trips state through every calibration phase', () => {
    const { rows, bases } = sparseBurstStream()
    for (const stop of [3, 8, 10, 14, 18, 25]) {
      const channel = new MultivariateEnvelopeChannel(SMALL)
      for (let i = 0; i < stop; i++) channel.update(rows[i]!, bases[i]!)
      const snapshot = channel.getState()
      const restored = new MultivariateEnvelopeChannel(SMALL)
      restored.setState(snapshot)
      for (let i = stop; i < rows.length; i++) {
        const a = channel.update(rows[i]!, bases[i]!)
        const b = restored.update(rows[i]!, bases[i]!)
        expect(b).toBeCloseTo(a, 10)
      }
    }
  })

  it('resets cleanly after use', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    const { rows, bases } = sparseBurstStream()
    for (let i = 0; i < 18; i++) channel.update(rows[i]!, bases[i]!)
    channel.reset()
    const state = channel.getState()
    expect(state.count).toBe(0)
    expect(state.dimensionCount).toBe(0)
    expect(state.quantilesReady).toBe(false)
    expect(state.finalized).toBe(false)
  })

  it('tolerates malformed snapshots', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    channel.setState(undefined)
    expect(channel.getState().count).toBe(0)
    channel.setState(null)
    expect(channel.getState().count).toBe(0)
    channel.setState({})
    expect(channel.getState().count).toBe(0)
    channel.setState({ config: { warmupSize: 1 } as never })
    expect(channel.getState().count).toBe(0)
    // invalid dimension count
    channel.setState({ dimensionCount: 0 })
    expect(channel.getState().count).toBe(0)
    // warmup-phase malformed rows
    channel.setState({ dimensionCount: 2, count: 2, quantilesReady: false, warmupRows: [[1, 2]] })
    expect(channel.getState().count).toBe(0)
    channel.setState({ dimensionCount: 2, quantilesReady: false })
    expect(channel.getState().count).toBe(0)
    channel.setState({ dimensionCount: 2, count: 0, quantilesReady: true })
    expect(channel.getState().count).toBe(0)
    channel.setState({ dimensionCount: 2, count: 1, quantilesReady: false, warmupRows: [[1, Number.NaN]] })
    expect(channel.getState().count).toBe(0)
    channel.setState({ dimensionCount: 2, count: 1, quantilesReady: false, warmupRows: [[1]] })
    expect(channel.getState().count).toBe(0)
    channel.setState({ dimensionCount: 2, count: 1, quantilesReady: false, warmupRows: [[1, 2]], baseCount: Number.NaN as never })
    expect(channel.getState().count).toBe(0)
    channel.setState({ dimensionCount: 2, count: 1, quantilesReady: false, warmupRows: [[1, 2]], baseMean: Number.NaN as never })
    expect(channel.getState().count).toBe(0)
    channel.setState({ dimensionCount: 2, count: 1, quantilesReady: false, warmupRows: [[1, 2]], baseM2: Number.NaN as never })
    expect(channel.getState().count).toBe(0)
    // valid warmup-phase partial restore without warmup rows -> count 0 rows
    channel.setState({ dimensionCount: 2, count: 0, quantilesReady: false, warmupRows: [] })
    expect(channel.getState().dimensionCount).toBe(2)
    // quantiles-ready malformed states
    const readyBase = {
      config: SMALL,
      dimensionCount: 2,
      count: 20,
      quantilesReady: true,
      qLo: [0, 0],
      qHi: [1, 1],
      invSpan: [1, 1],
      exceedCounts: [0, 0],
      rate: [0.01, 0.01],
      ring: [0, 0],
      ringHead: 0,
      ringSum: 0,
    }
    channel.setState({ ...readyBase, qLo: null as never })
    expect(channel.getState().count).toBe(0)
    channel.setState({ ...readyBase, qLo: [0, Number.NaN] })
    expect(channel.getState().count).toBe(0)
    channel.setState({ ...readyBase, qLo: [0] })
    expect(channel.getState().count).toBe(0)
    channel.setState({ ...readyBase, ring: [0] })
    expect(channel.getState().count).toBe(0)
    channel.setState({ ...readyBase, finalized: true })
    expect(channel.getState().count).toBe(0)
    channel.setState({ ...readyBase, ringHead: -1, envScale: 0, baseScale: 0 })
    expect(channel.getState().ringHead).toBe(0)
    channel.setState({ ...readyBase, count: 2 })
    expect(channel.getState().count).toBe(8)
    // finalized state with zero proxy samples covers the fallback branch on update
    const zeroProxy = new MultivariateEnvelopeChannel(SMALL)
    zeroProxy.setState({
      ...readyBase,
      dimensionCount: 1,
      count: 16,
      qLo: [0],
      qHi: [1],
      invSpan: [1],
      exceedCounts: [0],
      rate: [0.01],
      finalized: false,
      proxySampleCount: 0,
      baseCount: 0,
      ring: [0, 0],
    })
    expect(zeroProxy.getState().finalized).toBe(false)
    // updating at count=16 finalizes with zero proxy samples gracefully
    expect(Number.isFinite(zeroProxy.update([0.5], 1))).toBe(true)
  })

  it('integrates with TrcfDetector multivariate scoring and state', () => {
    const envelope = { ...SMALL }
    const detector = new TrcfDetector({
      envelope,
      attributionEnabled: false,
      driftEnabled: false,
      numberOfTrees: 2,
      windowSize: 8,
    })
    const dims = (i: number) => ({ a: 10 * Math.sin(i / 2) + (i >= 20 ? 60 : 0), b: i % 3 })
    for (let i = 0; i < 24; i++) detector.detect({ value: 0, timestamp: i, dimensions: dims(i) }, [])
    const snapshot = detector.getState()
    const restored = new TrcfDetector({
      envelope,
      attributionEnabled: false,
      driftEnabled: false,
      numberOfTrees: 2,
      windowSize: 8,
    })
    restored.setState(snapshot)
    const nextPoint = { value: 0, timestamp: 24, dimensions: dims(24) }
    expect(restored.detect(nextPoint).score).toBeCloseTo(detector.detect(nextPoint).score, 9)
    detector.reset()
    expect(detector.getState().length).toBeGreaterThan(0)
  })
  it('tracks a causal percentile rank of the fused score', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    const rising = [1, 2, 3, 4, 5]
    const early = rising.map((value) => channel.updateWithPercentile([value], value, 0.5))
    for (const result of early) {
      expect(result.score).toBeGreaterThanOrEqual(0)
      expect(result.percentile).toBeGreaterThanOrEqual(0)
      expect(result.percentile).toBeLessThanOrEqual(1)
    }
    expect(early[4]!.percentile).toBeGreaterThan(early[0]!.percentile)
    const drop = channel.updateWithPercentile([-3], -3, 0.5)
    expect(drop.percentile).toBeLessThan(early[4]!.percentile)
    const plain = new MultivariateEnvelopeChannel(SMALL)
    const detailed = new MultivariateEnvelopeChannel(SMALL)
    for (let i = 0; i < 12; i++) {
      const value = Math.sin(i) + i / 10
      expect(plain.update([value], value)).toBe(detailed.updateWithPercentile([value], value, 0).score)
    }
  })

  it('returns fallback percentiles for invalid observations', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    expect(channel.updateWithPercentile([1, 2], 1, 0.7)).toEqual({
      score: 1,
      percentile: expect.any(Number),
    })
    const state = channel.getState()
    expect(channel.updateWithPercentile([1, Number.NaN], 2, 0.4)).toEqual({ score: 2, percentile: 0.4 })
    expect(channel.updateWithPercentile([], 3, 2)).toEqual({ score: 3, percentile: 1 })
    expect(channel.updateWithPercentile([1, 2], Number.NaN, 0.4)).toEqual({ score: 0, percentile: 0.4 })
    expect(channel.updateWithPercentile([1, Number.NaN], 3, Number.NaN)).toEqual({ score: 3, percentile: 0 })
    expect(channel.updateWithPercentile([1, Number.NaN], 3, -1)).toEqual({ score: 3, percentile: 0 })
    expect(channel.updateWithPercentile([1, Number.NaN], 3, 0.2)).toEqual({ score: 3, percentile: 0.2 })
    const arrayLike = channel.updateWithPercentile({ length: 1, 0: 4 } as unknown as number[], 4, 0.3)
    expect(arrayLike.score).toBe(4)
    expect(arrayLike.percentile).toBeGreaterThan(0)
    expect(channel.updateWithPercentile(null as unknown as number[], 5, 0.3)).toEqual({
      score: 5,
      percentile: 0.3,
    })
    expect(state.percentileValues.length).toBe(1)
    expect(channel.getState().percentileValues.length).toBe(1)
  })

  it('promotes sparse burst percentiles after calibration', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    const { rows, bases } = sparseBurstStream()
    let quietPercentile = 0
    let burstPercentile = 0
    for (let i = 0; i < rows.length; i++) {
      const result = channel.updateWithPercentile(rows[i]!, bases[i]!, 0)
      if (i === 15) quietPercentile = result.percentile
      if (i >= 20) burstPercentile = Math.max(burstPercentile, result.percentile)
    }
    expect(burstPercentile).toBeGreaterThan(quietPercentile)
    expect(burstPercentile).toBeGreaterThan(0.9)
  })

  it('round-trips percentile history and resets it on dimension changes', () => {
    const { rows, bases } = sparseBurstStream()
    const channel = new MultivariateEnvelopeChannel(SMALL)
    for (let i = 0; i < 20; i++) channel.updateWithPercentile(rows[i]!, bases[i]!, 0)
    const snapshot = channel.getState()
    expect(snapshot.percentileValues.length).toBeLessThanOrEqual(32)
    const restored = new MultivariateEnvelopeChannel(SMALL)
    restored.setState(snapshot)
    for (let i = 20; i < rows.length; i++) {
      const a = channel.updateWithPercentile(rows[i]!, bases[i]!, 0.5)
      const b = restored.updateWithPercentile(rows[i]!, bases[i]!, 0.5)
      expect(b.score).toBeCloseTo(a.score, 10)
      expect(b.percentile).toBeCloseTo(a.percentile, 10)
    }
    channel.reset()
    expect(channel.getState().percentileValues).toEqual([])
    for (let i = 0; i < 4; i++) channel.updateWithPercentile([1, 2, 3], 1, 0)
    const before = channel.getState().percentileValues.length
    channel.updateWithPercentile([1, 2], 1, 0)
    expect(channel.getState().dimensionCount).toBe(2)
    expect(channel.getState().percentileValues.length).toBeLessThan(before)
  })

  it('tolerates malformed serialized percentile history', () => {
    const channel = new MultivariateEnvelopeChannel(SMALL)
    const readyBase = {
      config: SMALL,
      dimensionCount: 1,
      count: 20,
      quantilesReady: true,
      qLo: [0],
      qHi: [1],
      invSpan: [1],
      exceedCounts: [0],
      rate: [0.01],
      ring: [0, 0],
      ringHead: 0,
      ringSum: 0,
    }
    channel.setState({ ...readyBase, percentileValues: 'bad' as never })
    expect(channel.getState().percentileValues).toEqual([])
    channel.setState({ ...readyBase, percentileValues: [1, Number.NaN, 2, 3] })
    expect(channel.getState().percentileValues).toEqual([1, 2, 3])
    const long = Array.from({ length: 40 }, (_, i) => i)
    channel.setState({ ...readyBase, percentileValues: long })
    expect(channel.getState().percentileValues.length).toBe(32)
    expect(channel.getState().percentileValues[0]).toBe(8)
    // Warmup-phase restore also replays the percentile history.
    const warm = new MultivariateEnvelopeChannel(SMALL)
    warm.setState({
      dimensionCount: 2,
      count: 2,
      quantilesReady: false,
      warmupRows: [[1, 2], [3, 4]],
      percentileValues: [0.5, 0.75],
    })
    expect(warm.getState().percentileValues).toEqual([0.5, 0.75])
  })

  it('exposes calibrated multivariate percentiles through TrcfDetector state', () => {
    const envelope = { ...SMALL }
    const detector = new TrcfDetector({
      envelope,
      attributionEnabled: false,
      driftEnabled: false,
      numberOfTrees: 2,
      windowSize: 8,
    })
    const dims = (i: number) => ({ a: 10 * Math.sin(i / 2) + (i >= 20 ? 60 : 0), b: i % 3 })
    const results = []
    for (let i = 0; i < 24; i++) results.push(detector.detect({ value: 0, timestamp: i, dimensions: dims(i) }, []))
    for (const result of results) {
      expect(result.percentile).toBeGreaterThanOrEqual(0)
      expect(result.percentile).toBeLessThanOrEqual(1)
    }
    const snapshot = detector.getState()
    const restored = new TrcfDetector({
      envelope,
      attributionEnabled: false,
      driftEnabled: false,
      numberOfTrees: 2,
      windowSize: 8,
    })
    restored.setState(snapshot)
    const nextPoint = { value: 0, timestamp: 24, dimensions: dims(24) }
    const a = detector.detect(nextPoint)
    const b = restored.detect(nextPoint)
    expect(b.score).toBeCloseTo(a.score, 9)
    expect(b.percentile).toBeCloseTo(a.percentile, 9)
  })

})

describe('percentile score readout gain', () => {
  const GAINED = {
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
    percentileGradeWeight: 0,
    sustainStrength: 0,
  } as const

  it('scales the emitted score by the fixed-weight calibrated percentile', () => {
    const a = new MultivariateEnvelopeChannel({ ...GAINED, percentileScoreGain: 0 })
    const b = new MultivariateEnvelopeChannel({ ...GAINED, percentileScoreGain: 1 })
    for (let i = 0; i < 20; i++) {
      const row = [Math.sin(i / 2), 2 * Math.cos(i / 3)]
      const base = 1 + (i % 5)
      const ra = a.updateWithPercentile(row, base, 0)
      const rb = b.updateWithPercentile(row, base, 0)
      expect(rb.percentile).toBeCloseTo(ra.percentile, 12)
      const grade = ra.score > 0 ? Math.min(1, -Math.expm1(-ra.score)) : 0
      const readout = 0.5 * ra.percentile + 0.5 * grade
      expect(rb.score).toBeCloseTo(ra.score * (1 + readout), 12)
    }
  })

  it('keeps emitted scores independent of the reported grade weight', () => {
    const traces = [0, 0.5, 1].map((percentileGradeWeight) => {
      const channel = new MultivariateEnvelopeChannel({ ...GAINED, percentileGradeWeight })
      const out: Array<{ score: number; percentile: number }> = []
      for (let i = 0; i < 30; i++) {
        const row = [Math.sin(i / 2), 2 * Math.cos(i / 3)]
        out.push(channel.updateWithPercentile(row, 1 + (i % 5), 0))
      }
      return out
    })
    for (let step = 0; step < 30; step++) {
      expect(traces[1]![step]!.score).toBe(traces[0]![step]!.score)
      expect(traces[2]![step]!.score).toBe(traces[0]![step]!.score)
    }
  })

  it('preserves the gain across state round-trip', () => {
    const a = new MultivariateEnvelopeChannel({ ...GAINED, percentileScoreGain: 1 })
    for (let i = 0; i < 10; i++) a.updateWithPercentile([Math.sin(i), i], 1 + i, 0)
    const snapshot = a.getState()
    const b = new MultivariateEnvelopeChannel(GAINED)
    b.setState(snapshot)
    expect(b.getConfig().percentileScoreGain).toBe(1)
    const ra = a.updateWithPercentile([0.5, 3], 4, 0)
    const rb = b.updateWithPercentile([0.5, 3], 4, 0)
    expect(rb.score).toBeCloseTo(ra.score, 12)
    expect(rb.percentile).toBeCloseTo(ra.percentile, 12)
  })
})
