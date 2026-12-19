/**
 * Capped collective view — config validation, gated score fusion, and state
 * round-trip compatibility.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_CAPPED_VIEW_CONFIG,
  RobustResidualDetector,
  normalizeCappedViewConfig,
  saturateZ,
} from '../../../src/detect/robust.js'

function linearFromSignal(sig: ReturnType<RobustResidualDetector['update']>, weights: {
  point: number; seasonal: number; diff: number; seasonalDiff: number; windowMean: number
  shape: number; novelty: number; neighbor: number; trend: number; subspace: number
}): number {
  return (
    weights.point * saturateZ(sig.pointZ) +
    weights.seasonal * saturateZ(sig.seasonalZ) +
    weights.diff * saturateZ(sig.diffZ) +
    weights.seasonalDiff * saturateZ(sig.seasonalDiffZ) +
    weights.windowMean * saturateZ(sig.windowMeanZ) +
    weights.shape * saturateZ(sig.shapeZ) +
    weights.novelty * sig.novelty +
    weights.neighbor * saturateZ(sig.neighborDistance) +
    weights.trend * saturateZ(sig.trendZ) +
    weights.subspace * Math.log1p(Math.max(0, sig.subspaceZ - 1))
  )
}

function cappedFromSignal(
  sig: ReturnType<RobustResidualDetector['update']>,
  weights: {
    point: number; seasonal: number; diff: number; seasonalDiff: number; shape: number
    novelty: number; neighbor: number; trend: number
  },
  view: { cap: number; windowMeanScale: number; subspaceScale: number },
): number {
  const cap = (z: number): number => Math.min(saturateZ(z), view.cap)
  return (
    weights.point * cap(sig.pointZ) +
    weights.seasonal * cap(sig.seasonalZ) +
    weights.diff * cap(sig.diffZ) +
    weights.seasonalDiff * cap(sig.seasonalDiffZ) +
    weights.windowMean * view.windowMeanScale * cap(sig.windowMeanZ) +
    weights.shape * cap(sig.shapeZ) +
    weights.novelty * sig.novelty +
    weights.neighbor * cap(sig.neighborDistance) +
    weights.trend * cap(sig.trendZ) +
    weights.subspace * view.subspaceScale * Math.log1p(Math.max(0, sig.subspaceZ - 1))
  )
}

const BASE_WEIGHTS = {
  point: 0.2,
  seasonal: 1,
  diff: 0.1,
  seasonalDiff: 0,
  windowMean: 0.1,
  shape: 0.16,
  novelty: 5,
  neighbor: 0.4,
  trend: 0.05,
  subspace: 0.011,
}

describe('normalizeCappedViewConfig', () => {
  it('returns defaults for empty, undefined and null input', () => {
    expect(normalizeCappedViewConfig()).toEqual({
      cap: 8,
      margin: 0.3,
      windowMeanScale: 5,
      subspaceScale: 20,
    })
    expect(normalizeCappedViewConfig(null)).toEqual(DEFAULT_CAPPED_VIEW_CONFIG)
    expect(normalizeCappedViewConfig({})).toEqual(DEFAULT_CAPPED_VIEW_CONFIG)
    expect(DEFAULT_CAPPED_VIEW_CONFIG).not.toBe(normalizeCappedViewConfig())
  })

  it('merges partial overrides', () => {
    expect(normalizeCappedViewConfig({ cap: 2 })).toEqual({ ...DEFAULT_CAPPED_VIEW_CONFIG, cap: 2 })
    expect(normalizeCappedViewConfig({ margin: 0 })).toEqual({ ...DEFAULT_CAPPED_VIEW_CONFIG, margin: 0 })
    expect(normalizeCappedViewConfig({ windowMeanScale: 7 })).toEqual({
      ...DEFAULT_CAPPED_VIEW_CONFIG,
      windowMeanScale: 7,
    })
    expect(normalizeCappedViewConfig({ subspaceScale: 10 })).toEqual({
      ...DEFAULT_CAPPED_VIEW_CONFIG,
      subspaceScale: 10,
    })
    expect(
      normalizeCappedViewConfig({ cap: 3, margin: 0.1, windowMeanScale: 4, subspaceScale: 10 }),
    ).toEqual({ cap: 3, margin: 0.1, windowMeanScale: 4, subspaceScale: 10 })
  })

  it('rejects invalid cap, margin and weights', () => {
    expect(() => normalizeCappedViewConfig({ cap: 0 })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ cap: -1 })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ cap: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ cap: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ cap: '4' as unknown as number })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ margin: -0.01 })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ margin: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ margin: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ windowMeanScale: -1 })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ windowMeanScale: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ windowMeanScale: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ subspaceScale: -0.1 })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ subspaceScale: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeCappedViewConfig({ subspaceScale: Number.POSITIVE_INFINITY })).toThrow(RangeError)
  })

  it('is validated by the detector constructor', () => {
    expect(() => new RobustResidualDetector({ cappedView: { cap: 0 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ cappedView: { margin: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ cappedView: { windowMeanScale: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ cappedView: { subspaceScale: -1 } })).toThrow(RangeError)
    const det = new RobustResidualDetector({ cappedView: { cap: 2, margin: 0.1 } })
    expect(det.getState().config.cappedView).toEqual({
      cap: 2,
      margin: 0.1,
      windowMeanScale: 5,
      subspaceScale: 20,
    })
  })
})

describe('capped collective view fusion', () => {
  it('equals the linear score when the capped view is below the gate', () => {
    const det = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      cappedView: { margin: 10 },
      knnView: { scale: 0 },
      polyView: { scale: 0 },
      arView: { scale: 0 },
      sustainView: { window: 1 },
    })
    let sawSignal = false
    for (let i = 0; i < 80; i++) {
      const sig = det.update(Math.sin(i / 3) * 5 + (i % 7 === 0 ? 30 : 0), 0)
      const linear = linearFromSignal(sig, BASE_WEIGHTS)
      expect(sig.score).toBeCloseTo(linear, 10)
      if (sig.score > 0) sawSignal = true
    }
    expect(sawSignal).toBe(true)
  })

  it('matches the max of linear and gated capped views across regimes', () => {
    const config = {
      windowSize: 48,
      minHistory: 1,
      seasonalPeriod: 0,
      cappedView: { cap: 1, margin: 0.25, windowMeanScale: 80, subspaceScale: 50 },
      knnView: { scale: 0 },
      polyView: { scale: 0 },
      arView: { scale: 0 },
      sustainView: { window: 1 },
    }
    const det = new RobustResidualDetector(config)
    const view = normalizeCappedViewConfig(config.cappedView)
    let active = 0
    let inactive = 0
    for (let i = 0; i < 400; i++) {
      const value = i < 200 ? Math.sin(i / 4) : (i % 3 === 0 ? 20 : 1) + Math.cos(i / 2) * 2
      const sig = det.update(value, 0)
      const linear = linearFromSignal(sig, BASE_WEIGHTS)
      const capped = cappedFromSignal(sig, BASE_WEIGHTS, view)
      const expected = Math.max(linear, capped - view.margin * linear)
      expect(sig.score).toBeCloseTo(expected, 9)
      if (capped - view.margin * linear > linear + 1e-9) active += 1
      else inactive += 1
    }
    expect(active).toBeGreaterThan(0)
    expect(inactive).toBeGreaterThan(0)
  })

  it('applies the cap to standard channels and uses capped-view collective weights', () => {
    // Constant then large sustained shift produces large window-mean evidence.
    const defaults = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
    })
    const cappedLow = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      cappedView: { cap: 0.5, margin: 0.3, windowMeanScale: 120, subspaceScale: 50 },
    })
    const boosted = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      cappedView: { cap: 4, margin: 0.3, windowMeanScale: 120, subspaceScale: 50 },
    })
    let defaultScore = 0
    let lowScore = 0
    let highScore = 0
    for (let i = 0; i < 120; i++) {
      const value = i < 60 ? 0 : 10 + (i % 5) * 0.5
      defaultScore = defaults.update(value, 0).score
      lowScore = cappedLow.update(value, 0).score
      highScore = boosted.update(value, 0).score
    }
    expect(defaultScore).toBeGreaterThan(0)
    expect(highScore).not.toBeCloseTo(lowScore, 2)
    expect(highScore).toBeGreaterThanOrEqual(defaultScore)
  })

  it('round-trips capped-view configuration and tolerates legacy state', () => {
    const det = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      cappedView: { cap: 2.5, margin: 0.4, windowMeanScale: 7, subspaceScale: 30 },
    })
    for (let i = 0; i < 60; i++) det.update(Math.sin(i / 2), 0)
    const state = det.getState()
    expect(state.config.cappedView).toEqual({ cap: 2.5, margin: 0.4, windowMeanScale: 7, subspaceScale: 30 })

    const restored = new RobustResidualDetector({ windowSize: 32, minHistory: 1, seasonalPeriod: 0 })
    restored.setState(state)
    expect(restored.getState().config.cappedView).toEqual(state.config.cappedView)
    const next = det.update(5, 0)
    const restoredNext = restored.update(5, 0)
    expect(restoredNext.score).toBeCloseTo(next.score, 12)
    expect(restoredNext.percentile).toBeCloseTo(next.percentile, 12)

    // Legacy state without cappedView falls back to defaults.
    const legacyState = {
      ...state,
      config: { ...state.config, cappedView: undefined },
    }
    const legacy = new RobustResidualDetector({ windowSize: 32, minHistory: 1, seasonalPeriod: 0 })
    legacy.setState(legacyState)
    expect(legacy.getState().config.cappedView).toEqual(DEFAULT_CAPPED_VIEW_CONFIG)

    // Invalid persisted capped-view config is rejected by setState.
    const badState = {
      ...state,
      config: { ...state.config, cappedView: { ...state.config.cappedView, cap: -2 } },
    }
    expect(() => legacy.setState(badState)).toThrow(RangeError)
  })
})
