/**
 * Causal local polynomial residual channel — configuration validation,
 * endpoint residual behaviour, state persistence and gated view fusion.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_POLY_CONFIG,
  PolynomialResidualChannel,
  normalizePolyConfig,
} from '../../../src/detect/poly.js'
import {
  DEFAULT_POLY_VIEW_CONFIG,
  RobustResidualDetector,
  normalizePolyViewConfig,
  saturateZ,
} from '../../../src/detect/robust.js'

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

function linearFromSignal(
  sig: ReturnType<RobustResidualDetector['update']>,
): number {
  return (
    BASE_WEIGHTS.point * saturateZ(sig.pointZ) +
    BASE_WEIGHTS.seasonal * saturateZ(sig.seasonalZ) +
    BASE_WEIGHTS.diff * saturateZ(sig.diffZ) +
    BASE_WEIGHTS.seasonalDiff * saturateZ(sig.seasonalDiffZ) +
    BASE_WEIGHTS.windowMean * saturateZ(sig.windowMeanZ) +
    BASE_WEIGHTS.shape * saturateZ(sig.shapeZ) +
    BASE_WEIGHTS.novelty * sig.novelty +
    BASE_WEIGHTS.neighbor * saturateZ(sig.neighborDistance) +
    BASE_WEIGHTS.trend * saturateZ(sig.trendZ) +
    BASE_WEIGHTS.subspace * Math.log1p(Math.max(0, sig.subspaceZ - 1))
  )
}

function cappedFromSignal(
  sig: ReturnType<RobustResidualDetector['update']>,
  view: { cap: number; windowMeanScale: number; subspaceScale: number },
): number {
  const cap = (z: number): number => Math.min(saturateZ(z), view.cap)
  return (
    BASE_WEIGHTS.point * cap(sig.pointZ) +
    BASE_WEIGHTS.seasonal * cap(sig.seasonalZ) +
    BASE_WEIGHTS.diff * cap(sig.diffZ) +
    BASE_WEIGHTS.seasonalDiff * cap(sig.seasonalDiffZ) +
    BASE_WEIGHTS.windowMean * view.windowMeanScale * cap(sig.windowMeanZ) +
    BASE_WEIGHTS.shape * cap(sig.shapeZ) +
    BASE_WEIGHTS.novelty * sig.novelty +
    BASE_WEIGHTS.neighbor * cap(sig.neighborDistance) +
    BASE_WEIGHTS.trend * cap(sig.trendZ) +
    BASE_WEIGHTS.subspace * view.subspaceScale * Math.log1p(Math.max(0, sig.subspaceZ - 1))
  )
}

describe('normalizePolyConfig', () => {
  it('returns defaults for empty, undefined and null input', () => {
    expect(normalizePolyConfig()).toEqual(DEFAULT_POLY_CONFIG)
    expect(normalizePolyConfig(null)).toEqual(DEFAULT_POLY_CONFIG)
    expect(normalizePolyConfig({})).toEqual(DEFAULT_POLY_CONFIG)
    const copy = normalizePolyConfig()
    expect(copy).not.toBe(DEFAULT_POLY_CONFIG)
    expect(copy).toEqual({
      windowLength: 64,
      degree: 2,
      scaleWindow: 512,
      minHistory: 32,
    })
  })

  it('merges partial overrides', () => {
    expect(normalizePolyConfig({ windowLength: 16 })).toEqual({
      ...DEFAULT_POLY_CONFIG,
      windowLength: 16,
    })
    expect(normalizePolyConfig({ degree: 1 })).toEqual({
      ...DEFAULT_POLY_CONFIG,
      degree: 1,
    })
    expect(normalizePolyConfig({ scaleWindow: 128 })).toEqual({
      ...DEFAULT_POLY_CONFIG,
      scaleWindow: 128,
    })
    expect(normalizePolyConfig({ minHistory: 4 })).toEqual({
      ...DEFAULT_POLY_CONFIG,
      minHistory: 4,
    })
    expect(
      normalizePolyConfig({ windowLength: 12, degree: 3, scaleWindow: 32, minHistory: 2 }),
    ).toEqual({ windowLength: 12, degree: 3, scaleWindow: 32, minHistory: 2 })
  })

  it('rejects malformed configuration fields', () => {
    expect(() => normalizePolyConfig({ windowLength: 3 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ windowLength: 8.5 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ windowLength: 0 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ degree: 0 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ degree: -1 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ degree: 8, windowLength: 8 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ degree: 2.5 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ scaleWindow: 3 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ scaleWindow: 4.2 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ minHistory: 0 })).toThrow(RangeError)
    expect(() => normalizePolyConfig({ minHistory: 1.5 })).toThrow(RangeError)
  })
})

describe('normalizePolyViewConfig', () => {
  it('returns defaults and merges overrides', () => {
    expect(normalizePolyViewConfig()).toEqual({ scale: 0.5, margin: 0.5, clip: 4 })
    expect(normalizePolyViewConfig(null)).toEqual(DEFAULT_POLY_VIEW_CONFIG)
    expect(normalizePolyViewConfig({})).toEqual(DEFAULT_POLY_VIEW_CONFIG)
    expect(normalizePolyViewConfig({ scale: 0 })).toEqual({
      scale: 0,
      margin: 0.5,
      clip: 4,
    })
    expect(normalizePolyViewConfig({ margin: 0 })).toEqual({
      scale: 0.5,
      margin: 0,
      clip: 4,
    })
    expect(normalizePolyViewConfig({ clip: 2.5 })).toEqual({
      scale: 0.5,
      margin: 0.5,
      clip: 2.5,
    })
    expect(normalizePolyViewConfig({ scale: 1.2, margin: 0.3, clip: 3 })).toEqual({
      scale: 1.2,
      margin: 0.3,
      clip: 3,
    })
    expect(DEFAULT_POLY_VIEW_CONFIG).not.toBe(normalizePolyViewConfig())
  })

  it('rejects invalid scale, margin and clip', () => {
    expect(() => normalizePolyViewConfig({ scale: -0.1 })).toThrow(RangeError)
    expect(() => normalizePolyViewConfig({ scale: Number.NaN })).toThrow(RangeError)
    expect(() => normalizePolyViewConfig({ scale: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizePolyViewConfig({ margin: -1 })).toThrow(RangeError)
    expect(() => normalizePolyViewConfig({ margin: Number.NaN })).toThrow(RangeError)
    expect(() => normalizePolyViewConfig({ margin: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizePolyViewConfig({ clip: 0 })).toThrow(RangeError)
    expect(() => normalizePolyViewConfig({ clip: -2 })).toThrow(RangeError)
    expect(() => normalizePolyViewConfig({ clip: Number.NaN })).toThrow(RangeError)
    expect(() => normalizePolyViewConfig({ clip: Number.POSITIVE_INFINITY })).toThrow(RangeError)
  })
})

describe('PolynomialResidualChannel', () => {
  const config = { windowLength: 8, degree: 2, scaleWindow: 32, minHistory: 3 }

  it('defensively copies config and validates constructor input', () => {
    const channel = new PolynomialResidualChannel(config)
    expect(channel.getConfig()).toEqual(config)
    const copy = channel.getConfig()
    copy.degree = 1
    expect(channel.getConfig().degree).toBe(2)
    expect(() => new PolynomialResidualChannel({ windowLength: 3 })).toThrow(RangeError)
  })

  it('supports higher-degree fits that require a pivot swap', () => {
    const cubic = new PolynomialResidualChannel({
      windowLength: 4,
      degree: 3,
      scaleWindow: 8,
      minHistory: 1,
    })
    const seq = [1, 4, 9, 16, 25, 36, 49, 64, 81]
    for (const value of seq) {
      const z = cubic.update(value, 0)
      expect(Number.isFinite(z)).toBe(true)
      expect(z).toBeGreaterThanOrEqual(0)
    }
  })

  it('emits zero during window and residual warmup then responds to departures', () => {
    const channel = new PolynomialResidualChannel(config)
    for (let i = 0; i < 7; i++) {
      expect(channel.update(Math.sin(i / 2), 0)).toBe(0)
    }
    // Window fills on the 8th sample; residuals reach minHistory on the 11th.
    expect(channel.update(Math.sin(7 / 2), 0)).toBe(0)
    expect(channel.update(Math.sin(8 / 2), 0)).toBe(0)
    expect(channel.update(Math.sin(9 / 2), 0)).toBe(0)
    let sawPositive = false
    for (let i = 10; i < 60; i++) {
      const value = i % 11 === 0 ? 20 : Math.sin(i / 2)
      const z = channel.update(value, 0)
      expect(Number.isFinite(z)).toBe(true)
      expect(z).toBeGreaterThanOrEqual(0)
      expect(z).toBeLessThanOrEqual(1e6)
      if (z > 1) sawPositive = true
    }
    expect(sawPositive).toBe(true)
  })

  it('fits linear and quadratic sequences with near-zero residuals', () => {
    const linear = new PolynomialResidualChannel({
      windowLength: 16,
      degree: 1,
      scaleWindow: 64,
      minHistory: 4,
    })
    let lastLinear = 0
    for (let i = 0; i < 120; i++) lastLinear = linear.update(3 + 2 * i, 0)
    expect(lastLinear).toBeLessThan(1e-3)

    const quadratic = new PolynomialResidualChannel({
      windowLength: 16,
      degree: 2,
      scaleWindow: 64,
      minHistory: 4,
    })
    let lastQuadratic = 0
    for (let i = 0; i < 120; i++) {
      lastQuadratic = quadratic.update(1 - 0.5 * i + 0.25 * i * i, 0)
    }
    expect(lastQuadratic).toBeLessThan(1e-3)
  })

  it('clamps degenerate constant-history departures at 1e6', () => {
    const channel = new PolynomialResidualChannel({
      windowLength: 8,
      degree: 2,
      scaleWindow: 16,
      minHistory: 3,
    })
    for (let i = 0; i < 30; i++) expect(channel.update(5, 0)).toBe(0)
    // Constant history at 5 has robust floor 5e-3; a 10005 departure
    // yields a 2e6 z-score that clamps at the 1e6 channel cap.
    expect(channel.update(10005, 0)).toBe(1e6)
    expect(channel.update(5, 0)).toBeGreaterThanOrEqual(0)
  })

  it('holds the last output for non-finite input without mutating state', () => {
    const channel = new PolynomialResidualChannel(config)
    let last = 0
    for (let i = 0; i < 30; i++) {
      last = channel.update(i % 7 === 0 ? 9 : Math.sin(i / 2), 0)
    }
    const before = channel.getState()
    expect(last).toBeGreaterThan(0)
    expect(channel.update(Number.NaN, 0)).toBe(last)
    expect(channel.update(Number.POSITIVE_INFINITY, 0)).toBe(last)
    expect(channel.update(Number.NEGATIVE_INFINITY, 0)).toBe(last)
    expect(channel.getState()).toEqual(before)
  })

  it('resets to a fresh channel state', () => {
    const channel = new PolynomialResidualChannel(config)
    for (let i = 0; i < 40; i++) channel.update(Math.sin(i / 2) + (i === 35 ? 9 : 0), 0)
    channel.reset()
    const fresh = new PolynomialResidualChannel(config)
    expect(channel.getState()).toEqual(fresh.getState())
    const seq = [0.2, 0.4, -0.1, 0.7, 0.3, -0.2, 0.9, 0.1, 0.5, -0.4, 0.8, 0.2, 0.6, 0.3]
    for (const value of seq) {
      expect(channel.update(value, 0)).toBe(fresh.update(value, 0))
    }
  })

  it('round-trips full and partial state exactly', () => {
    const channel = new PolynomialResidualChannel(config)
    for (let i = 0; i < 40; i++) {
      channel.update(Math.sin(i / 2) * 3 + (i % 9 === 0 ? 8 : 0), 0)
    }
    const state = channel.getState()
    expect(state.values).toHaveLength(8)
    const restored = new PolynomialResidualChannel({ windowLength: 16, degree: 1 })
    restored.setState(state)
    expect(restored.getConfig()).toEqual(config)
    expect(restored.getState()).toEqual(state)
    for (let i = 40; i < 70; i++) {
      const value = Math.cos(i / 3) * 2 + (i % 7 === 0 ? 12 : 0)
      const expected = channel.update(value, 0)
      const actual = restored.update(value, 0)
      expect(actual).toBeCloseTo(expected, 12)
    }

    const partialChannel = new PolynomialResidualChannel(config)
    for (let i = 0; i < 5; i++) partialChannel.update(i + 1, 0)
    const partial = partialChannel.getState()
    expect(partial.values).toHaveLength(5)
    const partialRestored = new PolynomialResidualChannel(config)
    partialRestored.setState(partial)
    expect(partialRestored.getState()).toEqual(partial)
    expect(Number.isFinite(partialRestored.update(6, 0))).toBe(true)
  })

  it('sanitises malformed, oversized and malformed-config snapshots', () => {
    const channel = new PolynomialResidualChannel(config)
    channel.setState(undefined as never)
    expect(channel.getState().count).toBe(0)
    channel.setState(null as never)
    expect(channel.getState().count).toBe(0)

    channel.setState({ config: { windowLength: 1 } as never } as never)
    expect(channel.getConfig()).toEqual(config)
    expect(channel.getState().count).toBe(0)

    // A snapshot without config keeps the channel's current config.
    const kept = new PolynomialResidualChannel(config)
    kept.setState({
      count: 20,
      values: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      residuals: [0.1, Number.NaN, 0.2, Number.POSITIVE_INFINITY],
      lastZ: 7,
    } as never)
    expect(kept.getConfig()).toEqual(config)
    const keptState = kept.getState()
    expect(keptState.count).toBe(20)
    expect(keptState.values).toEqual([2, 3, 4, 5, 6, 7, 8, 9])
    expect(keptState.residuals).toEqual([0.1, 0.2])
    expect(keptState.lastZ).toBe(7)
    expect(Number.isFinite(kept.update(3, 0))).toBe(true)

    // Count is corrected when smaller than the stored tail.
    const counted = new PolynomialResidualChannel(config)
    counted.setState({
      count: -3,
      values: [1, 2, 3, 4],
      residuals: [],
      lastZ: Number.NaN,
    } as never)
    expect(counted.getState().count).toBe(4)
    expect(counted.getState().lastZ).toBe(0)

    // Missing values array leaves the raw tail empty.
    const noValues = new PolynomialResidualChannel(config)
    noValues.setState({ count: 6, residuals: [0.1] } as never)
    expect(noValues.getState().values).toEqual([])
    expect(noValues.getState().count).toBe(6)

    // Oversized residual history is trimmed to scaleWindow.
    const residuals = Array.from({ length: 40 }, (_, i) => i * 0.01)
    const trimmed = new PolynomialResidualChannel(config)
    trimmed.setState({
      count: 50,
      values: Array.from({ length: 12 }, (_, i) => i),
      residuals,
      lastZ: 1e9,
    } as never)
    const trimmedState = trimmed.getState()
    expect(trimmedState.residuals).toHaveLength(32)
    expect(trimmedState.residuals[0]).toBeCloseTo(0.08, 10)
    expect(trimmedState.values).toHaveLength(8)
    expect(trimmedState.values).toEqual([4, 5, 6, 7, 8, 9, 10, 11])
    expect(trimmedState.lastZ).toBe(1e6)
    expect(Number.isFinite(trimmed.update(12, 0))).toBe(true)

    // Any non-finite stored observation drops the raw tail entirely.
    const dropped = new PolynomialResidualChannel(config)
    dropped.setState({
      count: 4,
      values: [1, Number.NaN, 3],
      residuals: [0.5],
      lastZ: 0,
    } as never)
    expect(dropped.getState().values).toEqual([])
    expect(dropped.getState().residuals).toEqual([0.5])

    // legacy state without a poly object is tolerated by the detector.
    const detector = new RobustResidualDetector({ windowSize: 32, minHistory: 1, seasonalPeriod: 0 })
    for (let i = 0; i < 50; i++) detector.update(Math.sin(i / 2), 0)
    const state = detector.getState()
    expect(state.poly).toBeDefined()
    expect(state.poly!.config).toEqual(DEFAULT_POLY_CONFIG)
  })
})

describe('polynomial residual view in RobustResidualDetector', () => {
  const poly = { windowLength: 8, degree: 2, scaleWindow: 32, minHistory: 4 }
  const knn = { scales: [{ windowLength: 8, stride: 2, librarySize: 4 }], distanceCap: 2.2 }

  it('validates polynomial channel and view configuration in the constructor', () => {
    expect(() => new RobustResidualDetector({ poly: { windowLength: 2 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ poly: { degree: 0 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ polyView: { scale: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ polyView: { margin: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ polyView: { clip: 0 } })).toThrow(RangeError)
    const det = new RobustResidualDetector({
      poly,
      polyView: { scale: 0.7, margin: 0.3, clip: 3 },
    })
    expect(det.getState().config.poly).toEqual(poly)
    expect(det.getState().config.polyView).toEqual({ scale: 0.7, margin: 0.3, clip: 3 })
  })

  it('applies the gated formula on top of capped and kNN views', () => {
    const config = {
      windowSize: 48,
      minHistory: 1,
      seasonalPeriod: 0,
      poly,
      knn,
      cappedView: { cap: 1, margin: 0.25, windowMeanScale: 40, subspaceScale: 20 },
      knnView: { scale: 1.5, margin: 0.25 },
      polyView: { scale: 1.2, margin: 0.25, clip: 4 },
      sustainView: { window: 1 },
    }
    const det = new RobustResidualDetector(config)
    let active = 0
    let inactive = 0
    for (let i = 0; i < 360; i++) {
      const value = i < 180 ? Math.sin(i / 4) : i % 7 === 0 ? 25 : Math.cos(i / 2) * 2
      const sig = det.update(value, 0)
      expect(sig.polyZ).toBeGreaterThanOrEqual(0)
      expect(sig.polyZ).toBeLessThanOrEqual(1e6)
      const linear = linearFromSignal(sig)
      const capped = cappedFromSignal(sig, config.cappedView)
      const base = Math.max(linear, capped - config.cappedView.margin * linear)
      const knnTotal = Math.max(
        base,
        (1 - config.knnView.margin) * base + config.knnView.scale * sig.knnScore,
      )
      const expected = Math.max(
        knnTotal,
        (1 - config.polyView.margin) * knnTotal +
          config.polyView.scale * Math.min(Math.log1p(sig.polyZ), config.polyView.clip),
      )
      expect(sig.score).toBeCloseTo(expected, 9)
      if (
        (1 - config.polyView.margin) * knnTotal +
          config.polyView.scale * Math.min(Math.log1p(sig.polyZ), config.polyView.clip) >
        knnTotal + 1e-9
      ) {
        active += 1
      } else {
        inactive += 1
      }
    }
    expect(active).toBeGreaterThan(0)
    expect(inactive).toBeGreaterThan(0)
  })

  it('leaves the score unchanged when the polynomial view scale is zero', () => {
    const base = {
      windowSize: 40,
      minHistory: 1,
      seasonalPeriod: 0,
      poly,
      knn,
      cappedView: { cap: 4, margin: 0.3, windowMeanScale: 5, subspaceScale: 20 },
      sustainView: { window: 1 },
    }
    const reference = new RobustResidualDetector({
      ...base,
      knnView: { scale: 1.5, margin: 0.25 },
      polyView: { scale: 0 },
    })
    for (let i = 0; i < 120; i++) {
      const value = i % 9 === 0 ? 15 : Math.sin(i / 3)
      const sig = reference.update(value, 0)
      const linear = linearFromSignal(sig)
      const capped = cappedFromSignal(sig, base.cappedView)
      const baseTotal = Math.max(linear, capped - base.cappedView.margin * linear)
      const knnTotal = Math.max(
        baseTotal,
        (1 - 0.25) * baseTotal + 1.5 * sig.knnScore,
      )
      expect(sig.score).toBeCloseTo(knnTotal, 9)
    }
  })

  it('round-trips state and tolerates legacy snapshots without polynomial state', () => {
    const config = {
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      poly,
      knn,
    }
    const det = new RobustResidualDetector(config)
    for (let i = 0; i < 70; i++) det.update(Math.sin(i / 2) * 4 + (i % 8 === 0 ? 12 : 0), 0)
    const state = det.getState()
    expect(state.poly).toBeDefined()
    expect(state.poly!.values.length).toBeGreaterThan(0)

    const restored = new RobustResidualDetector(config)
    restored.setState(state)
    expect(restored.getState().poly).toEqual(state.poly)
    for (let i = 70; i < 110; i++) {
      const value = Math.sin(i / 2) * 4 + (i % 8 === 0 ? 12 : 0)
      const expected = det.update(value, 0)
      const actual = restored.update(value, 0)
      expect(actual.score).toBeCloseTo(expected.score, 12)
      expect(actual.polyZ).toBeCloseTo(expected.polyZ, 12)
    }

    const legacyState = { ...state }
    delete legacyState.poly
    const legacy = new RobustResidualDetector(config)
    legacy.setState(legacyState)
    expect(legacy.getState().poly!.count).toBe(0)
    expect(Number.isFinite(legacy.update(1, 0).score)).toBe(true)

    const malformedState = { ...state, poly: { values: [Number.NaN] } as never }
    const malformed = new RobustResidualDetector(config)
    malformed.setState(malformedState)
    expect(malformed.getState().poly!.values).toEqual([])
    expect(Number.isFinite(malformed.update(2, 0).score)).toBe(true)

    const badState = {
      ...state,
      config: { ...state.config, poly: { windowLength: 1, degree: 2, scaleWindow: 32, minHistory: 4 } },
    }
    expect(() => restored.setState(badState)).toThrow(RangeError)

    det.reset()
    expect(det.getState().poly!.count).toBe(0)
  })
})
