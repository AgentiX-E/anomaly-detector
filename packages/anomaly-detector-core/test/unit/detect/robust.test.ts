/**
 * RobustResidualDetector — exact order statistics, seasonal residual signals,
 * phase alignment, config validation, and state persistence.
 */
import { describe, it, expect } from 'vitest'
import {
  RollingWindow,
  ROBUST_SCALE_FLOOR_RATIO,
  RobustResidualDetector,
  inferSeasonalPeriod,
  saturateZ,
  gradeFromScore,
} from '../../../src/detect/robust.js'

describe('RollingWindow', () => {
  it('validates capacity', () => {
    expect(() => new RollingWindow(0)).toThrow(RangeError)
    expect(() => new RollingWindow(2.5)).toThrow(RangeError)
  })

  it('returns neutral values when empty', () => {
    const w = new RollingWindow(4)
    expect(w.size).toBe(0)
    expect(w.quantile(0.5)).toBe(0)
    expect(w.median()).toBe(0)
    expect(w.robustScale()).toBe(0)
    expect(w.values()).toEqual([])
  })

  it('ignores non-finite pushes and supports eviction', () => {
    const w = new RollingWindow(3)
    w.push(1)
    w.push(Number.NaN)
    w.push(Number.POSITIVE_INFINITY)
    w.push(3)
    w.push(2)
    expect(w.size).toBe(3)
    expect(w.values()).toEqual([1, 3, 2])
    w.push(10)
    expect(w.values()).toEqual([3, 2, 10])
    expect(w.median()).toBe(3)
  })

  it('computes exact interpolated quantiles', () => {
    const w = new RollingWindow(5)
    for (const v of [10, 20, 30, 40, 50]) w.push(v)
    expect(w.quantile(0)).toBe(10)
    expect(w.quantile(1)).toBe(50)
    expect(w.quantile(0.1)).toBe(14)
    expect(w.quantile(0.25)).toBe(20)
    expect(w.quantile(0.5)).toBe(30)
    expect(w.quantile(0.9)).toBe(46)
    expect(w.quantile(0.5)).toBe(w.median())
  })

  it('computes average percentile ranks including ties', () => {
    const w = new RollingWindow(4)
    expect(w.rankPercentile(1)).toBe(0)
    for (const v of [1, 2, 2, 3]) w.push(v)
    expect(w.rankPercentile(0)).toBe(0)
    expect(w.rankPercentile(1)).toBe(0.25)
    expect(w.rankPercentile(2)).toBe(0.625)
    expect(w.rankPercentile(3)).toBe(1)
    expect(w.rankPercentile(4)).toBe(1)
  })

  it('ranks as if a value were pushed without mutating the window', () => {
    const empty = new RollingWindow(4)
    expect(empty.rankPercentileIncluding(5)).toBe(1)
    expect(empty.size).toBe(0)
    const w = new RollingWindow(4)
    for (const v of [1, 2, 2, 3]) w.push(v)
    const values = [0, 1, 2, 2.5, 3, 4]
    for (const value of values) {
      const twin = new RollingWindow(4)
      for (const v of [1, 2, 2, 3]) twin.push(v)
      twin.push(value)
      expect(w.rankPercentileIncluding(value)).toBeCloseTo(twin.rankPercentile(value), 12)
    }
    const partial = new RollingWindow(4)
    partial.push(1)
    partial.push(3)
    for (const value of [0, 1, 2, 3, 4]) {
      const twin = new RollingWindow(4)
      twin.push(1)
      twin.push(3)
      twin.push(value)
      expect(partial.rankPercentileIncluding(value)).toBeCloseTo(twin.rankPercentile(value), 12)
    }
    expect(w.values()).toEqual([1, 2, 2, 3])
  })

  it('falls back to 10-90 spread when IQR collapses', () => {
    const w = new RollingWindow(10)
    for (let i = 0; i < 8; i++) w.push(5)
    w.push(1)
    w.push(9)
    const scale = w.robustScale()
    expect(scale).toBeGreaterThan(0)
    // q25=q75=5 → IQR=0, q10=5, q90=5 → scale near floor but >0
    expect(Number.isFinite(scale)).toBe(true)
  })

  it('applies a magnitude-relative floor to tied windows', () => {
    const zeros = new RollingWindow(4)
    for (let i = 0; i < 4; i++) zeros.push(0)
    expect(zeros.robustScale()).toBeCloseTo(ROBUST_SCALE_FLOOR_RATIO, 12)
    const large = new RollingWindow(10)
    for (let i = 0; i < 9; i++) large.push(1000)
    large.push(1001)
    // Ties collapse both IQR and 10-90 spread; floor is 0.1% of magnitude.
    expect(large.robustScale()).toBeCloseTo(1000 * ROBUST_SCALE_FLOOR_RATIO, 12)
  })

  it('leaves non-degenerate IQR scaling untouched and magnitude-proportional', () => {
    const small = new RollingWindow(8)
    const large = new RollingWindow(8)
    for (const v of [10, 11, 12, 13, 14, 15, 16, 17]) {
      small.push(v)
      large.push(v * 1000)
    }
    expect(small.robustScale()).toBeCloseTo((3.5 / 1.349), 9)
    expect(large.robustScale()).toBeCloseTo(small.robustScale() * 1000, 6)
  })

  it('serializes and restores', () => {
    const w = new RollingWindow(4)
    for (const v of [4, 2, 8, 1]) w.push(v)
    const json = w.toJSON()
    expect(json.capacity).toBe(4)
    const restored = RollingWindow.fromJSON(json)
    expect(restored.values()).toEqual(w.values())
    expect(restored.median()).toBe(w.median())
    restored.reset()
    expect(restored.size).toBe(0)
  })
})

describe('inferSeasonalPeriod', () => {
  it('returns 0 for invalid deltas', () => {
    expect(inferSeasonalPeriod(0)).toBe(0)
    expect(inferSeasonalPeriod(-1)).toBe(0)
    expect(inferSeasonalPeriod(Number.NaN)).toBe(0)
  })

  it('infers daily seasonality for 5-minute, hourly and 30-minute data', () => {
    expect(inferSeasonalPeriod(5 * 60_000)).toBe(288)
    expect(inferSeasonalPeriod(60 * 60_000)).toBe(24)
    expect(inferSeasonalPeriod(30 * 60_000)).toBe(48)
  })

  it('falls back to hourly seasonality for very fine sampling', () => {
    expect(inferSeasonalPeriod(60_000)).toBe(60)
  })

  it('uses weekly seasonality for bi-daily sampling and returns 0 when too coarse', () => {
    expect(inferSeasonalPeriod(86_400_000 * 2)).toBe(4)
    expect(inferSeasonalPeriod(86_400_000 * 7)).toBe(0)
  })
})

describe('RobustResidualDetector', () => {
  it('validates configuration', () => {
    expect(() => new RobustResidualDetector({ windowSize: 4 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ seasonalCycles: 0 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ minHistory: 0 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ seasonalPeriod: -1 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ weights: { point: Number.NaN } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ weights: { seasonal: -2 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ timeAligned: 'yes' as never })).toThrow(TypeError)
    expect(() => new RobustResidualDetector({ calibrationWindow: 8 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ calibrationWindow: 32.5 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ weights: { windowMean: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ weights: { shape: Number.NaN } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ context: { shapeLength: 5 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ context: { shapeStride: 0 } })).toThrow(RangeError)
  })

  it('returns neutral signal for non-finite values without mutating state', () => {
    const det = new RobustResidualDetector({ seasonalPeriod: 4 })
    const before = det.sampleCount
    const sig = det.update(Number.NaN, 0)
    expect(sig).toEqual({ score: 0, grade: 0, percentile: 0, pointZ: 0, seasonalZ: 0, diffZ: 0, seasonalDiffZ: 0, windowMeanZ: 0, shapeZ: 0, trendZ: 0, novelty: 0, neighborDistance: 0, subspaceZ: 0, knnScore: 0, polyZ: 0, regimeZ: 0, statsKnnScore: 0, arZ: 0, arQuality: 0, dispersionZ: 0, period: 4 })
    expect(det.sampleCount).toBe(before)
    expect(det.seasonalPeriod).toBe(4)
  })

  it('computes a point z-score once history is available', () => {
    const det = new RobustResidualDetector({ windowSize: 64, minHistory: 8, seasonalPeriod: 0 })
    for (let i = 0; i < 30; i++) det.update(i % 2 === 0 ? 10 : 11, i)
    const sig = det.update(100, 31)
    expect(sig.pointZ).toBeGreaterThan(10)
    expect(sig.score).toBeGreaterThan(0)
    expect(sig.grade).toBeGreaterThan(0)
    expect(sig.grade).toBeLessThan(1)
    expect(det.deviationZ(100)).toBeGreaterThan(10)
    expect(det.deviationZ(Number.NaN)).toBe(0)
  })

  it('computes dispersion expansion evidence from short vs long scale', () => {
    const fresh = new RobustResidualDetector({ windowSize: 256, minHistory: 8, seasonalPeriod: 0 })
    expect(fresh.dispersionExpansion()).toBe(0)

    const early = new RobustResidualDetector({ windowSize: 256, minHistory: 40, seasonalPeriod: 0 })
    for (let i = 0; i < 32; i++) early.update(i % 2 === 0 ? 0 : 10, i)
    // Short window is full with non-zero deviation but history requirement is not met.
    expect(early.dispersionExpansion()).toBe(0)

    const steady = new RobustResidualDetector({ windowSize: 256, minHistory: 8, seasonalPeriod: 0 })
    for (let i = 0; i < 150; i++) steady.update(i % 2, i)
    // Ratio shortStd / longScale is below the 1.5x floor.
    expect(steady.dispersionExpansion()).toBe(0)
    for (let i = 150; i < 182; i++) steady.update(i % 2 === 0 ? 10 : -10, i)
    const expansion = steady.dispersionExpansion()
    expect(expansion).toBeGreaterThan(1)

    const constant = new RobustResidualDetector({ windowSize: 256, minHistory: 8, seasonalPeriod: 0 })
    for (let i = 0; i < 80; i++) constant.update(3, i)
    expect(constant.dispersionExpansion()).toBe(0)
  })

  it('detects seasonal residuals using explicit period and timestamp phases', () => {
    const det = new RobustResidualDetector({ windowSize: 128, minHistory: 4, seasonalPeriod: 4 })
    // Repeat a clear seasonal cycle several times.
    const base = [10, 30, 20, 5]
    for (let c = 0; c < 12; c++) {
      for (let p = 0; p < 4; p++) det.update(base[p]! + (c % 2) * 0.1, c * 4 + p)
    }
    expect(det.seasonalPeriod).toBe(4)
    const sig = det.update(100, 100)
    expect(sig.seasonalZ).toBeGreaterThan(10)
    expect(sig.score).toBeGreaterThan(0.5)
    expect(sig.period).toBe(4)
    // Subsequent low value is normal
    const normal = det.update(30, 101)
    expect(normal.score).toBeLessThan(sig.score)
  })

  it('infers period online from timestamps and ramps during warmup', () => {
    const det = new RobustResidualDetector({ windowSize: 64, minHistory: 4 })
    let lastScore = 0
    for (let i = 0; i < 600; i++) {
      const sig = det.update(50 + Math.sin((i / 288) * Math.PI * 2) * 5, i * 5 * 60_000)
      lastScore = sig.score
      if (i === 1) expect(sig.period).toBe(288)
      if (i === 0) expect(sig.score).toBeCloseTo(0, 6)
    }
    expect(lastScore).toBeGreaterThanOrEqual(0)
    expect(det.seasonalPeriod).toBe(288)
  })

  it('supports time-aligned phases across gaps and backward timestamps', () => {
    const det = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 4,
      seasonalPeriod: 24,
      timeAligned: true,
    })
    let t = 0
    for (let i = 0; i < 80; i++) {
      const sig = det.update(20 + Math.sin((i % 24) / 24 * Math.PI * 2) * 10, t)
      expect(sig.period).toBe(24)
      t += i === 30 ? 3 * 3_600_000 : 3_600_000
      if (i === 50) t -= 3_600_000 // backward timestamp branch
    }
    const sig = det.update(500, t + 3_600_000)
    expect(sig.score).toBeGreaterThan(0)
  })

  it('round-trips state including long-horizon residuals', () => {
    const det = new RobustResidualDetector({ windowSize: 32, minHistory: 4, seasonalPeriod: 4 })
    for (let i = 0; i < 100; i++) det.update(10 + (i % 4), i)
    const state = det.getState()
    expect(state.phaseClock).toBeTypeOf('number')

    const restored = new RobustResidualDetector({ windowSize: 32, minHistory: 4 })
    restored.setState(state)
    expect(restored.sampleCount).toBe(det.sampleCount)
    expect(restored.seasonalPeriod).toBe(4)
    const a = det.update(50, 101)
    const b = restored.update(50, 101)
    expect(b.score).toBeCloseTo(a.score, 8)

    // Legacy state without long-horizon window
    const legacy = { ...state, longResidualWindow: undefined }
    const legacyDet = new RobustResidualDetector({ windowSize: 32, minHistory: 4 })
    legacyDet.setState(legacy)
    expect(legacyDet.sampleCount).toBe(100)

    // Mismatched phase array is rebuilt
    const mismatch = { ...state, phases: [] }
    const mismatchDet = new RobustResidualDetector({ windowSize: 32, minHistory: 4 })
    mismatchDet.setState(mismatch)
    expect(mismatchDet.sampleCount).toBe(100)
  })

  it('rejects unsupported state versions', () => {
    const det = new RobustResidualDetector()
    expect(() => det.setState({ version: 2 } as never)).toThrow(/Unsupported/)
  })

  it('resets all internal buffers', () => {
    const det = new RobustResidualDetector({ seasonalPeriod: 4 })
    for (let i = 0; i < 50; i++) det.update(10 + (i % 4), i)
    det.reset()
    expect(det.sampleCount).toBe(0)
    expect(det.seasonalPeriod).toBe(4)
    expect(det.update(10, 1000).score).toBeLessThan(0.1)
  })

  it('resets inferred period tracking when configured without explicit period', () => {
    const det = new RobustResidualDetector()
    for (let i = 0; i < 100; i++) det.update(10, i * 5 * 60_000)
    expect(det.seasonalPeriod).toBe(288)
    det.reset()
    expect(det.sampleCount).toBe(0)
    // period remains inferred but buffers were cleared
    expect(det.seasonalPeriod).toBe(288)
  })

  it('saturateZ and gradeFromScore clamp safely', () => {
    expect(saturateZ(Number.NaN)).toBe(0)
    expect(saturateZ(-5)).toBe(0)
    expect(saturateZ(0)).toBe(0)
    expect(saturateZ(1e12)).toBeCloseTo(Math.log1p(1e12), 6)
    expect(gradeFromScore(Number.NaN)).toBe(0)
    expect(gradeFromScore(-1)).toBe(0)
    expect(gradeFromScore(1)).toBeCloseTo(1 - Math.exp(-1), 6)
  })
})

describe('RobustResidualDetector — internal z saturation', () => {
  const pointOnly = {
    windowSize: 16,
    minHistory: 4,
    seasonalPeriod: 0,
    weights: {
      point: 1,
      seasonal: 0,
      diff: 0,
      seasonalDiff: 0,
      windowMean: 0,
      shape: 0,
      novelty: 0,
      neighbor: 0,
      trend: 0,
      subspace: 0,
    },
    knnView: { scale: 0 },
    polyView: { scale: 0 },
    regimeView: { scale: 0 },
  }

  it('clamps internal channel z-scores before score saturation', () => {
    const det = new RobustResidualDetector(pointOnly)
    for (let i = 0; i < 4; i++) det.update(0, i)
    // Degenerate zero history uses the relative floor 1e-3: 10 / 1e-3 = 1e4.
    expect(det.deviationZ(10)).toBeCloseTo(1e4, 6)
    const sig = det.update(2000, 4)
    // Raw deviation is 2000 / 1e-3 = 2e6, clamped to the 1e6 channel cap.
    expect(sig.pointZ).toBe(1e6)
    expect(sig.score).toBeCloseTo(Math.log1p(1e6), 9)
    expect(sig.score).toBeLessThan(Math.log1p(2e6))
  })

  it('clamps internal diff and seasonal residuals before scoring', () => {
    const pointFree = new RobustResidualDetector({
      ...pointOnly,
      seasonalPeriod: 2,
      weights: { ...pointOnly.weights, point: 0, diff: 1 },
    })
    for (let i = 0; i < 5; i++) pointFree.update(0, i)
    const diffSig = pointFree.update(2000, 5)
    expect(diffSig.diffZ).toBe(1e6)
    expect(diffSig.score).toBeCloseTo(Math.log1p(1e6), 9)

    const seasonal = new RobustResidualDetector({
      ...pointOnly,
      seasonalPeriod: 2,
      weights: { ...pointOnly.weights, point: 0, seasonal: 1 },
    })
    for (let i = 0; i < 8; i++) seasonal.update(0, i)
    const seasonalSig = seasonal.update(2000, 8)
    expect(seasonalSig.seasonalZ).toBe(1e6)
    expect(seasonalSig.score).toBeCloseTo(Math.log1p(1e6), 9)
  })
})

describe('RobustResidualDetector — additional branches', () => {
  it('bounds the recent-delta buffer when no cycle can be inferred', () => {
    const det = new RobustResidualDetector({ windowSize: 32, minHistory: 4 })
    for (let i = 0; i < 50; i++) det.update(10, i) // 1ms deltas → no supported cycle
    expect(det.seasonalPeriod).toBe(0)
    const state = det.getState()
    expect(state.timestamps!.length).toBeLessThanOrEqual(32)
  })

  it('uses time-aligned phases with inferred cycle and gaps', () => {
    const det = new RobustResidualDetector({ windowSize: 64, minHistory: 4, timeAligned: true })
    let t = 0
    for (let i = 0; i < 400; i++) {
      det.update(10 + Math.sin((i % 288) / 288 * Math.PI * 2) * 3, t)
      t += i === 200 ? 60 * 60_000 : 5 * 60_000
    }
    expect(det.seasonalPeriod).toBe(288)
    const sig = det.update(500, t)
    expect(sig.score).toBeGreaterThan(0)
  })

  it('resets a fresh detector with no inferred period', () => {
    const det = new RobustResidualDetector()
    det.reset()
    expect(det.sampleCount).toBe(0)
    expect(det.seasonalPeriod).toBe(0)
  })

  it('calibrates scores causally into a bounded percentile', () => {
    const det = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 8,
      seasonalPeriod: 0,
      calibrationWindow: 64,
      percentileBulkGradeWeight: 0,
    })
    const percentiles: number[] = []
    for (let i = 0; i < 40; i++) percentiles.push(det.update(i % 2 === 0 ? 10 : 11, i).percentile)
    for (const p of percentiles) {
      expect(p).toBeGreaterThanOrEqual(0)
      expect(p).toBeLessThanOrEqual(1)
    }
    const spike = det.update(1000, 40)
    expect(spike.percentile).toBeGreaterThan(0.95)
    expect(spike.percentile).toBeLessThanOrEqual(1)
    // A second plateau point has a smaller innovation but remains high-rank.
    const plateau = det.update(1000.5, 41)
    expect(plateau.percentile).toBeGreaterThan(0.9)
    expect(plateau.percentile).toBeLessThanOrEqual(1)
  })

  it('blends the reported percentile with a powered main grade using a configurable weight', () => {
    const base = {
      windowSize: 64,
      minHistory: 8,
      seasonalPeriod: 0,
      calibrationWindow: 64,
      percentileBulkGradeWeight: 0,
    }
    const pureRank = new RobustResidualDetector({ ...base, percentileGradeWeight: 0 })
    const pureGrade = new RobustResidualDetector({
      ...base,
      percentileGradeWeight: 1,
      percentileGradeExponent: 1,
    })
    const purePow = new RobustResidualDetector({ ...base, percentileGradeWeight: 1 })
    const blended = new RobustResidualDetector(base)
    const config = blended.getState().config
    const weight = config.percentileGradeWeight
    const exponent = config.percentileGradeExponent
    expect(weight).toBe(0.02)
    expect(exponent).toBe(0.25)
    for (let i = 0; i < 60; i++) {
      const value = i % 7 === 0 ? 40 + i : 10 + (i % 3)
      const rankResult = pureRank.update(value, i)
      const gradeResult = pureGrade.update(value, i)
      const powResult = purePow.update(value, i)
      const blendResult = blended.update(value, i)
      expect(blendResult.score).toBe(rankResult.score)
      expect(blendResult.score).toBe(gradeResult.score)
      expect(gradeResult.percentile).toBeCloseTo(gradeResult.grade, 12)
      expect(powResult.percentile).toBeCloseTo(Math.pow(powResult.grade, exponent), 12)
      expect(blendResult.percentile).toBeCloseTo(
        (1 - weight) * rankResult.percentile + weight * Math.pow(blendResult.grade, exponent),
        12,
      )
    }
  })

  it('validates the univariate percentile grade weight and exponent and persists non-default values', () => {
    expect(() => new RobustResidualDetector({ percentileGradeWeight: -0.01 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ percentileGradeWeight: 1.01 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ percentileGradeWeight: Number.NaN })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ percentileGradeWeight: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ percentileGradeExponent: 0 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ percentileGradeExponent: -0.5 })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ percentileGradeExponent: Number.NaN })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ percentileGradeExponent: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    )
    expect(new RobustResidualDetector({ percentileGradeWeight: 0 }).getState().config.percentileGradeWeight).toBe(0)
    expect(new RobustResidualDetector({ percentileGradeWeight: 1 }).getState().config.percentileGradeWeight).toBe(1)
    expect(new RobustResidualDetector({ percentileGradeExponent: 1 }).getState().config.percentileGradeExponent).toBe(1)
    const det = new RobustResidualDetector({
      windowSize: 48,
      minHistory: 8,
      seasonalPeriod: 0,
      calibrationWindow: 48,
      percentileGradeWeight: 0.25,
      percentileGradeExponent: 0.5,
    })
    for (let i = 0; i < 30; i++) det.update(i % 5 === 0 ? 30 : 2, i)
    const restored = new RobustResidualDetector({ windowSize: 48, minHistory: 8, calibrationWindow: 48 })
    restored.setState(det.getState())
    expect(restored.getState().config.percentileGradeWeight).toBe(0.25)
    expect(restored.getState().config.percentileGradeExponent).toBe(0.5)
    for (let i = 30; i < 45; i++) {
      const a = det.update(i % 6 === 0 ? 25 : 3, i)
      const b = restored.update(i % 6 === 0 ? 25 : 3, i)
      expect(b.score).toBe(a.score)
      expect(b.percentile).toBeCloseTo(a.percentile, 12)
    }
  })

  it('persists and restores the calibration history and tolerates legacy state', () => {
    const det = new RobustResidualDetector({ windowSize: 32, minHistory: 4, calibrationWindow: 32 })
    for (let i = 0; i < 20; i++) det.update(i % 3, i)
    const restored = new RobustResidualDetector({ windowSize: 32, minHistory: 4, calibrationWindow: 32 })
    restored.setState(det.getState())
    expect(restored.getState().calibrationWindow).toEqual(det.getState().calibrationWindow)
    const a = det.update(99, 20)
    const b = restored.update(99, 20)
    expect(b.percentile).toBeCloseTo(a.percentile, 12)

    const legacy = new RobustResidualDetector()
    const state = det.getState() as Record<string, unknown>
    delete state.calibrationWindow
    legacy.setState(state as never)
    expect(legacy.getState().calibrationWindow).toEqual([])
    expect(() => legacy.update(1, 1)).not.toThrow()
  })

  it('restores minimal legacy state with all optional fields missing', () => {
    const det = new RobustResidualDetector()
    det.setState({ version: 1, config: { windowSize: 16, seasonalPeriod: 0, seasonalCycles: 2, minHistory: 2, weights: { point: 0.2, seasonal: 1, diff: 0.1, seasonalDiff: 0 }, timeAligned: false }, count: 3, lastValue: null, lastTimestamp: null, timestamps: [], pointWindow: [], diffWindow: [], residualWindow: [1, 2, 3, 4, 5, 6, 7, 8], seasonalDiffWindow: [], phases: [], period: 0 } as never)
    expect(det.sampleCount).toBe(3)
    expect(det.getState().longResidualWindow).toEqual([1])

    // Completely minimal state exercises all default fallbacks.
    const minimal = new RobustResidualDetector()
    minimal.setState({
      version: 1,
      config: {
        windowSize: 16,
        seasonalPeriod: 0,
        seasonalCycles: 2,
        minHistory: 2,
        weights: { point: 0.2, seasonal: 1, diff: 0.1, seasonalDiff: 0 },
        timeAligned: false,
      },
    } as never)
    expect(minimal.sampleCount).toBe(0)
    expect(minimal.getState().period).toBe(0)
  })
})

describe('RollingWindow.excessMomentsAbove', () => {
  it('returns zero moments for empty windows and empty excess sets', () => {
    const empty = new RollingWindow(8)
    expect(empty.excessMomentsAbove(1)).toEqual({ count: 0, mean: 0, variance: 0 })
    const window = new RollingWindow(8)
    for (const value of [1, 2, 2, 4, 10]) window.push(value)
    expect(window.excessMomentsAbove(10)).toEqual({ count: 0, mean: 0, variance: 0 })
    expect(window.excessMomentsAbove(100)).toEqual({ count: 0, mean: 0, variance: 0 })
  })

  it('computes population moments of values strictly above the threshold', () => {
    const window = new RollingWindow(8)
    for (const value of [1, 2, 2, 4, 10]) window.push(value)
    const moments = window.excessMomentsAbove(2)
    expect(moments.count).toBe(2)
    expect(moments.mean).toBeCloseTo(5, 12)
    expect(moments.variance).toBeCloseTo(9, 12)
    // Ties equal to the threshold produce no excess; eviction updates moments.
    window.push(6)
    window.push(8)
    window.push(12)
    const shrunk = window.excessMomentsAbove(2)
    expect(shrunk.count).toBe(5)
    expect(shrunk.mean).toBeCloseTo(6, 12)
    expect(shrunk.variance).toBeCloseTo(8, 12)
  })

  it('matches brute-force excess moments across random windows', () => {
    let seed = 123456789
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return seed / 2147483648
    }
    const window = new RollingWindow(32)
    const values: number[] = []
    for (let i = 0; i < 200; i++) {
      const value = Math.round(random() * 50) / 2
      window.push(value)
      values.push(value)
      if (values.length > 32) values.shift()
      const threshold = Math.round(random() * 40) / 2
      const excesses = values.filter((v) => v > threshold).map((v) => v - threshold)
      const moments = window.excessMomentsAbove(threshold)
      expect(moments.count).toBe(excesses.length)
      if (excesses.length > 0) {
        const mean = excesses.reduce((a, b) => a + b, 0) / excesses.length
        const variance =
          excesses.reduce((a, v) => a + (v - mean) * (v - mean), 0) / excesses.length
        expect(moments.mean).toBeCloseTo(mean, 10)
        expect(moments.variance).toBeCloseTo(variance, 10)
      }
    }
  })
})

describe('RobustResidualDetector tail calibration of the reported percentile', () => {
  const base = {
    windowSize: 32,
    minHistory: 4,
    seasonalPeriod: 0,
    calibrationWindow: 512,
    percentileBulkGradeWeight: 0,
  }
  const stream = (count: number) =>
    Array.from({ length: count }, (_, i) => (i % 37 === 0 ? 80 + (i % 13) : 10 + (i % 3)))

  it('exposes defaults and validates the tail calibration parameters', () => {
    const config = new RobustResidualDetector(base).getState().config
    expect(config.percentileTailAlpha).toBe(0.02)
    expect(config.percentileTailWeight).toBe(0.05)
    expect(config.percentileTailGateRanks).toBe(4)
    for (const weight of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileTailWeight: weight })).toThrow(
        'robust.percentileTailWeight must be in [0, 1]',
      )
    }
    for (const alpha of [0, -0.1, 0.5, 0.75, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileTailAlpha: alpha })).toThrow(
        'robust.percentileTailAlpha must be in (0, 0.5)',
      )
    }
    for (const ranks of [-1, 0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileTailGateRanks: ranks })).toThrow(
        'robust.percentileTailGateRanks must be a non-negative integer',
      )
    }
  })

  it('mixes the tail percentile linearly in the weight without changing score or grade', () => {
    const off = new RobustResidualDetector({ ...base, percentileTailWeight: 0 })
    const half = new RobustResidualDetector({ ...base, percentileTailWeight: 0.5 })
    const full = new RobustResidualDetector({ ...base, percentileTailWeight: 1 })
    let changed = 0
    for (const [index, value] of stream(700).entries()) {
      const a = off.update(value, index)
      const b = half.update(value, index)
      const c = full.update(value, index)
      expect(b.score).toBe(a.score)
      expect(c.score).toBe(a.score)
      expect(b.grade).toBe(a.grade)
      expect(c.grade).toBe(a.grade)
      expect(b.percentile).toBeCloseTo(0.5 * a.percentile + 0.5 * c.percentile, 12)
      expect(c.percentile).toBeGreaterThanOrEqual(0)
      expect(c.percentile).toBeLessThanOrEqual(1)
      if (Math.abs(c.percentile - a.percentile) > 1e-12) changed += 1
    }
    expect(changed).toBeGreaterThan(0)
  })

  it('leaves the percentile untouched until enough past history exists', () => {
    const off = new RobustResidualDetector({ ...base, percentileTailWeight: 0 })
    const on = new RobustResidualDetector({ ...base, percentileTailWeight: 1 })
    const values = stream(700)
    for (let i = 0; i < 255; i++) {
      const a = off.update(values[i]!, i)
      const b = on.update(values[i]!, i)
      expect(b.percentile).toBe(a.percentile)
    }
    let differs = false
    for (let i = 255; i < values.length; i++) {
      const a = off.update(values[i]!, i)
      const b = on.update(values[i]!, i)
      if (Math.abs(a.percentile - b.percentile) > 1e-12) differs = true
    }
    expect(differs).toBe(true)
  })

  it('gates tail recalibration to the top calibration-window order statistics', () => {
    const off = new RobustResidualDetector({ ...base, percentileTailWeight: 0 })
    const gated = new RobustResidualDetector({ ...base, percentileTailWeight: 1 })
    const ungated = new RobustResidualDetector({
      ...base,
      percentileTailWeight: 1,
      percentileTailGateRanks: 0,
    })
    let gatedChanges = 0
    let ungatedChanges = 0
    for (const [index, value] of stream(900).entries()) {
      const a = off.update(value, index)
      const b = gated.update(value, index)
      const c = ungated.update(value, index)
      const gate = 1 - 4 / base.calibrationWindow
      if (Math.abs(b.percentile - a.percentile) > 1e-12) {
        gatedChanges += 1
        expect(a.percentile).toBeGreaterThanOrEqual(gate)
      }
      if (Math.abs(c.percentile - a.percentile) > 1e-12) ungatedChanges += 1
      if (a.percentile < gate) expect(b.percentile).toBe(a.percentile)
    }
    expect(gatedChanges).toBeGreaterThan(0)
    expect(ungatedChanges).toBeGreaterThan(gatedChanges)
  })

  it('persists and restores the tail calibration configuration and outputs', () => {
    const config = { ...base, percentileTailAlpha: 0.05, percentileTailWeight: 0.1, percentileTailGateRanks: 2 }
    const original = new RobustResidualDetector(config)
    const values = stream(640)
    for (let i = 0; i < 500; i++) original.update(values[i]!, i)
    const state = original.getState()
    expect(state.config.percentileTailAlpha).toBe(0.05)
    expect(state.config.percentileTailWeight).toBe(0.1)
    expect(state.config.percentileTailGateRanks).toBe(2)
    const restored = new RobustResidualDetector(base)
    restored.setState(state)
    expect(restored.getState().config.percentileTailAlpha).toBe(0.05)
    expect(restored.getState().config.percentileTailWeight).toBe(0.1)
    expect(restored.getState().config.percentileTailGateRanks).toBe(2)
    for (let i = 500; i < values.length; i++) {
      const a = original.update(values[i]!, i)
      const b = restored.update(values[i]!, i)
      expect(b.score).toBe(a.score)
      expect(b.percentile).toBeCloseTo(a.percentile, 12)
    }
    // Legacy snapshots normalize the new fields to their defaults.
    const legacyState = JSON.parse(JSON.stringify(state)) as Record<string, never>
    delete legacyState.config.percentileTailAlpha
    delete legacyState.config.percentileTailWeight
    delete legacyState.config.percentileTailGateRanks
    const legacy = new RobustResidualDetector(base)
    legacy.setState(legacyState as never)
    expect(legacy.getState().config.percentileTailAlpha).toBe(0.02)
    expect(legacy.getState().config.percentileTailWeight).toBe(0.05)
    expect(legacy.getState().config.percentileTailGateRanks).toBe(4)
  })
})

describe('RobustResidualDetector bulk grade calibration of the reported percentile', () => {
  const base = {
    windowSize: 32,
    minHistory: 4,
    seasonalPeriod: 0,
    calibrationWindow: 512,
    percentileTailWeight: 0,
  }
  const stream = (count: number) =>
    Array.from({ length: count }, (_, i) => (i % 37 === 0 ? 80 + (i % 13) : 10 + (i % 3)))

  it('exposes defaults and validates the bulk calibration parameters', () => {
    const config = new RobustResidualDetector({ ...base, percentileBulkGradeWeight: undefined }).getState().config
    expect(config.percentileBulkGradeWeight).toBe(0.96)
    expect(config.percentileBulkTailStart).toBe(0.95)
    expect(config.percentileBulkTailEnd).toBe(0.99915)
    expect(config.percentileBulkFadeExponent).toBeCloseTo(0.055, 12)
    expect(config.percentileBulkRampWeight).toBe(1)
    expect(config.percentileBulkRampExponent).toBe(4)
    expect(config.percentileBulkBridgeWeight).toBe(0.55)
    for (const weight of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileBulkGradeWeight: weight })).toThrow(
        'robust.percentileBulkGradeWeight must be in [0, 1]',
      )
    }
    for (const start of [-0.1, 1, 1.2, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileBulkTailStart: start })).toThrow(
        'robust.percentileBulkTailStart must be in [0, 1)',
      )
    }
    for (const end of [0, 0.5, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileBulkTailEnd: end })).toThrow(
        'robust.percentileBulkTailEnd must be in (percentileBulkTailStart, 1]',
      )
    }
    expect(
      () =>
        new RobustResidualDetector({
          percentileBulkTailStart: 0.9,
          percentileBulkTailEnd: 0.9,
        }),
    ).toThrow('robust.percentileBulkTailEnd must be in (percentileBulkTailStart, 1]')
    for (const exponent of [0, -0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        () => new RobustResidualDetector({ percentileBulkFadeExponent: exponent }),
      ).toThrow('robust.percentileBulkFadeExponent must be a finite number > 0')
    }
    for (const weight of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileBulkRampWeight: weight })).toThrow(
        'robust.percentileBulkRampWeight must be in [0, 1]',
      )
    }
    for (const exponent of [0, -0.1, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        () => new RobustResidualDetector({ percentileBulkRampExponent: exponent }),
      ).toThrow('robust.percentileBulkRampExponent must be a finite number > 0')
    }
    for (const weight of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileBulkBridgeWeight: weight })).toThrow(
        'robust.percentileBulkBridgeWeight must be in [0, 1]',
      )
    }
  })

  it('applies the configured blend below the start, fades linearly, and leaves the tail untouched', () => {
    const config = {
      ...base,
      percentileBulkGradeWeight: 0.75,
      percentileBulkRampWeight: 0.75,
      percentileBulkTailStart: 0.5,
      percentileBulkTailEnd: 0.8,
      percentileBulkFadeExponent: 1,
      percentileBulkBridgeWeight: 0,
    }
    const off = new RobustResidualDetector({ ...base, percentileBulkGradeWeight: 0 })
    const on = new RobustResidualDetector(config)
    const full = new RobustResidualDetector({
      ...base,
      percentileBulkGradeWeight: 1,
      percentileBulkTailStart: 0.5,
      percentileBulkTailEnd: 0.8,
      percentileBulkFadeExponent: 1,
      percentileBulkBridgeWeight: 0,
    })
    let below = 0
    let fade = 0
    let above = 0
    for (const [index, value] of stream(900).entries()) {
      const a = off.update(value, index)
      const b = on.update(value, index)
      const c = full.update(value, index)
      expect(b.score).toBe(a.score)
      expect(c.score).toBe(a.score)
      expect(b.grade).toBe(a.grade)
      expect(c.grade).toBe(a.grade)
      let expected = a.percentile
      if (a.percentile < 0.8) {
        const factor = a.percentile <= 0.5 ? 1 : (0.8 - a.percentile) / (0.8 - 0.5)
        expected = Math.min(1, Math.max(0, a.percentile + 0.75 * factor * (a.grade - a.percentile)))
        if (a.percentile <= 0.5) {
          below += 1
          expect(c.percentile).toBeCloseTo(c.grade, 12)
        } else fade += 1
      } else {
        above += 1
        expect(b.percentile).toBe(a.percentile)
        expect(c.percentile).toBe(a.percentile)
      }
      expect(b.percentile).toBeCloseTo(expected, 12)
      expect(b.percentile).toBeGreaterThanOrEqual(0)
      expect(b.percentile).toBeLessThanOrEqual(1)
    }
    expect(below).toBeGreaterThan(0)
    expect(fade).toBeGreaterThan(0)
    expect(above).toBeGreaterThan(0)
  })

  it('applies the configured power fade and leaves the tail endpoint untouched', () => {
    const config = {
      ...base,
      calibrationWindow: 8192,
      percentileBulkGradeWeight: 0.75,
      percentileBulkRampWeight: 0.75,
      percentileBulkTailStart: 0.5,
      percentileBulkTailEnd: 0.8,
      percentileBulkFadeExponent: 0.5,
      percentileBulkBridgeWeight: 0,
    }
    const off = new RobustResidualDetector({
      ...base,
      calibrationWindow: 8192,
      percentileBulkGradeWeight: 0,
    })
    const on = new RobustResidualDetector(config)
    let faded = 0
    let tail = 0
    for (const [index, value] of stream(1200).entries()) {
      const a = off.update(value, index)
      const b = on.update(value, index)
      expect(b.score).toBe(a.score)
      expect(b.grade).toBe(a.grade)
      let expected = a.percentile
      if (a.percentile < 0.8) {
        const factor =
          a.percentile <= 0.5 ? 1 : Math.sqrt((0.8 - a.percentile) / (0.8 - 0.5))
        expected = Math.min(
          1,
          Math.max(0, a.percentile + 0.75 * factor * (a.grade - a.percentile)),
        )
        if (a.percentile > 0.5) faded += 1
      } else {
        tail += 1
        expect(b.percentile).toBe(a.percentile)
      }
      expect(b.percentile).toBeCloseTo(expected, 12)
    }
    expect(faded).toBeGreaterThan(0)
    expect(tail).toBeGreaterThan(0)
  })

  it('ramps the bulk weight from the configured low-percentile weight to the bulk weight', () => {
    const config = {
      ...base,
      percentileBulkGradeWeight: 0.5,
      percentileBulkTailStart: 0.5,
      percentileBulkTailEnd: 0.8,
      percentileBulkFadeExponent: 1,
      percentileBulkRampWeight: 1,
      percentileBulkRampExponent: 2,
      percentileBulkBridgeWeight: 0,
    }
    const off = new RobustResidualDetector({ ...base, percentileBulkGradeWeight: 0 })
    const on = new RobustResidualDetector(config)
    let ramped = 0
    let faded = 0
    for (const [index, value] of stream(900).entries()) {
      const a = off.update(value, index)
      const b = on.update(value, index)
      expect(b.score).toBe(a.score)
      expect(b.grade).toBe(a.grade)
      let expected = a.percentile
      if (a.percentile < 0.8) {
        let weight = 0.5
        if (a.percentile < 0.5) {
          const ramp = Math.pow(a.percentile / 0.5, 2)
          weight = 1 + (0.5 - 1) * ramp
          ramped += 1
        } else {
          faded += 1
        }
        const factor = a.percentile <= 0.5 ? 1 : (0.8 - a.percentile) / (0.8 - 0.5)
        expected = Math.min(
          1,
          Math.max(0, a.percentile + weight * factor * (a.grade - a.percentile)),
        )
      } else {
        expect(b.percentile).toBe(a.percentile)
      }
      expect(b.percentile).toBeCloseTo(expected, 12)
    }
    expect(ramped).toBeGreaterThan(0)
    expect(faded).toBeGreaterThan(0)
  })

  it('recovers the constant bulk weight when the ramp weight equals the bulk weight', () => {
    const config = {
      ...base,
      percentileBulkGradeWeight: 0.6,
      percentileBulkTailStart: 0.5,
      percentileBulkTailEnd: 0.8,
      percentileBulkFadeExponent: 1,
      percentileBulkRampWeight: 0.6,
      percentileBulkBridgeWeight: 0,
    }
    const shallow = new RobustResidualDetector({ ...config, percentileBulkRampExponent: 0.5 })
    const steep = new RobustResidualDetector({ ...config, percentileBulkRampExponent: 8 })
    for (const [index, value] of stream(900).entries()) {
      const a = shallow.update(value, index)
      const b = steep.update(value, index)
      expect(a.score).toBe(b.score)
      expect(b.percentile).toBeCloseTo(a.percentile, 12)
    }
  })

  it('default parameters leave the post-gate extreme tail unchanged and weight 0 recovers the pre-blend percentile', () => {
    const highWindow = { ...base, calibrationWindow: 8192 }
    const off = new RobustResidualDetector({ ...highWindow, percentileBulkGradeWeight: 0 })
    const bridgeOff = new RobustResidualDetector({
      ...highWindow,
      percentileBulkBridgeWeight: 0,
    })
    const on = new RobustResidualDetector(highWindow)
    const gate = 1 - 4 / 8192
    let seed = 123456789
    const random = () => {
      seed = (1664525 * seed + 1013904223) >>> 0
      return seed / 2 ** 32
    }
    const walk = Array.from({ length: 1600 }, (_, i) => 10 + 0.002 * i + random())
    let changed = 0
    let bridged = 0
    let tailPoints = 0
    for (const [index, value] of walk.entries()) {
      const a = off.update(value, index)
      const c = bridgeOff.update(value, index)
      const b = on.update(value, index)
      expect(b.score).toBe(a.score)
      expect(b.grade).toBe(a.grade)
      if (c.percentile >= gate) {
        tailPoints += 1
        expect(b.percentile).toBe(c.percentile)
        expect(b.percentile).toBe(a.percentile)
      } else if (c.percentile >= 0.99915 && c.grade < c.percentile) {
        bridged += 1
        const expected = c.percentile + 0.55 * (c.grade - c.percentile)
        expect(b.percentile).toBeCloseTo(expected, 12)
      } else {
        expect(b.percentile).toBe(c.percentile)
      }
      if (Math.abs(c.percentile - a.percentile) > 1e-12) changed += 1
      expect(b.percentile).toBeGreaterThanOrEqual(0)
      expect(b.percentile).toBeLessThanOrEqual(1)
    }
    expect(changed).toBeGreaterThan(0)
    expect(bridged).toBeGreaterThan(0)
    expect(tailPoints).toBeGreaterThan(0)
  })

  it('bridges the handover gap with a one-sided grade pull toward the bulk ordering', () => {
    const config = {
      ...base,
      percentileBulkGradeWeight: 0.75,
      percentileBulkRampWeight: 0.75,
      percentileBulkTailStart: 0,
      percentileBulkTailEnd: 0.05,
      percentileBulkFadeExponent: 1,
      percentileBulkBridgeWeight: 0.4,
    }
    const offBridge = new RobustResidualDetector({ ...config, percentileBulkBridgeWeight: 0 })
    const on = new RobustResidualDetector(config)
    const gate = 1 - 4 / 512
    let pulled = 0
    let untouched = 0
    let above = 0
    for (const [index, value] of stream(900).entries()) {
      const a = offBridge.update(value, index)
      const b = on.update(value, index)
      expect(b.score).toBe(a.score)
      expect(b.grade).toBe(a.grade)
      if (a.percentile >= 0.05 && a.percentile < gate) {
        if (a.grade < a.percentile) {
          pulled += 1
          expect(b.percentile).toBeCloseTo(a.percentile + 0.4 * (a.grade - a.percentile), 12)
          expect(b.percentile).toBeLessThan(a.percentile)
        } else {
          untouched += 1
          expect(b.percentile).toBe(a.percentile)
        }
      } else {
        if (a.percentile >= gate) above += 1
        expect(b.percentile).toBe(a.percentile)
      }
      expect(b.percentile).toBeGreaterThanOrEqual(0)
      expect(b.percentile).toBeLessThanOrEqual(1)
    }
    expect(pulled).toBeGreaterThan(0)
    expect(untouched).toBeGreaterThan(0)
    expect(above).toBeGreaterThan(0)
  })

  it('skips the handover bridge when the tail gate is disabled or the bridge weight is zero', () => {
    const config = {
      ...base,
      percentileBulkTailStart: 0,
      percentileBulkTailEnd: 0.05,
      percentileBulkFadeExponent: 1,
      percentileBulkBridgeWeight: 0.4,
    }
    const disabledGate = new RobustResidualDetector({ ...config, percentileTailGateRanks: 0 })
    const zeroBridge = new RobustResidualDetector({ ...config, percentileBulkBridgeWeight: 0 })
    for (const [index, value] of stream(600).entries()) {
      expect(disabledGate.update(value, index).percentile).toBe(
        zeroBridge.update(value, index).percentile,
      )
    }
  })

  it('persists and restores the bulk calibration configuration and legacy defaults', () => {
    const original = new RobustResidualDetector({
      ...base,
      percentileBulkGradeWeight: 0.4,
      percentileBulkTailStart: 0.8,
      percentileBulkTailEnd: 0.95,
      percentileBulkFadeExponent: 0.3,
      percentileBulkRampWeight: 0.9,
      percentileBulkRampExponent: 2.5,
      percentileBulkBridgeWeight: 0.35,
    })
    const values = stream(600)
    for (let i = 0; i < 400; i++) original.update(values[i]!, i)
    const state = original.getState()
    expect(state.config.percentileBulkGradeWeight).toBe(0.4)
    const restored = new RobustResidualDetector(base)
    restored.setState(state)
    expect(restored.getState().config.percentileBulkGradeWeight).toBe(0.4)
    expect(restored.getState().config.percentileBulkTailStart).toBe(0.8)
    expect(restored.getState().config.percentileBulkTailEnd).toBe(0.95)
    expect(restored.getState().config.percentileBulkFadeExponent).toBeCloseTo(0.3, 12)
    expect(restored.getState().config.percentileBulkRampWeight).toBe(0.9)
    expect(restored.getState().config.percentileBulkRampExponent).toBe(2.5)
    expect(restored.getState().config.percentileBulkBridgeWeight).toBe(0.35)
    for (let i = 400; i < values.length; i++) {
      const a = original.update(values[i]!, i)
      const b = restored.update(values[i]!, i)
      expect(b.score).toBe(a.score)
      expect(b.percentile).toBeCloseTo(a.percentile, 12)
    }
    const legacyState = JSON.parse(JSON.stringify(state)) as Record<string, never>
    delete legacyState.config.percentileBulkGradeWeight
    delete legacyState.config.percentileBulkTailStart
    delete legacyState.config.percentileBulkTailEnd
    delete legacyState.config.percentileBulkFadeExponent
    delete legacyState.config.percentileBulkRampWeight
    delete legacyState.config.percentileBulkRampExponent
    delete legacyState.config.percentileBulkBridgeWeight
    const legacy = new RobustResidualDetector(base)
    legacy.setState(legacyState as never)
    expect(legacy.getState().config.percentileBulkGradeWeight).toBe(0.96)
    expect(legacy.getState().config.percentileBulkTailStart).toBe(0.95)
    expect(legacy.getState().config.percentileBulkTailEnd).toBe(0.99915)
    expect(legacy.getState().config.percentileBulkFadeExponent).toBeCloseTo(0.055, 12)
    expect(legacy.getState().config.percentileBulkRampWeight).toBe(1)
    expect(legacy.getState().config.percentileBulkRampExponent).toBe(4)
    expect(legacy.getState().config.percentileBulkBridgeWeight).toBe(0.55)
  })

  it('handles a start of zero and an end of one at the exact boundaries', () => {
    const det = new RobustResidualDetector({
      ...base,
      percentileBulkGradeWeight: 0.75,
      percentileBulkTailStart: 0,
      percentileBulkTailEnd: 1,
      percentileBulkFadeExponent: 0.5,
    })
    for (const [index, value] of stream(600).entries()) {
      const out = det.update(value, index)
      expect(Number.isFinite(out.percentile)).toBe(true)
      expect(out.percentile).toBeGreaterThanOrEqual(0)
      expect(out.percentile).toBeLessThanOrEqual(1)
    }
  })
})

describe('RobustResidualDetector local-monotonicity magnitude gate of the reported percentile', () => {
  const base = {
    windowSize: 32,
    minHistory: 4,
    seasonalPeriod: 0,
    calibrationWindow: 512,
    percentileTailWeight: 0,
    percentileBulkGradeWeight: 0,
    percentileTailGateRanks: 51,
  }
  const gate = 1 - 51 / 512
  const values = (() => {
    let seed = 987654321
    return Array.from({ length: 360 }, (_, i) => {
      seed = (1664525 * seed + 1013904223) >>> 0
      return 10 + 0.01 * i + (seed / 4294967296) * 3
    })
  })()

  it('exposes defaults and validates the magnitude gate parameters', () => {
    const config = new RobustResidualDetector(base).getState().config
    expect(config.percentileMagnitudeBlockSize).toBe(128)
    expect(config.percentileMagnitudeMinBlocks).toBe(2)
    expect(config.percentileMagnitudeMinCorrelation).toBe(0.975)
    expect(config.percentileMagnitudeWeight).toBe(0.6)
    for (const blockSize of [8, 15, 16.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileMagnitudeBlockSize: blockSize })).toThrow(
        'robust.percentileMagnitudeBlockSize must be an integer >= 16',
      )
    }
    for (const minBlocks of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileMagnitudeMinBlocks: minBlocks })).toThrow(
        'robust.percentileMagnitudeMinBlocks must be an integer >= 1',
      )
    }
    for (const minCorrelation of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(
        () => new RobustResidualDetector({ percentileMagnitudeMinCorrelation: minCorrelation }),
      ).toThrow('robust.percentileMagnitudeMinCorrelation must be in [0, 1]')
    }
    for (const weight of [-0.01, 1.01, Number.NaN, Number.POSITIVE_INFINITY]) {
      expect(() => new RobustResidualDetector({ percentileMagnitudeWeight: weight })).toThrow(
        'robust.percentileMagnitudeWeight must be in [0, 1]',
      )
    }
  })

  it('opens the gate after the default two completed blocks', () => {
    const config = {
      ...base,
      percentileMagnitudeBlockSize: 16,
      percentileMagnitudeMinCorrelation: 0,
      percentileMagnitudeWeight: 1,
    }
    const greedy = new RobustResidualDetector({ ...config, percentileMagnitudeMinBlocks: 2 })
    const patient = new RobustResidualDetector({ ...config, percentileMagnitudeMinBlocks: 3 })
    const det = new RobustResidualDetector(config)
    let firstDifference = -1
    for (const [index, value] of values.entries()) {
      const out = det.update(value, index)
      expect(out.percentile).toBe(greedy.update(value, index).percentile)
      const later = patient.update(value, index).percentile
      if (index < 32) {
        expect(out.percentile).toBe(later)
      } else if (firstDifference < 0 && out.percentile !== later) {
        firstDifference = index
      }
    }
    expect(firstDifference).toBeGreaterThanOrEqual(32)
    expect(firstDifference).toBeLessThan(48)
  })

  it('opens the gate after the configured blocks and blends toward the gated grade', () => {
    const config = {
      ...base,
      percentileMagnitudeBlockSize: 16,
      percentileMagnitudeMinBlocks: 2,
      percentileMagnitudeMinCorrelation: 0,
      percentileMagnitudeWeight: 1,
    }
    const reference = new RobustResidualDetector({ ...config, percentileMagnitudeWeight: 0 })
    const gated = new RobustResidualDetector(config)
    const ceiling = gate * (1 - 1e-12)
    let sawBelow = false
    let sawAbove = false
    let sawChanged = false
    for (const [index, value] of values.entries()) {
      const ref = reference.update(value, index)
      const out = gated.update(value, index)
      expect(out.score).toBe(ref.score)
      expect(out.grade).toBe(ref.grade)
      if (index < 32) {
        expect(out.percentile).toBe(ref.percentile)
        continue
      }
      if (ref.percentile < gate) {
        const magnitude = Math.min(ref.grade * gate, ceiling)
        const expected = Math.min(ref.percentile + (magnitude - ref.percentile), ceiling)
        expect(out.percentile).toBeCloseTo(expected, 12)
        if (expected !== ref.percentile) sawChanged = true
        sawBelow = true
      } else {
        expect(out.percentile).toBe(ref.percentile)
        sawAbove = true
      }
    }
    expect(sawBelow).toBe(true)
    expect(sawAbove).toBe(true)
    expect(sawChanged).toBe(true)
  })

  it('applies a fractional magnitude weight only when the gate opens', () => {
    const config = {
      ...base,
      percentileMagnitudeBlockSize: 16,
      percentileMagnitudeMinBlocks: 1,
      percentileMagnitudeMinCorrelation: 0,
      percentileMagnitudeWeight: 0.6,
    }
    const reference = new RobustResidualDetector({ ...config, percentileMagnitudeWeight: 0 })
    const gated = new RobustResidualDetector(config)
    const ceiling = gate * (1 - 1e-12)
    let changed = 0
    for (const [index, value] of values.entries()) {
      const ref = reference.update(value, index)
      const out = gated.update(value, index)
      if (index < 16 || ref.percentile >= gate) {
        expect(out.percentile).toBe(ref.percentile)
      } else {
        const magnitude = Math.min(ref.grade * gate, ceiling)
        const expected = Math.min(ref.percentile + 0.6 * (magnitude - ref.percentile), ceiling)
        expect(out.percentile).toBeCloseTo(expected, 12)
        if (Math.abs(out.percentile - ref.percentile) > 1e-9) changed++
      }
    }
    expect(changed).toBeGreaterThan(0)
  })

  it('keeps the gate closed when the correlation never reaches the threshold', () => {
    const config = {
      ...base,
      percentileMagnitudeBlockSize: 16,
      percentileMagnitudeMinBlocks: 1,
      percentileMagnitudeMinCorrelation: 1,
      percentileMagnitudeWeight: 1,
    }
    const reference = new RobustResidualDetector({ ...config, percentileMagnitudeWeight: 0 })
    const gated = new RobustResidualDetector(config)
    for (const [index, value] of values.entries()) {
      const ref = reference.update(value, index)
      const out = gated.update(value, index)
      expect(out.percentile).toBe(ref.percentile)
    }
  })

  it('treats zero-variance blocks as uncorrelated and keeps outputs finite', () => {
    const config = {
      ...base,
      percentileMagnitudeBlockSize: 16,
      percentileMagnitudeMinBlocks: 1,
      percentileMagnitudeMinCorrelation: 0.5,
      percentileMagnitudeWeight: 1,
    }
    const reference = new RobustResidualDetector({ ...config, percentileMagnitudeWeight: 0 })
    const gated = new RobustResidualDetector(config)
    for (let i = 0; i < 120; i++) {
      const ref = reference.update(10, i)
      const out = gated.update(10, i)
      expect(Number.isFinite(out.percentile)).toBe(true)
      expect(out.percentile).toBe(ref.percentile)
    }
  })

  it('is disabled by a zero weight or a disabled tail gate and resets cleanly', () => {
    const config = {
      ...base,
      percentileMagnitudeBlockSize: 16,
      percentileMagnitudeMinBlocks: 1,
      percentileMagnitudeMinCorrelation: 0,
      percentileMagnitudeWeight: 1,
    }
    const zeroWeight = new RobustResidualDetector({ ...config, percentileMagnitudeWeight: 0 })
    const zeroGate = new RobustResidualDetector({ ...config, percentileTailGateRanks: 0 })
    for (const [index, value] of values.entries()) {
      expect(zeroGate.update(value, index).percentile).toBe(
        zeroWeight.update(value, index).percentile,
      )
    }
    const reset = new RobustResidualDetector(config)
    for (const [index, value] of values.slice(0, 100).entries()) reset.update(value, index)
    reset.reset()
    const fresh = new RobustResidualDetector(config)
    for (const [index, value] of values.slice(0, 100).entries()) {
      expect(reset.update(value, index).percentile).toBe(fresh.update(value, index).percentile)
    }
  })

  it('persists config and accumulators and restores legacy defaults', () => {
    const config = {
      ...base,
      percentileMagnitudeBlockSize: 16,
      percentileMagnitudeMinBlocks: 1,
      percentileMagnitudeMinCorrelation: 0,
      percentileMagnitudeWeight: 0.6,
    }
    const original = new RobustResidualDetector(config)
    for (let i = 0; i < 150; i++) original.update(values[i]!, i)
    const state = original.getState()
    expect(state.config.percentileMagnitudeBlockSize).toBe(16)
    expect(state.config.percentileMagnitudeMinBlocks).toBe(1)
    expect(state.config.percentileMagnitudeMinCorrelation).toBe(0)
    expect(state.config.percentileMagnitudeWeight).toBe(0.6)
    const restored = new RobustResidualDetector(base)
    restored.setState(state)
    expect(restored.getState().config.percentileMagnitudeWeight).toBe(0.6)
    expect(restored.getState().percentileMagnitudeBlockCount).toBe(state.percentileMagnitudeBlockCount)
    expect(restored.getState().percentileMagnitudeGateOpen).toBe(state.percentileMagnitudeGateOpen)
    for (let i = 150; i < values.length; i++) {
      const a = original.update(values[i]!, i)
      const b = restored.update(values[i]!, i)
      expect(b.score).toBe(a.score)
      expect(b.percentile).toBeCloseTo(a.percentile, 12)
    }
    const legacyState = JSON.parse(JSON.stringify(state)) as Record<string, never>
    delete legacyState.config.percentileMagnitudeBlockSize
    delete legacyState.config.percentileMagnitudeMinBlocks
    delete legacyState.config.percentileMagnitudeMinCorrelation
    delete legacyState.config.percentileMagnitudeWeight
    delete legacyState.percentileMagnitudeBlockCount
    delete legacyState.percentileMagnitudeSumScore
    delete legacyState.percentileMagnitudeSumScoreSq
    delete legacyState.percentileMagnitudeSumPercentile
    delete legacyState.percentileMagnitudeSumPercentileSq
    delete legacyState.percentileMagnitudeSumProduct
    delete legacyState.percentileMagnitudeCorrelationSum
    delete legacyState.percentileMagnitudeCorrelationBlocks
    delete legacyState.percentileMagnitudeGateOpen
    const legacy = new RobustResidualDetector(base)
    legacy.setState(legacyState as never)
    expect(legacy.getState().config.percentileMagnitudeBlockSize).toBe(128)
    expect(legacy.getState().config.percentileMagnitudeMinBlocks).toBe(2)
    expect(legacy.getState().config.percentileMagnitudeMinCorrelation).toBe(0.975)
    expect(legacy.getState().config.percentileMagnitudeWeight).toBe(0.6)
    expect(legacy.getState().percentileMagnitudeBlockCount).toBe(0)
    expect(legacy.getState().percentileMagnitudeGateOpen).toBe(false)
    const out = legacy.update(12, 999)
    expect(Number.isFinite(out.percentile)).toBe(true)
  })
})
