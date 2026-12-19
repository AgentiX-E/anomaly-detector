/**
 * Causal anchored regime-shift channel — configuration validation, frozen
 * warmup anchor behaviour, state persistence and gated view fusion.
 */
import { describe, expect, it } from 'vitest'
import {
  AnchoredRegimeChannel,
  DEFAULT_REGIME_CONFIG,
  normalizeRegimeConfig,
} from '../../../src/detect/regime.js'
import {
  DEFAULT_REGIME_VIEW_CONFIG,
  RobustResidualDetector,
  normalizeRegimeViewConfig,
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

describe('normalizeRegimeConfig', () => {
  it('returns defaults for empty, undefined and null input', () => {
    expect(normalizeRegimeConfig()).toEqual(DEFAULT_REGIME_CONFIG)
    expect(normalizeRegimeConfig(null)).toEqual(DEFAULT_REGIME_CONFIG)
    expect(normalizeRegimeConfig({})).toEqual(DEFAULT_REGIME_CONFIG)
    const copy = normalizeRegimeConfig()
    expect(copy).not.toBe(DEFAULT_REGIME_CONFIG)
    expect(copy).toEqual({ warmupSize: 1024, windowLength: 64 })
  })

  it('merges partial overrides', () => {
    expect(normalizeRegimeConfig({ warmupSize: 128 })).toEqual({
      ...DEFAULT_REGIME_CONFIG,
      warmupSize: 128,
    })
    expect(normalizeRegimeConfig({ windowLength: 16 })).toEqual({
      ...DEFAULT_REGIME_CONFIG,
      windowLength: 16,
    })
    expect(normalizeRegimeConfig({ warmupSize: 32, windowLength: 8 })).toEqual({
      warmupSize: 32,
      windowLength: 8,
    })
  })

  it('rejects malformed configuration fields', () => {
    expect(() => normalizeRegimeConfig({ warmupSize: 7 })).toThrow(RangeError)
    expect(() => normalizeRegimeConfig({ warmupSize: 0 })).toThrow(RangeError)
    expect(() => normalizeRegimeConfig({ warmupSize: 16.5 })).toThrow(RangeError)
    expect(() => normalizeRegimeConfig({ warmupSize: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeRegimeConfig({ windowLength: 3 })).toThrow(RangeError)
    expect(() => normalizeRegimeConfig({ windowLength: 0 })).toThrow(RangeError)
    expect(() => normalizeRegimeConfig({ windowLength: 8.5 })).toThrow(RangeError)
    expect(() => normalizeRegimeConfig({ warmupSize: 16, windowLength: 17 })).toThrow(RangeError)
    expect(() => normalizeRegimeConfig({ warmupSize: 8, windowLength: 8 })).not.toThrow()
  })
})

describe('normalizeRegimeViewConfig', () => {
  it('returns defaults and merges overrides', () => {
    expect(normalizeRegimeViewConfig()).toEqual({ scale: 0.6, margin: 0.35, clip: 5 })
    expect(normalizeRegimeViewConfig(null)).toEqual(DEFAULT_REGIME_VIEW_CONFIG)
    expect(normalizeRegimeViewConfig({})).toEqual(DEFAULT_REGIME_VIEW_CONFIG)
    expect(normalizeRegimeViewConfig({ scale: 0 })).toEqual({
      scale: 0,
      margin: 0.35,
      clip: 5,
    })
    expect(normalizeRegimeViewConfig({ margin: 0 })).toEqual({
      scale: 0.6,
      margin: 0,
      clip: 5,
    })
    expect(normalizeRegimeViewConfig({ clip: 2.5 })).toEqual({
      scale: 0.6,
      margin: 0.35,
      clip: 2.5,
    })
    expect(normalizeRegimeViewConfig({ scale: 1.2, margin: 0.3, clip: 3 })).toEqual({
      scale: 1.2,
      margin: 0.3,
      clip: 3,
    })
    expect(DEFAULT_REGIME_VIEW_CONFIG).not.toBe(normalizeRegimeViewConfig())
  })

  it('rejects invalid scale, margin and clip', () => {
    expect(() => normalizeRegimeViewConfig({ scale: -0.1 })).toThrow(RangeError)
    expect(() => normalizeRegimeViewConfig({ scale: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeRegimeViewConfig({ scale: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeRegimeViewConfig({ margin: -1 })).toThrow(RangeError)
    expect(() => normalizeRegimeViewConfig({ margin: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeRegimeViewConfig({ margin: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeRegimeViewConfig({ clip: 0 })).toThrow(RangeError)
    expect(() => normalizeRegimeViewConfig({ clip: -2 })).toThrow(RangeError)
    expect(() => normalizeRegimeViewConfig({ clip: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeRegimeViewConfig({ clip: Number.POSITIVE_INFINITY })).toThrow(RangeError)
  })
})

describe('AnchoredRegimeChannel', () => {
  const config = { warmupSize: 32, windowLength: 8 }

  it('defensively copies config and validates constructor input', () => {
    const channel = new AnchoredRegimeChannel(config)
    expect(channel.getConfig()).toEqual(config)
    const copy = channel.getConfig()
    copy.warmupSize = 64
    expect(channel.getConfig().warmupSize).toBe(32)
    expect(() => new AnchoredRegimeChannel({ warmupSize: 4 })).toThrow(RangeError)
    expect(() => new AnchoredRegimeChannel({ windowLength: 2 })).toThrow(RangeError)
  })

  it('matches the numerical reference on a warmup-plus-shift fixture', () => {
    const channel = new AnchoredRegimeChannel(config)
    const x: number[] = []
    for (let i = 0; i < 32; i++) {
      x.push(Number((2 + 0.5 * Math.sin(i / 3.0) + 0.02 * i).toFixed(6)))
    }
    for (let i = 32; i < 70; i++) {
      x.push(Number((8 + 0.5 * Math.sin(i / 3.0) + 0.02 * i).toFixed(6)))
    }
    const out = x.map((value) => channel.update(value))
    // Samples before the provisional half-warmup anchor stay strictly zero.
    for (let i = 0; i < 16; i++) expect(out[i]).toBe(0)
    const expected: Record<number, number> = {
      16: 2.340783,
      17: 2.475974,
      18: 2.397717,
      19: 2.102697,
      20: 1.611468,
      21: 0.966181,
      22: 0.225946,
      23: 0.539675,
      24: 1.258323,
      25: 1.862811,
      26: 2.298522,
      27: 2.529413,
      28: 2.541996,
      29: 2.346811,
      30: 1.977272,
      31: 1.485985,
      32: 1.95023,
      33: 3.385795,
      34: 4.856618,
      35: 6.387408,
      36: 7.996268,
      37: 9.692712,
      38: 11.476608,
      39: 13.338199,
      40: 13.607948,
      41: 13.912232,
      42: 14.222402,
      43: 14.50916,
      44: 14.745785,
      45: 14.911076,
      69: 15.325313,
    }
    for (const [index, value] of Object.entries(expected)) {
      expect(out[Number(index)]!).toBeCloseTo(value, 5)
    }
  })

  it('falls back to IQR scaling when the MAD is degenerate', () => {
    const channel = new AnchoredRegimeChannel({ warmupSize: 12, windowLength: 4 })
    const values = [0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 1, 1, 1, 1]
    const out = values.map((value) => channel.update(value))
    for (let i = 0; i < 12; i++) expect(out[i]).toBe(0)
    expect(channel.getState().anchorScale).toBeCloseTo(0.5 / 1.349, 12)
    expect(out[12]).toBeCloseTo(2.698, 3)
    expect(out[15]).toBeCloseTo(2.698, 3)
  })

  it('falls back to a unit scale for degenerate constant warmup means', () => {
    const channel = new AnchoredRegimeChannel({ warmupSize: 12, windowLength: 4 })
    const values = [...Array(12).fill(3), ...Array(8).fill(5)]
    const out = values.map((value) => channel.update(value))
    expect(channel.getState().anchorScale).toBe(1)
    expect(out[12]).toBeCloseTo(0.5, 12)
    expect(out[13]).toBeCloseTo(1.0, 12)
    expect(out[14]).toBeCloseTo(1.5, 12)
    expect(out[15]).toBeCloseTo(2.0, 12)
    expect(out[19]).toBeCloseTo(2.0, 12)
  })

  it('uses the standard-deviation fallback when MAD and IQR vanish', () => {
    const channel = new AnchoredRegimeChannel({ warmupSize: 12, windowLength: 4 })
    channel.setState({
      count: 11,
      window: [5, 5, 5, 5],
      warmupMeans: [0, 5, 5, 5, 5, 5, 5, 5, 5],
      anchorReady: false,
    })
    // Freezing sample returns zero and anchors on [0, 5, ..., 5] (ten means).
    expect(channel.update(5)).toBe(0)
    const state = channel.getState()
    expect(state.anchorCenter).toBe(5)
    expect(state.anchorScale).toBeCloseTo(1.5, 12)
    // Next window mean is (5 + 5 + 5 + 8) / 4 = 5.75.
    expect(channel.update(8)).toBeCloseTo(0.75 / 1.5, 12)
    expect(state.anchorReady).toBe(true)
  })

  it('leaves the channel silent when fewer than eight warmup means exist', () => {
    const channel = new AnchoredRegimeChannel({ warmupSize: 10, windowLength: 4 })
    for (let i = 0; i < 30; i++) {
      const z = channel.update(i < 10 ? 1 : 20)
      expect(z).toBe(0)
    }
    const state = channel.getState()
    expect(state.anchorReady).toBe(true)
    expect(state.anchorScale).toBe(0)
  })

  it('freezes a deferred anchor when restoring an anchored-window snapshot', () => {
    const channel = new AnchoredRegimeChannel({ warmupSize: 12, windowLength: 4 })
    channel.setState({
      count: 13,
      window: [0, 0, 0, 0],
      warmupMeans: [5, 5, 5, 5, 5, 5, 5, 5, 5],
      anchorReady: false,
    })
    const z = channel.update(5)
    expect(channel.getState().anchorReady).toBe(true)
    expect(channel.getState().anchorCenter).toBe(5)
    expect(channel.getState().anchorScale).toBe(1)
    expect(z).toBeCloseTo(3.75, 12)

    const unusable = new AnchoredRegimeChannel({ warmupSize: 12, windowLength: 4 })
    unusable.setState({
      count: 13,
      window: [0, 0, 0, 0],
      warmupMeans: [5, 5],
      anchorReady: false,
    })
    expect(unusable.update(5)).toBe(0)
    expect(unusable.getState().anchorScale).toBe(0)
  })

  it('switches from the provisional half-warmup anchor to the full anchor', () => {
    const channel = new AnchoredRegimeChannel(config)
    const out: number[] = []
    for (let i = 0; i < 70; i++) {
      out.push(channel.update(i < 32 ? 2 + 0.5 * Math.sin(i / 3) + 0.02 * i : 8 + 0.02 * i))
    }
    // The provisional anchor freezes at half warmup and is silent on that sample.
    expect(out[15]).toBe(0)
    expect(out[16]).toBeGreaterThan(0)
    // The full warmup sample still uses the provisional anchor.
    const fullAnchor = new AnchoredRegimeChannel(config)
    for (let i = 0; i < 31; i++) {
      fullAnchor.update(i < 32 ? 2 + 0.5 * Math.sin(i / 3) + 0.02 * i : 8 + 0.02 * i)
    }
    const frozen = fullAnchor.update(2 + 0.5 * Math.sin(31 / 3) + 0.02 * 31)
    expect(frozen).toBe(out[31])
    expect(fullAnchor.getState().anchorReady).toBe(true)
    expect(fullAnchor.getState().anchorScale).toBeGreaterThan(0)
    // The next sample switches to the full warmup anchor.
    const next = fullAnchor.update(8 + 0.02 * 32)
    expect(next).toBeCloseTo(out[32], 12)
  })

  it('disables the provisional anchor when fewer than eight early means exist', () => {
    const narrowWindow = new AnchoredRegimeChannel({ warmupSize: 16, windowLength: 8 })
    const narrowOut: number[] = []
    for (let i = 0; i < 24; i++) narrowOut.push(narrowWindow.update(i < 16 ? i : 100))
    for (let i = 0; i < 16; i++) expect(narrowOut[i]).toBe(0)
    expect(narrowOut[16]).toBeGreaterThan(0)

    const shortWarmup = new AnchoredRegimeChannel({ warmupSize: 12, windowLength: 8 })
    for (let i = 0; i < 30; i++) expect(shortWarmup.update(i)).toBe(0)
  })

  it('skips the provisional anchor when early warmup means are missing', () => {
    const channel = new AnchoredRegimeChannel(config)
    channel.setState({
      count: 15,
      window: [1, 2, 3, 4, 5, 6, 7, 8],
      warmupMeans: [],
      anchorReady: false,
    })
    // Freezing sample for the provisional anchor has too few means: stay silent.
    expect(channel.update(9)).toBe(0)
    expect(channel.getState().warmupMeans).toHaveLength(1)
    for (let i = 0; i < 16; i++) channel.update(10 + i)
    expect(channel.getState().anchorReady).toBe(true)
    expect(channel.getState().anchorScale).toBeGreaterThan(0)
    expect(Number.isFinite(channel.update(30))).toBe(true)
  })

  it('rebuilds the provisional anchor deterministically from a restored snapshot', () => {
    const channel = new AnchoredRegimeChannel(config)
    for (let i = 0; i < 21; i++) channel.update(Math.sin(i / 2) * 3 + (i > 16 ? 4 : 0))
    const snapshot = channel.getState()
    expect(snapshot.anchorReady).toBe(false)
    expect(snapshot.warmupMeans.length).toBeGreaterThan(0)
    const restored = new AnchoredRegimeChannel(config)
    restored.setState(snapshot)
    expect(restored.getState()).toEqual(snapshot)
    for (let i = 21; i < 36; i++) {
      const value = Math.cos(i / 3) * 2 + (i > 27 ? 6 : 0)
      expect(restored.update(value)).toBeCloseTo(channel.update(value), 12)
    }
    expect(restored.getState().anchorReady).toBe(true)
    for (let i = 36; i < 42; i++) {
      const value = 6 + Math.sin(i)
      expect(restored.update(value)).toBeCloseTo(channel.update(value), 12)
    }
  })

  it('emits zero for constant readings after the anchor freezes', () => {
    const channel = new AnchoredRegimeChannel(config)
    for (let i = 0; i < 40; i++) expect(channel.update(7)).toBe(0)
  })

  it('clamps extreme deviations and ignores non-finite deviations', () => {
    const channel = new AnchoredRegimeChannel({ warmupSize: 12, windowLength: 4 })
    for (let i = 0; i < 12; i++) channel.update(0)
    expect(channel.update(1e9)).toBe(1e6)

    const overflow = new AnchoredRegimeChannel({ warmupSize: 12, windowLength: 4 })
    overflow.setState({
      count: 13,
      window: [0, 0, 0, 0],
      anchorReady: true,
      anchorCenter: -1e308,
      anchorScale: 1e-300,
    })
    const z = overflow.update(1e308)
    expect(z).toBeGreaterThanOrEqual(0)
    expect(z).toBeLessThanOrEqual(1e6)
  })

  it('holds the last output for non-finite input without mutating state', () => {
    const channel = new AnchoredRegimeChannel(config)
    let last = 0
    for (let i = 0; i < 45; i++) {
      last = channel.update(i < 32 ? Math.sin(i / 2) : 3 + Math.sin(i / 2))
    }
    expect(last).toBeGreaterThan(0)
    const before = channel.getState()
    expect(channel.update(Number.NaN)).toBe(last)
    expect(channel.update(Number.POSITIVE_INFINITY)).toBe(last)
    expect(channel.update(Number.NEGATIVE_INFINITY)).toBe(last)
    expect(channel.getState()).toEqual(before)
  })

  it('resets to a fresh channel state', () => {
    const channel = new AnchoredRegimeChannel(config)
    for (let i = 0; i < 45; i++) channel.update(i < 32 ? 1 : 5)
    channel.reset()
    const fresh = new AnchoredRegimeChannel(config)
    expect(channel.getState()).toEqual(fresh.getState())
    const seq = [0.2, 0.4, -0.1, 0.7, 0.3, -0.2, 0.9, 0.1, 0.5, -0.4, 0.8, 0.2, 0.6, 0.3]
    for (const value of seq) {
      expect(channel.update(value)).toBe(fresh.update(value))
    }
  })

  it('round-trips full, warmup and partial states exactly', () => {
    const channel = new AnchoredRegimeChannel(config)
    for (let i = 0; i < 45; i++) channel.update(i < 32 ? Math.sin(i / 2) * 2 : 8 + Math.cos(i / 3))
    const state = channel.getState()
    expect(state.window).toHaveLength(8)
    expect(state.warmupMeans).toEqual([])
    const restored = new AnchoredRegimeChannel({ warmupSize: 16, windowLength: 4 })
    restored.setState(state)
    expect(restored.getConfig()).toEqual(config)
    expect(restored.getState()).toEqual(state)
    for (let i = 45; i < 70; i++) {
      const value = 8 + Math.cos(i / 3) + (i % 7 === 0 ? 3 : 0)
      expect(restored.update(value)).toBeCloseTo(channel.update(value), 12)
    }

    const mid = new AnchoredRegimeChannel(config)
    for (let i = 0; i < 20; i++) mid.update(i + 1)
    const midState = mid.getState()
    expect(midState.anchorReady).toBe(false)
    expect(midState.warmupMeans.length).toBeGreaterThan(0)
    const midRestored = new AnchoredRegimeChannel(config)
    midRestored.setState(midState)
    expect(midRestored.getState()).toEqual(midState)
    for (let i = 20; i < 45; i++) {
      const value = i + 1
      expect(midRestored.update(value)).toBeCloseTo(mid.update(value), 12)
    }

    const partial = new AnchoredRegimeChannel(config)
    for (let i = 0; i < 5; i++) partial.update(i + 1)
    const partialState = partial.getState()
    expect(partialState.window).toHaveLength(5)
    const partialRestored = new AnchoredRegimeChannel(config)
    partialRestored.setState(partialState)
    expect(partialRestored.getState()).toEqual(partialState)
    expect(Number.isFinite(partialRestored.update(6))).toBe(true)
  })

  it('sanitises malformed, oversized and malformed-config snapshots', () => {
    const channel = new AnchoredRegimeChannel(config)
    channel.setState(undefined as never)
    expect(channel.getState().count).toBe(0)
    channel.setState(null as never)
    expect(channel.getState().count).toBe(0)
    channel.setState({ config: { warmupSize: 2 } as never } as never)
    expect(channel.getConfig()).toEqual(config)
    expect(channel.getState().count).toBe(0)

    const kept = new AnchoredRegimeChannel(config)
    kept.setState({
      count: 20,
      window: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      warmupMeans: [1, Number.NaN, 2, Number.POSITIVE_INFINITY, 3],
      anchorReady: false,
      anchorCenter: 99,
      anchorScale: 7,
      lastZ: 4,
    } as never)
    expect(kept.getConfig()).toEqual(config)
    const keptState = kept.getState()
    expect(keptState.count).toBe(20)
    expect(keptState.window).toEqual([2, 3, 4, 5, 6, 7, 8, 9])
    expect(keptState.warmupMeans).toEqual([1, 2, 3])
    expect(keptState.anchorReady).toBe(false)
    expect(keptState.anchorCenter).toBe(0)
    expect(keptState.anchorScale).toBe(0)
    expect(keptState.lastZ).toBe(4)
    expect(Number.isFinite(kept.update(3))).toBe(true)

    const counted = new AnchoredRegimeChannel(config)
    counted.setState({
      count: -3,
      window: [1, 2, 3, 4],
      warmupMeans: [],
      lastZ: Number.NaN,
    } as never)
    expect(counted.getState().count).toBe(4)
    expect(counted.getState().lastZ).toBe(0)

    const noWindow = new AnchoredRegimeChannel(config)
    noWindow.setState({ count: 6 } as never)
    expect(noWindow.getState().window).toEqual([])
    expect(noWindow.getState().count).toBe(6)

    const trimmed = new AnchoredRegimeChannel({ warmupSize: 12, windowLength: 4 })
    trimmed.setState({
      count: 50,
      window: Array.from({ length: 12 }, (_, i) => i),
      warmupMeans: Array.from({ length: 40 }, (_, i) => i * 0.01),
      anchorReady: false,
      lastZ: 1e9,
    } as never)
    const trimmedState = trimmed.getState()
    expect(trimmedState.window).toEqual([8, 9, 10, 11])
    expect(trimmedState.warmupMeans).toHaveLength(9)
    expect(trimmedState.warmupMeans[0]).toBeCloseTo(0.31, 10)
    expect(trimmedState.lastZ).toBe(1e6)
    expect(Number.isFinite(trimmed.update(12))).toBe(true)

    const dropped = new AnchoredRegimeChannel(config)
    dropped.setState({
      count: 4,
      window: [1, Number.NaN, 3],
      warmupMeans: 'bad' as never,
      lastZ: -5,
    } as never)
    expect(dropped.getState().window).toEqual([])
    expect(dropped.getState().warmupMeans).toEqual([])
    expect(dropped.getState().lastZ).toBe(0)

    const anchored = new AnchoredRegimeChannel(config)
    anchored.setState({
      count: 40,
      window: [1, 2],
      warmupMeans: [9],
      anchorReady: true,
      anchorCenter: Number.NaN,
      anchorScale: 1e15,
      lastZ: 0,
    } as never)
    const anchoredState = anchored.getState()
    expect(anchoredState.warmupMeans).toEqual([])
    expect(anchoredState.anchorReady).toBe(true)
    expect(anchoredState.anchorCenter).toBe(0)
    expect(anchoredState.anchorScale).toBe(1e12)

    const negativeScale = new AnchoredRegimeChannel(config)
    negativeScale.setState({
      count: 40,
      window: [1, 2],
      anchorReady: true,
      anchorCenter: 3,
      anchorScale: -1,
    } as never)
    expect(negativeScale.getState().anchorCenter).toBe(3)
    expect(negativeScale.getState().anchorScale).toBe(0)
  })
})

describe('anchored regime-shift view in RobustResidualDetector', () => {
  const regime = { warmupSize: 32, windowLength: 8 }
  const knn = { scales: [{ windowLength: 8, stride: 2, librarySize: 4 }], distanceCap: 2.2 }
  const poly = { windowLength: 8, degree: 2, scaleWindow: 32, minHistory: 4 }

  it('validates regime and regimeView configuration in the constructor', () => {
    expect(() => new RobustResidualDetector({ regime: { warmupSize: 4 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ regime: { windowLength: 2 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ regimeView: { scale: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ regimeView: { margin: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ regimeView: { clip: 0 } })).toThrow(RangeError)
    const det = new RobustResidualDetector({
      regime,
      regimeView: { scale: 0.7, margin: 0.3, clip: 3 },
    })
    expect(det.getState().config.regime).toEqual(regime)
    expect(det.getState().config.regimeView).toEqual({ scale: 0.7, margin: 0.3, clip: 3 })
  })

  it('applies the gated formula on top of the polynomial view', () => {
    const config = {
      windowSize: 48,
      minHistory: 1,
      seasonalPeriod: 0,
      poly,
      knn,
      regime,
      cappedView: { cap: 1, margin: 0.25, windowMeanScale: 40, subspaceScale: 20 },
      knnView: { scale: 1.5, margin: 0.25 },
      polyView: { scale: 1.2, margin: 0.25, clip: 4 },
      regimeView: { scale: 1.2, margin: 0.25, clip: 4 },
      sustainView: { window: 1 },
    }
    const det = new RobustResidualDetector(config)
    let active = 0
    let inactive = 0
    for (let i = 0; i < 220; i++) {
      const value = i < 70 ? Math.sin(i / 4) : i % 7 === 0 ? 25 : Math.cos(i / 2) * 2
      const sig = det.update(value, 0)
      expect(sig.regimeZ).toBeGreaterThanOrEqual(0)
      expect(sig.regimeZ).toBeLessThanOrEqual(1e6)
      const linear = linearFromSignal(sig)
      const capped = cappedFromSignal(sig, config.cappedView)
      const base = Math.max(linear, capped - config.cappedView.margin * linear)
      const knnTotal = Math.max(
        base,
        (1 - config.knnView.margin) * base + config.knnView.scale * sig.knnScore,
      )
      const polyTotal = Math.max(
        knnTotal,
        (1 - config.polyView.margin) * knnTotal +
          config.polyView.scale * Math.min(Math.log1p(sig.polyZ), config.polyView.clip),
      )
      const expected = Math.max(
        polyTotal,
        (1 - config.regimeView.margin) * polyTotal +
          config.regimeView.scale * Math.min(Math.log1p(sig.regimeZ), config.regimeView.clip),
      )
      expect(sig.score).toBeCloseTo(expected, 9)
      if (
        (1 - config.regimeView.margin) * polyTotal +
          config.regimeView.scale * Math.min(Math.log1p(sig.regimeZ), config.regimeView.clip) >
        polyTotal + 1e-9
      ) {
        active += 1
      } else {
        inactive += 1
      }
    }
    expect(active).toBeGreaterThan(0)
    expect(inactive).toBeGreaterThan(0)
  })

  it('leaves the score unchanged when the regime view scale is zero', () => {
    const base = {
      windowSize: 40,
      minHistory: 1,
      seasonalPeriod: 0,
      poly,
      knn,
      regime,
      cappedView: { cap: 4, margin: 0.3, windowMeanScale: 5, subspaceScale: 20 },
      sustainView: { window: 1 },
    }
    const reference = new RobustResidualDetector({
      ...base,
      knnView: { scale: 1.5, margin: 0.25 },
      polyView: { scale: 0 },
      regimeView: { scale: 0 },
      arView: { scale: 0 },
    })
    let observed = 0
    for (let i = 0; i < 180; i++) {
      const value = i < 60 ? Math.sin(i / 3) : i % 9 === 0 ? 15 : Math.cos(i / 3)
      const sig = reference.update(value, 0)
      if (sig.regimeZ > 0) observed += 1
      const linear = linearFromSignal(sig)
      const capped = cappedFromSignal(sig, base.cappedView)
      const baseTotal = Math.max(linear, capped - base.cappedView.margin * linear)
      const knnTotal = Math.max(
        baseTotal,
        (1 - 0.25) * baseTotal + 1.5 * sig.knnScore,
      )
      expect(sig.score).toBeCloseTo(knnTotal, 9)
    }
    expect(observed).toBeGreaterThan(0)
  })

  it('round-trips state and tolerates legacy snapshots without regime state', () => {
    const config = {
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      poly,
      knn,
      regime,
    }
    const det = new RobustResidualDetector(config)
    for (let i = 0; i < 70; i++) det.update(Math.sin(i / 2) * 4 + (i % 8 === 0 ? 12 : 0), 0)
    const state = det.getState()
    expect(state.regime).toBeDefined()
    expect(state.regime!.window.length).toBeGreaterThan(0)

    const restored = new RobustResidualDetector(config)
    restored.setState(state)
    expect(restored.getState().regime).toEqual(state.regime)
    for (let i = 70; i < 110; i++) {
      const value = Math.sin(i / 2) * 4 + (i % 8 === 0 ? 12 : 0)
      const expected = det.update(value, 0)
      const actual = restored.update(value, 0)
      expect(actual.score).toBeCloseTo(expected.score, 12)
      expect(actual.regimeZ).toBeCloseTo(expected.regimeZ, 12)
    }

    const legacyState = { ...state }
    delete legacyState.regime
    const legacy = new RobustResidualDetector(config)
    legacy.setState(legacyState)
    expect(legacy.getState().regime!.count).toBe(0)
    expect(Number.isFinite(legacy.update(1, 0).score)).toBe(true)

    const malformedState = { ...state, regime: { window: [Number.NaN] } as never }
    const malformed = new RobustResidualDetector(config)
    malformed.setState(malformedState)
    expect(malformed.getState().regime!.window).toEqual([])
    expect(Number.isFinite(malformed.update(2, 0).score)).toBe(true)

    const badState = {
      ...state,
      config: { ...state.config, regime: { warmupSize: 4, windowLength: 8 } },
    }
    expect(() => restored.setState(badState)).toThrow(RangeError)

    det.reset()
    expect(det.getState().regime!.count).toBe(0)
  })
})
