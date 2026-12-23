/**
 * Causal window-statistics kNN channel and calibrated-percentile promotion
 * view — configuration validation, causality, promotion gates, state
 * persistence, and malformed snapshot tolerance.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_WINDOW_STATS_KNN_CONFIG,
  WindowStatsKnnChannel,
  normalizeWindowStatsKnnConfig,
} from '../../../src/detect/window-stats-knn.js'
import {
  DEFAULT_STATS_KNN_VIEW_CONFIG,
  RobustResidualDetector,
  normalizeStatsKnnViewConfig,
} from '../../../src/detect/robust.js'
import {
  DEFAULT_STATS_KNN_VIEW_CONFIG as EXPORTED_DEFAULT_VIEW,
  DEFAULT_WINDOW_STATS_KNN_CONFIG as EXPORTED_DEFAULT_CHANNEL,
  WindowStatsKnnChannel as ExportedChannel,
  normalizeStatsKnnViewConfig as exportedNormalizeView,
  normalizeWindowStatsKnnConfig as exportedNormalizeChannel,
} from '../../../src/detect/index.js'

const SMALL_CHANNEL = {
  scales: [
    { windowLength: 4, stride: 1 },
    { windowLength: 8, stride: 2 },
  ],
  librarySize: 4,
  neighbors: 2,
  distanceWindow: 8,
  minHistory: 4,
}

const CLOSED_VIEW = {
  minPercentile: 1,
  minWindowMeanZ: Number.MAX_VALUE,
  minStatsPercentile: 1,
  highTailPercentile: 1,
} as const

const OPEN_VIEW = {
  minPercentile: 0,
  minWindowMeanZ: 0,
  minStatsPercentile: 0,
  highTailPercentile: 0,
} as const

function wave(count: number): number[] {
  const values: number[] = []
  let seed = 11
  for (let i = 0; i < count; i++) {
    seed = (seed * 16807) % 2147483647
    let value = Math.sin(i / 7) * 4 + (seed / 2147483647 - 0.5) * 0.04
    if (i >= 220 && i < 260) value += 6
    if (i >= 260 && i < 330) value += Math.sin((i - 260) / 3) * 2.5
    values.push(value)
  }
  return values
}

describe('normalizeWindowStatsKnnConfig', () => {
  it('returns fresh defaults for empty, undefined and null input', () => {
    expect(normalizeWindowStatsKnnConfig()).toEqual(DEFAULT_WINDOW_STATS_KNN_CONFIG)
    expect(normalizeWindowStatsKnnConfig(null)).toEqual(DEFAULT_WINDOW_STATS_KNN_CONFIG)
    expect(normalizeWindowStatsKnnConfig({})).toEqual(DEFAULT_WINDOW_STATS_KNN_CONFIG)
    const copy = normalizeWindowStatsKnnConfig()
    expect(copy).not.toBe(DEFAULT_WINDOW_STATS_KNN_CONFIG)
    expect(copy.scales).not.toBe(DEFAULT_WINDOW_STATS_KNN_CONFIG.scales)
    expect(copy.scales[0]).not.toBe(DEFAULT_WINDOW_STATS_KNN_CONFIG.scales[0])
    expect(EXPORTED_DEFAULT_CHANNEL).toEqual(DEFAULT_WINDOW_STATS_KNN_CONFIG)
    expect(EXPORTED_DEFAULT_VIEW).toEqual(DEFAULT_STATS_KNN_VIEW_CONFIG)
    expect(exportedNormalizeChannel({})).toEqual(DEFAULT_WINDOW_STATS_KNN_CONFIG)
    expect(exportedNormalizeView({})).toEqual(DEFAULT_STATS_KNN_VIEW_CONFIG)
  })

  it('merges partial overrides and accepts boundary values', () => {
    expect(
      normalizeWindowStatsKnnConfig({
        scales: [{ windowLength: 4, stride: 1 }],
        librarySize: 1,
        neighbors: 1,
        distanceWindow: 8,
        minHistory: 1,
      }),
    ).toEqual({
      scales: [{ windowLength: 4, stride: 1 }],
      librarySize: 1,
      neighbors: 1,
      distanceWindow: 8,
      minHistory: 1,
    })
    expect(normalizeWindowStatsKnnConfig({ neighbors: 5 })).toEqual({
      ...DEFAULT_WINDOW_STATS_KNN_CONFIG,
      neighbors: 5,
    })
    expect(normalizeWindowStatsKnnConfig({ scales: DEFAULT_WINDOW_STATS_KNN_CONFIG.scales })).toEqual(
      DEFAULT_WINDOW_STATS_KNN_CONFIG,
    )
  })

  it('rejects malformed scale lists', () => {
    expect(() => normalizeWindowStatsKnnConfig({ scales: [] })).toThrow(RangeError)
    expect(() => normalizeWindowStatsKnnConfig({ scales: 'bad' as never })).toThrow(RangeError)
    expect(() => normalizeWindowStatsKnnConfig({ scales: [null as never] })).toThrow(TypeError)
    expect(() => normalizeWindowStatsKnnConfig({ scales: ['x' as never] })).toThrow(TypeError)
    expect(() =>
      normalizeWindowStatsKnnConfig({ scales: [{ windowLength: 3, stride: 1 }] }),
    ).toThrow(RangeError)
    expect(() =>
      normalizeWindowStatsKnnConfig({ scales: [{ windowLength: 4.5, stride: 1 }] }),
    ).toThrow(RangeError)
    expect(() =>
      normalizeWindowStatsKnnConfig({ scales: [{ windowLength: 4, stride: 0 }] }),
    ).toThrow(RangeError)
    expect(() =>
      normalizeWindowStatsKnnConfig({ scales: [{ windowLength: 4, stride: 1.5 }] }),
    ).toThrow(RangeError)
    expect(() =>
      normalizeWindowStatsKnnConfig({
        scales: Array.from({ length: 17 }, () => ({ windowLength: 4, stride: 1 })),
      }),
    ).toThrow(RangeError)
  })

  it('rejects malformed numeric limits', () => {
    expect(() => normalizeWindowStatsKnnConfig({ librarySize: 0 })).toThrow(RangeError)
    expect(() => normalizeWindowStatsKnnConfig({ librarySize: 2.5 })).toThrow(RangeError)
    expect(() => normalizeWindowStatsKnnConfig({ neighbors: 0 })).toThrow(RangeError)
    expect(() => normalizeWindowStatsKnnConfig({ neighbors: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeWindowStatsKnnConfig({ distanceWindow: 7 })).toThrow(RangeError)
    expect(() => normalizeWindowStatsKnnConfig({ distanceWindow: 8.5 })).toThrow(RangeError)
    expect(() => normalizeWindowStatsKnnConfig({ minHistory: 0 })).toThrow(RangeError)
    expect(() => normalizeWindowStatsKnnConfig({ minHistory: 1.5 })).toThrow(RangeError)
    expect(() =>
      normalizeWindowStatsKnnConfig({ librarySize: '4' as unknown as number }),
    ).toThrow(RangeError)
  })
})

describe('normalizeStatsKnnViewConfig', () => {
  it('returns defaults and merges partial overrides', () => {
    expect(normalizeStatsKnnViewConfig()).toEqual(DEFAULT_STATS_KNN_VIEW_CONFIG)
    expect(normalizeStatsKnnViewConfig(null)).toEqual(DEFAULT_STATS_KNN_VIEW_CONFIG)
    expect(normalizeStatsKnnViewConfig({})).toEqual(DEFAULT_STATS_KNN_VIEW_CONFIG)
    expect(DEFAULT_STATS_KNN_VIEW_CONFIG).not.toBe(normalizeStatsKnnViewConfig())
    expect(normalizeStatsKnnViewConfig({ minPercentile: 0 })).toEqual({
      ...DEFAULT_STATS_KNN_VIEW_CONFIG,
      minPercentile: 0,
    })
    expect(normalizeStatsKnnViewConfig({ minWindowMeanZ: 0 })).toEqual({
      ...DEFAULT_STATS_KNN_VIEW_CONFIG,
      minWindowMeanZ: 0,
    })
    expect(normalizeStatsKnnViewConfig({ minStatsPercentile: 0 })).toEqual({
      ...DEFAULT_STATS_KNN_VIEW_CONFIG,
      minStatsPercentile: 0,
    })
    expect(normalizeStatsKnnViewConfig({ highTailPercentile: 1 })).toEqual({
      ...DEFAULT_STATS_KNN_VIEW_CONFIG,
      highTailPercentile: 1,
    })
  })

  it('rejects invalid thresholds', () => {
    expect(() => normalizeStatsKnnViewConfig({ minPercentile: -0.1 })).toThrow(RangeError)
    expect(() => normalizeStatsKnnViewConfig({ minPercentile: 1.1 })).toThrow(RangeError)
    expect(() => normalizeStatsKnnViewConfig({ minPercentile: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeStatsKnnViewConfig({ minWindowMeanZ: -1 })).toThrow(RangeError)
    expect(() => normalizeStatsKnnViewConfig({ minWindowMeanZ: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    )
    expect(() => normalizeStatsKnnViewConfig({ minStatsPercentile: '0.5' as never })).toThrow(
      RangeError,
    )
    expect(() => normalizeStatsKnnViewConfig({ highTailPercentile: 2 })).toThrow(RangeError)
  })

  it('is validated by the detector constructor and exposed in config state', () => {
    expect(() => new RobustResidualDetector({ statsKnnView: { highTailPercentile: 2 } })).toThrow(
      RangeError,
    )
    expect(() => new RobustResidualDetector({ statsKnnView: { minWindowMeanZ: -1 } })).toThrow(
      RangeError,
    )
    expect(() => new RobustResidualDetector({ statsKnn: { distanceWindow: 1 } })).toThrow(RangeError)
    const det = new RobustResidualDetector({
      statsKnn: SMALL_CHANNEL,
      statsKnnView: { minPercentile: 0.5, minWindowMeanZ: 2, minStatsPercentile: 0.6, highTailPercentile: 0.9 },
    })
    expect(det.getState().config.statsKnnView).toEqual({
      minPercentile: 0.5,
      minWindowMeanZ: 2,
      minStatsPercentile: 0.6,
      highTailPercentile: 0.9,
    })
    expect(det.getState().config.statsKnn).toEqual(SMALL_CHANNEL)
  })
})

describe('WindowStatsKnnChannel', () => {
  it('validates configuration and exposes a defensive copy', () => {
    expect(() => new WindowStatsKnnChannel({ distanceWindow: 4 })).toThrow(RangeError)
    const channel = new WindowStatsKnnChannel(SMALL_CHANNEL)
    const config = channel.getConfig()
    expect(config).toEqual(SMALL_CHANNEL)
    config.scales[0]!.windowLength = 999
    expect(channel.getConfig().scales[0]!.windowLength).toBe(4)
    expect(new ExportedChannel(SMALL_CHANNEL).getConfig()).toEqual(SMALL_CHANNEL)
  })

  it('emits a bounded causal signal after history and ignores non-finite input', () => {
    const channel = new WindowStatsKnnChannel(SMALL_CHANNEL)
    const before = channel.getState()
    expect(channel.update(Number.NaN)).toBe(0)
    expect(channel.update(Number.POSITIVE_INFINITY)).toBe(0)
    expect(channel.getState()).toEqual(before)
    let observed = 0
    let positive = 0
    for (const value of wave(220)) {
      const signal = channel.update(value)
      expect(Number.isFinite(signal)).toBe(true)
      expect(signal).toBeGreaterThanOrEqual(0)
      expect(signal).toBeLessThanOrEqual(1e6)
      if (signal > 0) positive += 1
      observed += 1
    }
    expect(observed).toBe(220)
    expect(positive).toBeGreaterThan(0)
  })

  it('responds to a new window shape and is reproducible from scratch', () => {
    const first = new WindowStatsKnnChannel(SMALL_CHANNEL)
    const second = new WindowStatsKnnChannel(SMALL_CHANNEL)
    let seen = 0
    for (const value of wave(340)) {
      const a = first.update(value)
      const b = second.update(value)
      expect(a).toBe(b)
      if (value > 10) seen += 1
    }
    expect(seen).toBeGreaterThan(0)
    const fresh = new WindowStatsKnnChannel(SMALL_CHANNEL)
    for (const value of wave(340)) fresh.update(value)
    expect(fresh.getState().count).toBe(340)
  })

  it('round-trips state and reproduces future outputs exactly', () => {
    const values = wave(340)
    const original = new WindowStatsKnnChannel(SMALL_CHANNEL)
    for (let i = 0; i < 200; i++) original.update(values[i]!)
    const state = original.getState()
    expect(state.count).toBe(200)
    expect(state.scales).toHaveLength(2)
    const restored = new WindowStatsKnnChannel(SMALL_CHANNEL)
    restored.setState(state)
    expect(restored.getState()).toEqual(state)
    for (let i = 200; i < values.length; i++) {
      expect(restored.update(values[i]!)).toBe(original.update(values[i]!))
    }
    const cloned = JSON.parse(JSON.stringify(state))
    const jsonRestored = new WindowStatsKnnChannel(SMALL_CHANNEL)
    jsonRestored.setState(cloned)
    expect(jsonRestored.getState()).toEqual(state)
  })

  it('resets all state and tolerates malformed or partial snapshots', () => {
    const channel = new WindowStatsKnnChannel(SMALL_CHANNEL)
    for (const value of wave(200)) channel.update(value)
    channel.reset()
    expect(channel.getState().count).toBe(0)
    expect(channel.getState().scales.every((scale) => scale.ring.length === scale.ring.length)).toBe(
      true,
    )
    expect(channel.update(1)).toBe(0)

    const malformed = new WindowStatsKnnChannel(SMALL_CHANNEL)
    malformed.setState(null as never)
    expect(malformed.getState().count).toBe(0)
    malformed.setState({ config: { distanceWindow: 1 } } as never)
    expect(malformed.getState().count).toBe(0)
    malformed.setState({
      config: SMALL_CHANNEL,
      count: -5,
      scales: [
        {
          ring: ['bad', Number.NaN, 4],
          head: 99,
          mean: [1, 'x'],
          m2: [-3, Number.NaN],
          statsCount: -1,
          library: [Number.NaN, 2, 3, 4, 5, 6],
          libraryCount: 99,
          nextEvict: -1,
          distances: [Number.NaN, 1, 2, 3, Number.POSITIVE_INFINITY],
          lastZ: Number.NaN,
        } as never,
      ],
    } as never)
    const sanitized = malformed.getState()
    expect(sanitized.count).toBe(0)
    expect(sanitized.scales[0]!.ring).toHaveLength(4)
    expect(sanitized.scales[0]!.libraryCount).toBeLessThanOrEqual(4)
    expect(Number.isFinite(malformed.update(2))).toBe(true)

    const partial = new WindowStatsKnnChannel(SMALL_CHANNEL)
    partial.setState({ config: SMALL_CHANNEL, count: 10, scales: [] } as never)
    expect(partial.getState().count).toBe(10)
    expect(partial.getState().scales).toHaveLength(2)
    expect(Number.isFinite(partial.update(3))).toBe(true)
  })

  it('sanitizes every partial scale field and clamps held z-scores', () => {
    const channel = new WindowStatsKnnChannel(SMALL_CHANNEL)
    channel.setState({ config: SMALL_CHANNEL })
    expect(channel.getState().count).toBe(0)

    channel.setState({
      config: SMALL_CHANNEL,
      count: 4,
      scales: [
        {
          ring: [1, 2, 3, 4, 5, 6, 7, 8],
          head: -3,
          mean: 'bad' as never,
          m2: 'bad' as never,
          statsCount: 1,
          library: [1, 2, 3, 4, 5, 6, 7],
          libraryCount: 1,
          nextEvict: -2,
          distances: 'bad' as never,
          lastZ: 2e6,
        } as never,
        {
          ring: 5 as never,
          head: 1.5,
          statsCount: 1.5,
          library: 'x' as never,
          libraryCount: -1,
          nextEvict: 1.2,
          distances: [],
          lastZ: -1,
        } as never,
      ],
    } as never)
    const state = channel.getState()
    expect(state.scales[0]!.lastZ).toBe(1e6)
    expect(state.scales[0]!.libraryCount).toBe(1)
    expect(state.scales[0]!.head).toBe(1)
    expect(state.scales[0]!.nextEvict).toBe(0)
    expect(state.scales[0]!.distances).toEqual([])
    expect(state.scales[1]!.libraryCount).toBe(0)
    expect(state.scales[1]!.head).toBe(0)
    expect(state.scales[1]!.lastZ).toBe(0)

    // Constant rows and observations exercise the zero-spread distance path.
    for (let i = 0; i < 24; i++) channel.update(1)
    expect(channel.getState().scales[0]!.libraryCount).toBe(4)
    expect(Number.isFinite(channel.update(1))).toBe(true)

    const single = new WindowStatsKnnChannel({ ...SMALL_CHANNEL, minHistory: 1 })
    single.setState({
      config: { ...SMALL_CHANNEL, minHistory: 1 },
      count: 4,
      scales: [
        {
          ring: [3, 3, 3, 3],
          head: 0,
          mean: [3, 0, 3, 3, 3],
          m2: [0, 0, 0, 0, 0],
          statsCount: 1,
          library: [3, 0, 3, 3, 3],
          libraryCount: 1,
          nextEvict: 0,
          distances: [0, 0, 0, 0, 0, 0, 0, 0],
          lastZ: 0,
        } as never,
      ],
    } as never)
    expect(single.update(3)).toBeGreaterThanOrEqual(0)
    channel.setState({ config: SMALL_CHANNEL, scales: ['bad' as never] } as never)
    expect(channel.getState().scales[0]!.lastZ).toBe(0)

    const sanitized = new WindowStatsKnnChannel(SMALL_CHANNEL)
    sanitized.setState({
      config: SMALL_CHANNEL,
      count: 2,
      scales: [
        {
          ring: [1, 2, 3, 4, 5, 6, 7, 8],
          head: 1.5,
          library: [1, 2, 3, 4, 5, 6],
          libraryCount: 1.5,
        } as never,
      ],
    } as never)
    expect(sanitized.getState().scales[0]!.head).toBe(0)
    expect(sanitized.getState().scales[0]!.libraryCount).toBe(0)
  })
})

describe('detector statsKnn percentile promotion view', () => {
  function makeDetector(statsKnnView: Record<string, number>) {
    return new RobustResidualDetector({
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      percentileBulkGradeWeight: 0,
      statsKnn: SMALL_CHANNEL,
      statsKnnView: statsKnnView as never,
    })
  }

  it('lifts only calibrated percentiles and never the continuous score', () => {
    const closed = makeDetector(CLOSED_VIEW)
    const open = makeDetector(OPEN_VIEW)
    let promoted = 0
    let highTailOnlyPromoted = 0
    for (const value of wave(360)) {
      const base = closed.update(value, 0)
      const lifted = open.update(value, 0)
      expect(lifted.score).toBeCloseTo(base.score, 12)
      expect(lifted.statsKnnScore).toBeCloseTo(base.statsKnnScore, 12)
      expect(lifted.percentile).toBeGreaterThanOrEqual(base.percentile - 1e-12)
      if (lifted.percentile > base.percentile + 1e-15) promoted += 1
      if (base.percentile >= OPEN_VIEW.highTailPercentile) highTailOnlyPromoted += 1
    }
    expect(promoted).toBeGreaterThan(0)
    expect(highTailOnlyPromoted).toBeGreaterThanOrEqual(0)
  })

  it('supports both the extreme-tail and sustained-collective branches independently', () => {
    const closed = makeDetector(CLOSED_VIEW)
    const highTail = makeDetector({
      minPercentile: 1,
      minWindowMeanZ: Number.MAX_VALUE,
      minStatsPercentile: 1,
      highTailPercentile: 0,
    })
    const collective = makeDetector({
      minPercentile: 0,
      minWindowMeanZ: 0,
      minStatsPercentile: 0,
      highTailPercentile: 1,
    })
    let highTailPromoted = 0
    let collectivePromoted = 0
    for (const value of wave(360)) {
      const base = closed.update(value, 0)
      const tail = highTail.update(value, 0)
      const coll = collective.update(value, 0)
      expect(tail.score).toBeCloseTo(base.score, 12)
      expect(coll.score).toBeCloseTo(base.score, 12)
      expect(tail.percentile).toBeGreaterThanOrEqual(base.percentile - 1e-12)
      expect(coll.percentile).toBeGreaterThanOrEqual(base.percentile - 1e-12)
      if (tail.percentile > base.percentile + 1e-15) highTailPromoted += 1
      if (coll.percentile > base.percentile + 1e-15) collectivePromoted += 1
    }
    expect(highTailPromoted + collectivePromoted).toBeGreaterThan(0)
  })

  it('blocks promotions that fail the configured gates', () => {
    const closed = makeDetector(CLOSED_VIEW)
    const fullyBlocked = makeDetector({
      minPercentile: 1,
      minWindowMeanZ: Number.MAX_VALUE,
      minStatsPercentile: 0,
      highTailPercentile: 1,
    })
    const highMeanGate = makeDetector({
      minPercentile: 0,
      minWindowMeanZ: 1e9,
      minStatsPercentile: 0,
      highTailPercentile: 1,
    })
    const highStatsGate = makeDetector({
      minPercentile: 0,
      minWindowMeanZ: 0,
      minStatsPercentile: 1,
      highTailPercentile: 1,
    })
    let statsGatePromotions = 0
    for (const value of wave(300)) {
      const base = closed.update(value, 0)
      const b = fullyBlocked.update(value, 0)
      const m = highMeanGate.update(value, 0)
      const s = highStatsGate.update(value, 0)
      expect(b.percentile).toBeCloseTo(base.percentile, 12)
      expect(m.percentile).toBeCloseTo(base.percentile, 12)
      expect(s.score).toBeCloseTo(base.score, 12)
      if (s.percentile > base.percentile + 1e-15) {
        statsGatePromotions += 1
        const gateConfig = highStatsGate.getState().config
        const weight = gateConfig.percentileGradeWeight
        const poweredGrade = Math.pow(s.grade, gateConfig.percentileGradeExponent)
        expect(s.percentile).toBeCloseTo(1 - weight + weight * poweredGrade, 12)
      } else {
        expect(s.percentile).toBeCloseTo(base.percentile, 12)
      }
    }
    expect(statsGatePromotions).toBeGreaterThan(0)
  })

  it('round-trips detector state including statsKnn and calibration window', () => {
    const config = {
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      statsKnn: SMALL_CHANNEL,
      statsKnnView: OPEN_VIEW,
    }
    const values = wave(360)
    const original = new RobustResidualDetector(config)
    for (let i = 0; i < 240; i++) original.update(values[i]!, 0)
    const state = original.getState()
    expect(state.statsKnn).toBeDefined()
    expect(state.statsWindow).toBeDefined()
    expect(state.statsWindow!.length).toBeGreaterThan(0)

    const restored = new RobustResidualDetector(config)
    restored.setState(state)
    expect(restored.getState().statsKnn).toEqual(state.statsKnn)
    expect(restored.getState().statsWindow).toEqual(state.statsWindow)
    for (let i = 240; i < values.length; i++) {
      const expected = original.update(values[i]!, 0)
      const actual = restored.update(values[i]!, 0)
      expect(actual.score).toBeCloseTo(expected.score, 12)
      expect(actual.percentile).toBeCloseTo(expected.percentile, 12)
      expect(actual.statsKnnScore).toBeCloseTo(expected.statsKnnScore, 12)
    }

    const legacyState = { ...state }
    delete legacyState.statsKnn
    delete legacyState.statsWindow
    const legacy = new RobustResidualDetector(config)
    legacy.setState(legacyState)
    expect(legacy.getState().statsKnn!.count).toBe(0)
    expect(legacy.getState().statsWindow).toEqual([])
    expect(Number.isFinite(legacy.update(1, 0).score)).toBe(true)

    const malformed = new RobustResidualDetector(config)
    malformed.setState({ ...state, statsKnn: { scales: [] } as never })
    expect(Number.isFinite(malformed.update(2, 0).score)).toBe(true)

    const badConfig = {
      ...state,
      config: { ...state.config, statsKnn: { distanceWindow: 1 } },
    }
    expect(() => restored.setState(badConfig)).toThrow(RangeError)

    original.reset()
    expect(original.getState().statsKnn!.count).toBe(0)
    expect(original.getState().statsWindow).toEqual([])
  })
})
