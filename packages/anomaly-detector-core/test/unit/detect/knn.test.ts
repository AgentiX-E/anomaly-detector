/**
 * Multi-scale causal subsequence kNN channel — config validation, causality,
 * gating view fusion, compact state persistence and legacy compatibility.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_KNN_CONFIG,
  MultiScaleKnnChannel,
  normalizeKnnConfig,
} from '../../../src/detect/knn.js'
import {
  DEFAULT_KNN_VIEW_CONFIG,
  RobustResidualDetector,
  normalizeKnnViewConfig,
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
  weights = BASE_WEIGHTS,
): number {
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
  view: { cap: number; windowMeanScale: number; subspaceScale: number },
  weights = BASE_WEIGHTS,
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

describe('normalizeKnnConfig', () => {
  it('returns defaults for empty, undefined and null input', () => {
    expect(normalizeKnnConfig()).toEqual(DEFAULT_KNN_CONFIG)
    expect(normalizeKnnConfig(null)).toEqual(DEFAULT_KNN_CONFIG)
    expect(normalizeKnnConfig({})).toEqual(DEFAULT_KNN_CONFIG)
    const copy = normalizeKnnConfig()
    expect(copy).not.toBe(DEFAULT_KNN_CONFIG)
    expect(copy.scales).not.toBe(DEFAULT_KNN_CONFIG.scales)
    expect(copy.scales[0]).not.toBe(DEFAULT_KNN_CONFIG.scales[0])
    expect(copy.distanceCap).toBe(2.2)
    expect(copy.scales).toHaveLength(5)
  })

  it('merges custom scales and distance cap', () => {
    const scales = [
      { windowLength: 8, stride: 2, librarySize: 4 },
      { windowLength: 16, stride: 4, librarySize: 3 },
    ]
    expect(normalizeKnnConfig({ scales })).toEqual({ scales, distanceCap: 2.2 })
    expect(normalizeKnnConfig({ scales, distanceCap: 3.5 })).toEqual({
      scales,
      distanceCap: 3.5,
    })
  })

  it('rejects malformed scales and caps', () => {
    expect(() => normalizeKnnConfig({ scales: [] })).toThrow(RangeError)
    expect(() => normalizeKnnConfig({ scales: 'bad' as never })).toThrow(RangeError)
    expect(() => normalizeKnnConfig({ scales: [null as never] })).toThrow(TypeError)
    expect(() => normalizeKnnConfig({ scales: ['x' as never] })).toThrow(TypeError)
    expect(() =>
      normalizeKnnConfig({ scales: [{ windowLength: 3, stride: 1, librarySize: 1 }] }),
    ).toThrow(RangeError)
    expect(() =>
      normalizeKnnConfig({ scales: [{ windowLength: 4.5, stride: 1, librarySize: 1 }] }),
    ).toThrow(RangeError)
    expect(() =>
      normalizeKnnConfig({ scales: [{ windowLength: 4, stride: 0, librarySize: 1 }] }),
    ).toThrow(RangeError)
    expect(() =>
      normalizeKnnConfig({ scales: [{ windowLength: 4, stride: 1.5, librarySize: 1 }] }),
    ).toThrow(RangeError)
    expect(() =>
      normalizeKnnConfig({ scales: [{ windowLength: 4, stride: 1, librarySize: 0 }] }),
    ).toThrow(RangeError)
    expect(() =>
      normalizeKnnConfig({ scales: [{ windowLength: 4, stride: 1, librarySize: 2.5 }] }),
    ).toThrow(RangeError)
    expect(() => normalizeKnnConfig({ distanceCap: 0 })).toThrow(RangeError)
    expect(() => normalizeKnnConfig({ distanceCap: -1 })).toThrow(RangeError)
    expect(() => normalizeKnnConfig({ distanceCap: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeKnnConfig({ distanceCap: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeKnnConfig({ distanceCap: '2' as never })).toThrow(RangeError)
  })
})

describe('normalizeKnnViewConfig', () => {
  it('returns defaults and merges partial overrides', () => {
    expect(normalizeKnnViewConfig()).toEqual({ scale: 0.82, margin: 0.52 })
    expect(normalizeKnnViewConfig(null)).toEqual(DEFAULT_KNN_VIEW_CONFIG)
    expect(normalizeKnnViewConfig({})).toEqual(DEFAULT_KNN_VIEW_CONFIG)
    expect(DEFAULT_KNN_VIEW_CONFIG).not.toBe(normalizeKnnViewConfig())
    expect(normalizeKnnViewConfig({ scale: 0 })).toEqual({ scale: 0, margin: 0.52 })
    expect(normalizeKnnViewConfig({ margin: 0 })).toEqual({ scale: 0.82, margin: 0 })
    expect(normalizeKnnViewConfig({ scale: 1.2, margin: 0.3 })).toEqual({ scale: 1.2, margin: 0.3 })
  })

  it('rejects invalid scale and margin', () => {
    expect(() => normalizeKnnViewConfig({ scale: -0.1 })).toThrow(RangeError)
    expect(() => normalizeKnnViewConfig({ scale: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeKnnViewConfig({ scale: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeKnnViewConfig({ scale: 'x' as never })).toThrow(RangeError)
    expect(() => normalizeKnnViewConfig({ margin: -1 })).toThrow(RangeError)
    expect(() => normalizeKnnViewConfig({ margin: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeKnnViewConfig({ margin: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeKnnViewConfig({ margin: 'x' as never })).toThrow(RangeError)
  })
})

describe('MultiScaleKnnChannel', () => {
  const small = {
    scales: [
      { windowLength: 8, stride: 2, librarySize: 4 },
      { windowLength: 4, stride: 1, librarySize: 3 },
    ],
    distanceCap: 2.2,
  }

  it('validates configuration and exposes a defensive copy', () => {
    expect(() => new MultiScaleKnnChannel({ scales: [] })).toThrow(RangeError)
    expect(() => new MultiScaleKnnChannel({ distanceCap: 0 })).toThrow(RangeError)
    const channel = new MultiScaleKnnChannel(small)
    const config = channel.getConfig()
    expect(config).toEqual(small)
    config.scales[0]!.windowLength = 99
    config.distanceCap = 1
    expect(channel.getConfig()).toEqual(small)
  })

  it('emits zero before a full window and ignores non-finite inputs', () => {
    const channel = new MultiScaleKnnChannel({
      scales: [{ windowLength: 4, stride: 2, librarySize: 2 }],
      distanceCap: 2.2,
    })
    for (let i = 0; i < 3; i++) expect(channel.update(i)).toBe(0)
    // First complete window has an empty library, so its distance is zero.
    expect(channel.update(3)).toBe(0)
    const before = channel.getState()
    expect(channel.update(Number.NaN)).toBe(0)
    expect(channel.update(Number.POSITIVE_INFINITY)).toBe(0)
    expect(channel.getState()).toEqual(before)
    // Non-finite updates after a positive signal preserve the previous value.
    for (let i = 0; i < 12; i++) channel.update(i % 2 === 0 ? 10 : -10)
    let positive = 0
    for (let i = 0; i < 4; i++) positive = channel.update(5)
    expect(positive).toBeGreaterThan(0)
    const held = channel.getState().distances[0]!
    expect(channel.update(Number.NaN)).toBe(positive)
    expect(channel.getState().distances[0]).toBe(held)
  })

  it('distinguishes repeated shapes from novel shapes and holds between strides', () => {
    const channel = new MultiScaleKnnChannel({
      scales: [{ windowLength: 8, stride: 1, librarySize: 16 }],
      distanceCap: 2.2,
    })
    let maxRamp = 0
    for (let i = 0; i < 40; i++) maxRamp = Math.max(maxRamp, channel.update(i))
    expect(maxRamp).toBeLessThan(1e-2)
    let maxNovel = 0
    for (let i = 0; i < 24; i++) {
      maxNovel = Math.max(maxNovel, channel.update(i % 2 === 0 ? 10 : -10))
    }
    expect(maxNovel).toBeGreaterThan(0.5)

    const strided = new MultiScaleKnnChannel({
      scales: [{ windowLength: 4, stride: 4, librarySize: 4 }],
      distanceCap: 2.2,
    })
    const values = [0, 1, 2, 3, 4, 5, 6, 7, 0, 50, 0, 50, 51, 52, 53, 54]
    const scores = values.map((value) => strided.update(value))
    expect(scores[3]).toBe(0)
    expect(scores[4]).toBe(scores[3])
    expect(scores[6]).toBe(scores[3])
    expect(scores[7]).toBeCloseTo(0, 3)
    expect(scores[11]).toBeGreaterThan(scores[7]!)
    expect(scores[12]).toBe(scores[11])
  })

  it('handles constant windows without NaN and caps the aggregate signal', () => {
    const constant = new MultiScaleKnnChannel({
      scales: [{ windowLength: 4, stride: 1, librarySize: 2 }],
      distanceCap: 2.2,
    })
    for (let i = 0; i < 30; i++) expect(constant.update(5)).toBe(0)

    const capped = new MultiScaleKnnChannel({
      scales: [{ windowLength: 4, stride: 1, librarySize: 2 }],
      distanceCap: 0.25,
    })
    let max = 0
    for (let i = 0; i < 40; i++) max = Math.max(max, capped.update(i % 2 === 0 ? 10 : -10))
    expect(max).toBeLessThanOrEqual(0.25)
    expect(max).toBeCloseTo(0.25, 12)
  })

  it('recycles library slots and updates multi-scale distances', () => {
    const channel = new MultiScaleKnnChannel(small)
    let sawPositive = false
    for (let i = 0; i < 80; i++) {
      const signal = channel.update(i % 9 < 4 ? Math.sin(i) : i / 3)
      expect(Number.isFinite(signal)).toBe(true)
      if (signal > 0) sawPositive = true
    }
    expect(sawPositive).toBe(true)
    expect(channel.getState().distances).toHaveLength(2)
  })

  it('resets all buffers and reproduces a fresh channel', () => {
    const config = {
      scales: [{ windowLength: 4, stride: 1, librarySize: 2 }],
      distanceCap: 2.2,
    }
    const channel = new MultiScaleKnnChannel(config)
    const fresh = new MultiScaleKnnChannel(config)
    for (let i = 0; i < 20; i++) channel.update(i % 3 === 0 ? 20 : i)
    channel.reset()
    expect(channel.getState()).toEqual({
      config,
      count: 0,
      tail: [],
      distances: [0],
    })
    for (let i = 0; i < 20; i++) {
      const value = Math.sin(i / 2) + (i % 5 === 0 ? 7 : 0)
      expect(channel.update(value)).toBeCloseTo(fresh.update(value), 12)
    }
  })

  it('persists a compact raw tail and reproduces future outputs exactly', () => {
    const config = {
      scales: [{ windowLength: 8, stride: 2, librarySize: 4 }],
      distanceCap: 2.2,
    }
    // Capacity = (4 - 1) * 2 + 8 + 2 = 16 raw samples.
    const a = new MultiScaleKnnChannel(config)
    for (let i = 0; i < 9; i++) a.update(Math.sin(i / 3) * 5 + i)
    const partial = a.getState()
    expect(partial.tail.length).toBe(9)
    const partialRestored = new MultiScaleKnnChannel(config)
    partialRestored.setState(partial)
    expect(partialRestored.getState()).toEqual(partial)

    for (let i = 9; i < 60; i++) a.update(Math.sin(i / 3) * 5 + i)
    const state = a.getState()
    expect(state.count).toBe(60)
    expect(state.tail.length).toBe(16)
    expect(state.distances).toHaveLength(1)
    expect(JSON.stringify(state).length).toBeLessThan(2000)

    const b = new MultiScaleKnnChannel(config)
    b.setState(state)
    expect(b.getState()).toEqual(state)
    for (let i = 60; i < 120; i++) {
      const value = Math.sin(i / 3) * 5 + (i % 11 === 0 ? 20 : i)
      expect(b.update(value)).toBeCloseTo(a.update(value), 12)
    }

    // A state whose tail covers several windows rebuilds its ring correctly.
    const rebuilt = new MultiScaleKnnChannel(config)
    rebuilt.setState({
      config,
      count: 24,
      tail: Array.from({ length: 16 }, (_, i) => i),
      distances: [0.5],
    })
    const expected = new MultiScaleKnnChannel(config)
    for (let i = 0; i < 24; i++) expected.update(i - 8)
    expect(rebuilt.getState().count).toBe(24)
    expect(rebuilt.getState().distances).toEqual([0.5])
    for (let i = 24; i < 40; i++) {
      expect(rebuilt.update(i)).toBeGreaterThanOrEqual(0)
    }
  })

  it('tolerates missing and malformed state snapshots', () => {
    const config = {
      scales: [{ windowLength: 8, stride: 2, librarySize: 4 }],
      distanceCap: 2.2,
    }
    const channel = new MultiScaleKnnChannel(config)
    for (let i = 0; i < 15; i++) channel.update(i)
    channel.setState(undefined)
    expect(channel.getState().count).toBe(0)
    channel.setState(null)
    expect(channel.getState().count).toBe(0)

    channel.setState({ config: { scales: [] } as never } as never)
    expect(channel.getConfig()).toEqual(config)
    expect(channel.getState().count).toBe(0)

    // A snapshot without an embedded config keeps the channel's current config.
    const kept = new MultiScaleKnnChannel(config)
    kept.setState({ count: 4, tail: [0, 1, 2, 3], distances: [0.5] } as never)
    expect(kept.getConfig()).toEqual(config)
    expect(kept.getState().count).toBe(4)
    expect(Number.isFinite(kept.update(9))).toBe(true)

    // Invalid count, tail and distance entries are sanitised.
    channel.setState({
      config,
      count: -3,
      tail: [1, Number.NaN, 2],
      distances: [Number.NaN],
    } as never)
    expect(channel.getState().count).toBe(0)
    expect(channel.getState().tail).toEqual([])
    expect(channel.getState().distances).toEqual([0])
    expect(Number.isFinite(channel.update(1))).toBe(true)

    channel.setState({ config, count: 'x' as never, tail: 'bad' as never, distances: 'bad' as never })
    expect(channel.getState().count).toBe(0)

    // Tail longer than capacity is truncated and count is raised to match tail.
    channel.setState({
      config,
      count: 2,
      tail: Array.from({ length: 30 }, (_, i) => i),
      distances: [-1, 3],
    })
    const trimmed = channel.getState()
    expect(trimmed.count).toBe(16)
    expect(trimmed.tail.length).toBe(16)
    expect(trimmed.distances).toEqual([0])
    expect(Number.isFinite(channel.update(5))).toBe(true)

    // Valid count, invalid distance values fall back to zero one by one.
    channel.setState({
      config,
      count: 20,
      tail: Array.from({ length: 16 }, (_, i) => i),
      distances: [Number.POSITIVE_INFINITY],
    })
    expect(channel.getState().distances).toEqual([0])
  })
})

describe('kNN view fusion in RobustResidualDetector', () => {
  const knn = {
    scales: [
      { windowLength: 8, stride: 2, librarySize: 4 },
      { windowLength: 4, stride: 1, librarySize: 3 },
    ],
    distanceCap: 2.2,
  }

  it('validates kNN and kNN-view configuration in the constructor', () => {
    expect(() => new RobustResidualDetector({ knn: { scales: [] } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ knn: { distanceCap: 0 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ knnView: { scale: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ knnView: { margin: -1 } })).toThrow(RangeError)
    const det = new RobustResidualDetector({ knn, knnView: { scale: 0.5, margin: 0.2 } })
    expect(det.getState().config.knn).toEqual(knn)
    expect(det.getState().config.knnView).toEqual({ scale: 0.5, margin: 0.2 })
  })

  it('applies the gated formula and promotes only when evidence dominates', () => {
    const config = {
      windowSize: 48,
      minHistory: 1,
      seasonalPeriod: 0,
      knn,
      knnView: { scale: 1.5, margin: 0.25 },
      cappedView: { cap: 1, margin: 0.25, windowMeanScale: 40, subspaceScale: 20 },
      polyView: { scale: 0 },
      arView: { scale: 0 },
      sustainView: { window: 1 },
    }
    const det = new RobustResidualDetector(config)
    let active = 0
    let inactive = 0
    for (let i = 0; i < 300; i++) {
      const value = i < 150 ? Math.sin(i / 4) : i % 7 === 0 ? 25 : Math.cos(i / 2) * 2
      const sig = det.update(value, 0)
      expect(sig.knnScore).toBeGreaterThanOrEqual(0)
      expect(sig.knnScore).toBeLessThanOrEqual(2.2)
      const linear = linearFromSignal(sig)
      const capped = cappedFromSignal(sig, config.cappedView)
      const base = Math.max(linear, capped - config.cappedView.margin * linear)
      const expected = Math.max(
        base,
        (1 - config.knnView.margin) * base + config.knnView.scale * sig.knnScore,
      )
      expect(sig.score).toBeCloseTo(expected, 9)
      if ((1 - config.knnView.margin) * base + config.knnView.scale * sig.knnScore > base + 1e-9) {
        active += 1
      } else {
        inactive += 1
      }
    }
    expect(active).toBeGreaterThan(0)
    expect(inactive).toBeGreaterThan(0)
  })

  it('leaves the score unchanged when the kNN view scale is zero', () => {
    const base = {
      windowSize: 40,
      minHistory: 1,
      seasonalPeriod: 0,
      knn,
      cappedView: { cap: 4, margin: 0.3, windowMeanScale: 5, subspaceScale: 20 },
      sustainView: { window: 1 },
    }
    const disabled = new RobustResidualDetector({
      ...base,
      knnView: { scale: 0, margin: 0.5 },
      polyView: { scale: 0 },
      arView: { scale: 0 },
    })
    for (let i = 0; i < 120; i++) {
      const value = i % 9 === 0 ? 15 : Math.sin(i / 3)
      const sig = disabled.update(value, 0)
      const linear = linearFromSignal(sig)
      const capped = cappedFromSignal(sig, base.cappedView)
      const expected = Math.max(linear, capped - base.cappedView.margin * linear)
      expect(sig.score).toBeCloseTo(expected, 10)
    }
  })

  it('round-trips state and tolerates legacy snapshots without kNN state', () => {
    const config = {
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      knn,
    }
    const det = new RobustResidualDetector(config)
    for (let i = 0; i < 70; i++) det.update(Math.sin(i / 2) * 4 + (i % 8 === 0 ? 12 : 0), 0)
    const state = det.getState()
    expect(state.knn).toBeDefined()
    expect(state.knn!.tail.length).toBeGreaterThan(0)

    const restored = new RobustResidualDetector(config)
    restored.setState(state)
    expect(restored.getState().knn).toEqual(state.knn)
    for (let i = 70; i < 110; i++) {
      const value = Math.sin(i / 2) * 4 + (i % 8 === 0 ? 12 : 0)
      const expected = det.update(value, 0)
      const actual = restored.update(value, 0)
      expect(actual.score).toBeCloseTo(expected.score, 12)
      expect(actual.knnScore).toBeCloseTo(expected.knnScore, 12)
    }

    const legacyState = { ...state }
    delete legacyState.knn
    const legacy = new RobustResidualDetector(config)
    legacy.setState(legacyState)
    expect(legacy.getState().knn!.count).toBe(0)
    expect(Number.isFinite(legacy.update(1, 0).score)).toBe(true)

    const badState = {
      ...state,
      config: { ...state.config, knn: { scales: [], distanceCap: 2.2 } },
    }
    expect(() => restored.setState(badState)).toThrow(RangeError)

    det.reset()
    expect(det.getState().knn!.count).toBe(0)
  })
})
