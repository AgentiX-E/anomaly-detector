/**
 * PrototypeNoveltyChannel — configuration validation, warmup behaviour,
 * state persistence, reset semantics, malformed-state tolerance and
 * integration with the robust detector.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NOVELTY_CONFIG,
  DEFAULT_NOVELTY_ENSEMBLE_CONFIG,
  PrototypeNoveltyChannel,
  PrototypeNoveltyEnsemble,
  normalizeNoveltyConfig,
  normalizeNoveltyEnsembleConfig,
  type NoveltyConfig,
  type NoveltyEnsembleConfig,
  type NoveltyState,
} from '../../../src/detect/novelty.js'
import { RobustResidualDetector } from '../../../src/detect/robust.js'

const SMALL: NoveltyConfig = {
  step: 2,
  window: 4,
  warmupWindows: 6,
  levels: 16,
  chomp: 0,
  initialRho: 0.8,
  maxCategories: 64,
}

function runChannel(channel: PrototypeNoveltyChannel, values: number[]): number[] {
  return values.map((v) => channel.update(v))
}

function syntheticSeries(length: number): number[] {
  const values: number[] = []
  for (let i = 0; i < length; i++) {
    const base = 50 + Math.sin(i / 13) * 8 + Math.cos(i / 7) * 3
    const spike = i > 120 && i % 37 < 3 ? 45 : 0
    const pattern = i > 180 && i % 23 < 6 ? (((i % 23) - 3) * 7) : 0
    values.push(base + spike + pattern)
  }
  return values
}

describe('normalizeNoveltyConfig', () => {
  it('returns the default configuration when called without overrides', () => {
    expect(normalizeNoveltyConfig()).toEqual(DEFAULT_NOVELTY_CONFIG)
    expect(normalizeNoveltyConfig({})).toEqual(DEFAULT_NOVELTY_CONFIG)
  })

  it('validates every configuration field', () => {
    expect(() => normalizeNoveltyConfig({ step: 0 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ step: -2 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ step: 1.5 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ window: 2 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ window: 3 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ window: 5 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ window: 4.5 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ warmupWindows: 8 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ warmupWindows: 12.5 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ levels: 1 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ levels: 2.5 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ chomp: -0.1 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ chomp: 1.01 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ chomp: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ chomp: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ initialRho: 0 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ initialRho: -0.5 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ initialRho: 1.01 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ initialRho: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ maxCategories: 0 })).toThrow(RangeError)
    expect(() => normalizeNoveltyConfig({ maxCategories: 1.5 })).toThrow(RangeError)
  })

  it('merges valid partial overrides', () => {
    const config = normalizeNoveltyConfig({
      step: 4,
      window: 6,
      warmupWindows: 10,
      levels: 32,
      chomp: 1,
      initialRho: 1,
      maxCategories: 8,
    })
    expect(config).toEqual({
      step: 4,
      window: 6,
      warmupWindows: 10,
      levels: 32,
      chomp: 1,
      initialRho: 1,
      maxCategories: 8,
    })
  })
})

describe('PrototypeNoveltyChannel', () => {
  it('exposes a defensive copy of its configuration', () => {
    const channel = new PrototypeNoveltyChannel({ step: 4 })
    const config = channel.getConfig()
    expect(config.step).toBe(4)
    expect(config.window).toBe(DEFAULT_NOVELTY_CONFIG.window)
    config.step = 99
    expect(channel.getConfig().step).toBe(4)
  })

  it('returns zero novelty throughout warmup and stays silent on constant windows', () => {
    const channel = new PrototypeNoveltyChannel(SMALL)
    const values: number[] = []
    for (let i = 0; i < 40; i++) values.push(0)
    const signal = runChannel(channel, values)
    expect(signal.every((v) => v === 0)).toBe(true)
    const state = channel.getState()
    expect(state.art).not.toBeNull()
    expect(state.warmRange).toEqual([0, 0])
    expect(state.art!.prototypes.every((p) => p.every((x) => Number.isFinite(x)))).toBe(true)
  })

  it('stays silent during the warmup window and emits confident sparse novelty afterwards', () => {
    const channel = new PrototypeNoveltyChannel(SMALL)
    const warmupSamples = SMALL.step * SMALL.warmupWindows
    let maxWarmup = 0
    for (let i = 0; i < warmupSamples; i++) {
      maxWarmup = Math.max(maxWarmup, channel.update(10 + (i % 5)))
    }
    expect(maxWarmup).toBe(0)

    const tail: number[] = []
    for (let i = 0; i < 200; i++) tail.push(channel.update(i % 2 === 0 ? -100 : 100))
    const nonZero = tail.filter((v) => v > 0)
    expect(nonZero.length).toBeGreaterThan(0)
    expect(nonZero.length).toBeLessThan(tail.length)
    for (const v of nonZero) {
      expect(v).toBeGreaterThan(0)
      expect(v).toBeLessThanOrEqual(1)
      expect(Math.abs(v * 1e6 - Math.round(v * 1e6))).toBeLessThan(1e-6)
    }
  })

  it('handles mixed zero and varying warmup windows without numerical issues', () => {
    const channel = new PrototypeNoveltyChannel(SMALL)
    const values: number[] = []
    // First constant windows produce all-zero features, then varying ramps.
    for (let i = 0; i < 16; i++) values.push(5)
    for (let i = 0; i < 60; i++) values.push(1 + (i % 7) * 2 + i * 0.1)
    const outputs = runChannel(channel, values)
    expect(outputs.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true)
    const state = channel.getState()
    expect(state.art).not.toBeNull()
  })

  it('quantizes at half-even boundaries and clamps normalized values', () => {
    // With two levels and a range spanning [0, 1], normalized values map to
    // half-even rounded bins while out-of-range chomp never escapes [0, 1].
    const channel = new PrototypeNoveltyChannel({
      step: 1,
      window: 4,
      warmupWindows: 5,
      levels: 2,
      chomp: 0.5,
      initialRho: 0.8,
      maxCategories: 8,
    })
    const outputs: number[] = []
    for (let i = 0; i < 300; i++) {
      outputs.push(channel.update(Math.sin(i / 3) * 10 + (i % 4)))
    }
    expect(outputs.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true)
  })

  it('rounds exact level ties to the even neighbour', () => {
    for (const [levels, expected] of [
      [5, 2],
      [3, 2],
    ] as const) {
      const channel = new PrototypeNoveltyChannel({
        step: 1,
        window: 4,
        warmupWindows: 5,
        levels,
        chomp: 0,
        initialRho: 0.8,
        maxCategories: 8,
      })
      // A constant series has range zero, so normalized = 0.5, giving a
      // half-integer level exactly when `levels` is odd.
      for (let i = 0; i < 8; i++) channel.update(7)
      const state = channel.getState()
      expect(state.medLevel).toBe(expected)
      expect(state.medBin[expected]).toBeGreaterThan(0)
    }
  })

  it('computes warmup similarity with zero-norm feature windows', () => {
    const config: NoveltyConfig = {
      step: 1,
      window: 4,
      warmupWindows: 6,
      levels: 16,
      chomp: 0,
      initialRho: 0.8,
      maxCategories: 16,
    }
    const channel = new PrototypeNoveltyChannel(config)
    const zeros = new Array<number>(config.window * 2).fill(0)
    const nz = new Array<number>(config.window * 2).fill(0)
    nz[0] = 1
    channel.setState({
      config,
      i: 1,
      dsi: config.warmupWindows,
      warmupFeatures: [zeros, nz, zeros, nz, zeros, zeros],
    } as never)
    const out = channel.update(5)
    expect(Number.isFinite(out)).toBe(true)
    expect(channel.getState().art).not.toBeNull()
  })

  it('ignores non-finite observations without mutating state', () => {
    const channel = new PrototypeNoveltyChannel(SMALL)
    for (let i = 0; i < 30; i++) channel.update(i)
    const before = JSON.stringify(channel.getState())
    expect(channel.update(Number.NaN)).toBe(0)
    expect(channel.update(Number.POSITIVE_INFINITY)).toBe(0)
    expect(channel.update(Number.NEGATIVE_INFINITY)).toBe(0)
    expect(JSON.stringify(channel.getState())).toBe(before)
  })

  it('is deterministic and round-trips state exactly across both warmup and detection phases', () => {
    const series = syntheticSeries(320)
    const reference = runChannel(new PrototypeNoveltyChannel(SMALL), series)

    for (const cut of [14, 70, 180]) {
      const first = new PrototypeNoveltyChannel(SMALL)
      const head = runChannel(first, series.slice(0, cut))
      const state = JSON.parse(JSON.stringify(first.getState())) as NoveltyState
      const restored = new PrototypeNoveltyChannel(SMALL)
      restored.setState(state)
      const tail = runChannel(restored, series.slice(cut))
      expect(head.concat(tail)).toEqual(reference)
    }
  })

  it('resets all internal buffers and replays identically', () => {
    const series = syntheticSeries(160)
    const channel = new PrototypeNoveltyChannel(SMALL)
    runChannel(channel, series)
    channel.reset()
    const fresh = new PrototypeNoveltyChannel(SMALL)
    expect(channel.getState()).toEqual(fresh.getState())
    expect(runChannel(channel, series)).toEqual(runChannel(fresh, series))
  })

  it('treats setState(undefined) as a reset and tolerates malformed state fields', () => {
    const channel = new PrototypeNoveltyChannel(SMALL)
    runChannel(channel, syntheticSeries(120))
    channel.setState(undefined)
    expect(channel.getState()).toEqual(new PrototypeNoveltyChannel(SMALL).getState())

    const dirty = new PrototypeNoveltyChannel(SMALL)
    const dim = SMALL.window * 4
    const zeroPrototype = new Array<number>(dim).fill(0)
    zeroPrototype[1] = Number.NaN
    dirty.setState({
      config: SMALL,
      i: -3,
      dsi: Number.NaN,
      dsRing: [1, 'x' as never, 3, 4, 5, 6],
      dsHead: -7,
      dsMovingAverage: Number.NaN,
      warmRange: [1],
      medBin: [-4, Number.NaN, 2.9, 'x' as never],
      medLevel: 999,
      belowMed: -5,
      aboveMed: Number.NaN,
      fWindow: [0.25, Number.NaN, 0.75, 1.4, 0.9, 0.1, 0.2, 0.3],
      warmupFeatures: [
        [1, 2],
        [0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 0.5, 'x' as never],
      ],
      art: {
        prototypes: [
          [1, 2],
          zeroPrototype,
          new Array<number>(dim).fill(0.25),
        ],
        norms: [Number.NaN, 0],
        nextEvict: -3,
        rhoLb: Number.NaN,
        rhoUb: Number.NaN,
        lastA: Number.NaN,
        lastAe: Number.NaN,
      },
      maskAfterCat: 'yes' as never,
      noNewCatCount: Number.NaN,
      simWindow: [Number.NaN],
      simDiffWindow: [Number.POSITIVE_INFINITY],
      anomalySimSum: Number.NaN,
      anomalySimCount: Number.NaN,
      anomalySimLast: Number.NaN,
      lastAnomalyI: Number.NaN,
      lastAnomalySim: Number.NaN,
      lastRhoUpdateI: Number.NaN,
      rhoUbMeanSum: Number.NaN,
      rhoUbMeanCount: Number.NaN,
    } as never)
    const state = dirty.getState()
    expect(state.i).toBe(1)
    expect(state.dsi).toBe(1)
    expect(state.dsRing).toEqual([1, 0])
    expect(state.dsHead).toBe(1)
    expect(state.warmRange).toBeNull()
    expect(state.medBin.slice(0, 4)).toEqual([0, 0, 2, 0])
    expect(state.medLevel).toBe(SMALL.levels)
    expect(state.belowMed).toBe(0)
    expect(state.aboveMed).toBe(0)
    expect(state.fWindow).toEqual([0.25, 0, 0.75, 1])
    expect(state.art!.prototypes.length).toBe(2)
    expect(state.art!.norms.every((n) => Number.isFinite(n))).toBe(true)
    expect(state.art!.nextEvict).toBe(61)
    expect(state.art!.rhoLb).toBe(0)
    expect(state.art!.rhoUb).toBe(0)
    expect(state.maskAfterCat).toBe(true)
    expect(state.noNewCatCount).toBe(0)
    expect(state.anomalySimCount).toBe(0)
    expect(state.simWindow).toEqual(new Array<number>(4).fill(1))
    expect(state.simDiffWindow).toEqual(new Array<number>(7).fill(0))

    const nonArrayArt = new PrototypeNoveltyChannel(SMALL)
    nonArrayArt.setState({
      config: SMALL,
      art: {
        prototypes: 'broken' as never,
        norms: [],
        nextEvict: 'x' as never,
        rhoLb: 1,
        rhoUb: 1,
        lastA: 1,
        lastAe: 1,
      },
    } as never)
    expect(nonArrayArt.getState().art!.prototypes).toEqual([])
    expect(nonArrayArt.getState().art!.nextEvict).toBe(0)

    const outputs: number[] = []
    for (let i = 0; i < 80; i++) outputs.push(dirty.update(i % 3))
    expect(outputs.every((v) => Number.isFinite(v) && v >= 0 && v <= 1)).toBe(true)
  })

  it('handles empty partial state with default fallbacks', () => {
    const channel = new PrototypeNoveltyChannel(SMALL)
    channel.setState({} as never)
    const state = channel.getState()
    expect(state.i).toBe(1)
    expect(state.dsi).toBe(1)
    expect(state.dsRing).toEqual([0, 0])
    expect(state.medBin.length).toBe(SMALL.levels + 1)
    expect(state.fWindow.length).toBe(SMALL.window)
    expect(state.art).toBeNull()
    expect(state.simWindow.length).toBe(Math.floor(SMALL.warmupWindows / 2) + 1)
    expect(state.simDiffWindow.length).toBe(SMALL.warmupWindows + 1)
    expect(state.warmRange).toBeNull()
  })

  it('adopts a changed configuration on setState and clears state when config differs', () => {
    const channel = new PrototypeNoveltyChannel(SMALL)
    runChannel(channel, syntheticSeries(50))
    const stored = channel.getState()
    const nextConfig: NoveltyConfig = { ...SMALL, step: 3 }
    channel.setState({ ...stored, config: nextConfig })
    expect(channel.getConfig()).toEqual(nextConfig)
    const fresh = new PrototypeNoveltyChannel(nextConfig)
    expect(channel.getState()).toEqual(fresh.getState())
    // Same configuration keeps playback continuous.
    const continuous = new PrototypeNoveltyChannel(SMALL)
    const first = new PrototypeNoveltyChannel(SMALL)
    runChannel(first, syntheticSeries(20))
    continuous.setState(first.getState())
    expect(runChannel(continuous, [1, 2, 3, 4, 5, 6])).toEqual(
      runChannel(first, [1, 2, 3, 4, 5, 6]),
    )
  })

  it('recycles prototypes once maxCategories is reached', () => {
    const channel = new PrototypeNoveltyChannel({
      step: 1,
      window: 4,
      warmupWindows: 5,
      levels: 4,
      chomp: 0,
      initialRho: 0.99,
      maxCategories: 2,
    })
    let seed = 7
    const nextValue = (): number => {
      seed = (seed * 1103515245 + 12345) % 2147483648
      return (seed / 2147483648) * 200 - 100
    }
    for (let i = 0; i < 1200; i++) {
      const out = channel.update(nextValue())
      expect(Number.isFinite(out)).toBe(true)
    }
    const state = channel.getState()
    expect(state.art).not.toBeNull()
    expect(state.art!.prototypes.length).toBeLessThanOrEqual(2)
    expect(state.art!.prototypes.every((p) => p.length === SMALL.window * 4)).toBe(true)
    expect(state.art!.nextEvict).toBeGreaterThanOrEqual(0)
    expect(state.art!.nextEvict).toBeLessThan(2)
  })

  it('handles zero-norm and zero-energy prototypes restored from state', () => {
    const dim = SMALL.window * 4
    const channel = new PrototypeNoveltyChannel({
      ...SMALL,
      step: 1,
      warmupWindows: 5,
      levels: 8,
      chomp: 0,
      initialRho: 0.5,
      maxCategories: 8,
    })
    // Train through warmup so that `detect` exercises restored prototypes.
    for (let i = 0; i < SMALL.window * SMALL.warmupWindows; i++) channel.update(i % 4)
    const state = channel.getState()
    const proto = new Array<number>(dim).fill(0)
    channel.setState({
      ...state,
      art: {
        prototypes: [proto, proto],
        norms: [0, 0],
        nextEvict: 0,
        rhoLb: 0.9,
        rhoUb: 0.95,
        lastA: 0,
        lastAe: 0,
      },
    })
    for (let i = 0; i < 60; i++) {
      const out = channel.update(i % 2 === 0 ? 0 : 100)
      expect(Number.isFinite(out)).toBe(true)
      expect(out).toBeGreaterThanOrEqual(0)
      expect(out).toBeLessThanOrEqual(1)
    }
  })
})

describe('PrototypeNoveltyChannel — robust detector integration', () => {
  it('validates novelty weights and configuration through the detector', () => {
    expect(() => new RobustResidualDetector({ weights: { novelty: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ weights: { novelty: Number.NaN } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ novelty: { window: 5 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ novelty: { step: 0 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ novelty: { initialRho: 0 } })).toThrow(RangeError)
  })

  it('exposes bounded novelty and zero-weight disables its score contribution', () => {
    const noveltyConfig = {
      step: 1,
      window: 4,
      warmupWindows: 6,
      levels: 16,
      chomp: 0,
      maxCategories: 64,
    }
    const withNovelty = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 4,
      seasonalPeriod: 0,
      novelty: noveltyConfig,
    })
    const without = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 4,
      seasonalPeriod: 0,
      weights: { novelty: 0 },
      novelty: noveltyConfig,
    })
    const series = syntheticSeries(260)
    let sawNovelty = false
    for (let i = 0; i < series.length; i++) {
      const a = withNovelty.update(series[i]!, i)
      const b = without.update(series[i]!, i)
      expect(a.novelty).toBeGreaterThanOrEqual(0)
      expect(a.novelty).toBeLessThanOrEqual(1)
      if (a.novelty > 0) {
        sawNovelty = true
        expect(a.score).toBeGreaterThan(b.score)
      }
      expect(b.novelty).toBeGreaterThanOrEqual(0)
    }
    expect(sawNovelty).toBe(true)
  })

  it('round-trips novelty state inside the robust detector and accepts legacy states', () => {
    const detector = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 4,
      seasonalPeriod: 0,
      novelty: { step: 1, window: 4, warmupWindows: 6, levels: 16, chomp: 0 },
    })
    for (let i = 0; i < 90; i++) detector.update(Math.sin(i / 5) * 10 + (i % 7), i)
    const state = detector.getState()
    expect(state.novelty).toBeDefined()

    const restored = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 4,
      seasonalPeriod: 0,
      novelty: { step: 1, window: 4, warmupWindows: 6, levels: 16, chomp: 0 },
    })
    restored.setState(JSON.parse(JSON.stringify(state)) as typeof state)
    for (let i = 90; i < 150; i++) {
      const v = Math.sin(i / 5) * 10 + (i % 11)
      const a = detector.update(v, i)
      const b = restored.update(v, i)
      expect(b.score).toBe(a.score)
      expect(b.novelty).toBe(a.novelty)
      expect(b.percentile).toBe(a.percentile)
    }

    const legacy = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 4,
      seasonalPeriod: 0,
      novelty: { step: 1, window: 4, warmupWindows: 6, levels: 16, chomp: 0 },
    })
    const legacyState = JSON.parse(JSON.stringify(state)) as Record<string, unknown>
    delete legacyState.novelty
    const legacyConfig = { ...(legacyState.config as Record<string, unknown>) }
    delete legacyConfig.novelty
    legacyState.config = legacyConfig
    legacy.setState(legacyState as never)
    expect(legacy.sampleCount).toBe(90)
    expect(legacy.update(1, 90).novelty).toBeGreaterThanOrEqual(0)
  })

  it('reset clears novelty state inside the detector', () => {
    const detector = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 4,
      seasonalPeriod: 0,
      novelty: { step: 1, window: 4, warmupWindows: 6, levels: 16, chomp: 0 },
    })
    for (let i = 0; i < 100; i++) detector.update(Math.sin(i / 4) * 5, i)
    detector.reset()
    const state = detector.getState()
    expect(Array.isArray(state.novelty!.channels)).toBe(true)
    expect(state.novelty!.channels[0]!.art).toBeNull()
    expect(state.novelty!.channels[0]!.i).toBe(1)
  })

  it('restores a legacy single-channel novelty state inside the detector', () => {
    const singleConf = { step: 1, window: 4, warmupWindows: 6, levels: 16, chomp: 0 }
    const single = new PrototypeNoveltyChannel(singleConf)
    const values = syntheticSeries(60)
    for (const v of values) single.update(v)
    const detector = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 4,
      seasonalPeriod: 0,
      novelty: singleConf,
    })
    const legacyState = detector.getState() as unknown as Record<string, unknown>
    legacyState.novelty = single.getState()
    detector.setState(legacyState as never)
    expect(detector.getState().novelty!.channels.length).toBe(1)
    expect(Number.isFinite(detector.update(7, 99).novelty)).toBe(true)
  })
})

const SMALL_ALT: NoveltyConfig = { ...SMALL, step: 3, chomp: 0.05 }

describe('normalizeNoveltyEnsembleConfig', () => {
  it('returns the default ensemble and wraps a bare single-channel config', () => {
    expect(normalizeNoveltyEnsembleConfig()).toEqual(DEFAULT_NOVELTY_ENSEMBLE_CONFIG)
    expect(normalizeNoveltyEnsembleConfig({})).toEqual({
      scales: [{ config: DEFAULT_NOVELTY_CONFIG, weight: 1 }],
    })
    expect(normalizeNoveltyEnsembleConfig({ step: 4, chomp: 0.1 })).toEqual({
      scales: [{ config: normalizeNoveltyConfig({ step: 4, chomp: 0.1 }), weight: 1 }],
    })
  })

  it('validates scale lists, weights and nested configs', () => {
    expect(normalizeNoveltyEnsembleConfig({ scales: [{ config: SMALL }, { config: SMALL_ALT, weight: 2 }] })).toEqual({
      scales: [
        { config: SMALL, weight: 1 },
        { config: SMALL_ALT, weight: 2 },
      ],
    })
    expect(() => normalizeNoveltyEnsembleConfig({ scales: [] })).toThrow(RangeError)
    expect(() => normalizeNoveltyEnsembleConfig({ scales: undefined as never })).toThrow(RangeError)
    expect(() => normalizeNoveltyEnsembleConfig({ scales: 'x' as never })).toThrow(RangeError)
    expect(() =>
      normalizeNoveltyEnsembleConfig({
        scales: Array.from({ length: 17 }, () => ({ config: SMALL })),
      }),
    ).toThrow(RangeError)
    expect(() => normalizeNoveltyEnsembleConfig({ scales: [null as never] })).toThrow(RangeError)
    expect(() => normalizeNoveltyEnsembleConfig({ scales: [{ weight: 0 }] })).toThrow(RangeError)
    expect(() => normalizeNoveltyEnsembleConfig({ scales: [{ weight: -1 }] })).toThrow(RangeError)
    expect(() => normalizeNoveltyEnsembleConfig({ scales: [{ weight: Number.NaN }] })).toThrow(RangeError)
    expect(() => normalizeNoveltyEnsembleConfig({ scales: [{ config: { window: 5 } }] })).toThrow(RangeError)
  })
})

describe('PrototypeNoveltyEnsemble', () => {
  const ENSEMBLE: NoveltyEnsembleConfig = {
    scales: [
      { config: SMALL, weight: 2 },
      { config: SMALL_ALT, weight: 1 },
    ],
  }

  it('emits the weighted average of its channels and ignores non-finite inputs', () => {
    const ensemble = new PrototypeNoveltyEnsemble(ENSEMBLE)
    const first = new PrototypeNoveltyChannel(SMALL)
    const second = new PrototypeNoveltyChannel(SMALL_ALT)
    expect(ensemble.update(Number.NaN)).toBe(0)
    for (const v of syntheticSeries(180)) {
      const expected = (2 * first.update(v) + second.update(v)) / 3
      const got = ensemble.update(v)
      expect(got).toBeCloseTo(expected, 12)
      expect(got).toBeGreaterThanOrEqual(0)
      expect(got).toBeLessThanOrEqual(1)
    }
    expect(ensemble.getConfig()).toEqual(ENSEMBLE)
  })

  it('executes every default scale and protects config copies', () => {
    const ensemble = new PrototypeNoveltyEnsemble()
    const copy = ensemble.getConfig()
    expect(copy.scales.length).toBe(DEFAULT_NOVELTY_ENSEMBLE_CONFIG.scales.length)
    copy.scales[0]!.weight = 999
    copy.scales[0]!.config.step = 999
    expect(ensemble.getConfig()).toEqual(DEFAULT_NOVELTY_ENSEMBLE_CONFIG)
    for (let i = 0; i < 900; i++) {
      const out = ensemble.update(Math.sin(i / 9) * 5 + (i % 13))
      expect(out).toBeGreaterThanOrEqual(0)
      expect(out).toBeLessThanOrEqual(1)
    }
  })

  it('round-trips state exactly across a split stream', () => {
    const series = syntheticSeries(240)
    const continuous = new PrototypeNoveltyEnsemble(ENSEMBLE)
    const reference = series.map((v) => continuous.update(v))
    const first = new PrototypeNoveltyEnsemble(ENSEMBLE)
    for (let i = 0; i < 90; i++) first.update(series[i]!)
    const state = JSON.parse(JSON.stringify(first.getState())) as ReturnType<
      PrototypeNoveltyEnsemble['getState']
    >
    const restored = new PrototypeNoveltyEnsemble(ENSEMBLE)
    restored.setState(state)
    const tail = series.slice(90).map((v) => restored.update(v))
    expect([...reference.slice(0, 90), ...tail]).toEqual(reference)
  })

  it('resets on empty, non-object and legacy-invalid states', () => {
    const ensemble = new PrototypeNoveltyEnsemble(ENSEMBLE)
    for (let i = 0; i < 60; i++) ensemble.update(syntheticSeries(60)[i]!)
    ensemble.setState(undefined)
    const fresh = new PrototypeNoveltyEnsemble(ENSEMBLE)
    expect(ensemble.getState()).toEqual(fresh.getState())
    ensemble.update(1)
    ensemble.setState(null)
    expect(ensemble.getState()).toEqual(fresh.getState())
    ensemble.update(1)
    ensemble.setState(42 as never)
    expect(ensemble.getState()).toEqual(fresh.getState())
    ensemble.setState({ config: { step: 0 }, i: 1 } as never)
    const defaultFresh = new PrototypeNoveltyEnsemble()
    expect(ensemble.getConfig().scales).toEqual(defaultFresh.getConfig().scales)
    expect(ensemble.getState()).toEqual(defaultFresh.getState())
  })

  it('accepts missing config fields on legacy and ensemble states', () => {
    const legacyMissingConfig = new PrototypeNoveltyEnsemble(ENSEMBLE)
    legacyMissingConfig.setState({ i: 1 } as never)
    expect(legacyMissingConfig.getConfig().scales.length).toBe(1)
    expect(legacyMissingConfig.getConfig().scales[0]!.config).toEqual(DEFAULT_NOVELTY_CONFIG)

    const stateMissingConfig = new PrototypeNoveltyEnsemble(ENSEMBLE)
    for (let i = 0; i < 20; i++) stateMissingConfig.update(i)
    stateMissingConfig.setState({ channels: [] } as never)
    expect(stateMissingConfig.getState()).toEqual(new PrototypeNoveltyEnsemble(ENSEMBLE).getState())
  })

  it('restores legacy single-channel state as a one-scale ensemble', () => {
    const single = new PrototypeNoveltyChannel(SMALL)
    const series = syntheticSeries(100)
    for (let i = 0; i < 60; i++) single.update(series[i]!)
    const ensemble = new PrototypeNoveltyEnsemble(ENSEMBLE)
    ensemble.setState(single.getState())
    expect(ensemble.getConfig()).toEqual({ scales: [{ config: SMALL, weight: 1 }] })
    for (let i = 60; i < 100; i++) {
      expect(ensemble.update(series[i]!)).toBe(single.update(series[i]!))
    }
  })

  it('adopts changed ensemble configs and resets stale channel state', () => {
    const ensemble = new PrototypeNoveltyEnsemble(ENSEMBLE)
    for (let i = 0; i < 60; i++) ensemble.update(syntheticSeries(60)[i]!)
    const stored = ensemble.getState()
    const nextConfig: NoveltyEnsembleConfig = {
      scales: [
        { config: { ...SMALL, step: 4 }, weight: 1 },
        { config: SMALL_ALT, weight: 3 },
      ],
    }
    ensemble.setState({ ...stored, config: nextConfig })
    expect(ensemble.getConfig()).toEqual(nextConfig)
    expect(ensemble.getState()).toEqual(new PrototypeNoveltyEnsemble(nextConfig).getState())
  })

  it('tolerates malformed ensemble states and resets only invalid children', () => {
    const ensemble = new PrototypeNoveltyEnsemble(ENSEMBLE)
    ensemble.setState({ config: { scales: [] }, channels: [] } as never)
    expect(ensemble.getState()).toEqual(new PrototypeNoveltyEnsemble(ENSEMBLE).getState())

    const valid = new PrototypeNoveltyEnsemble(ENSEMBLE)
    for (let i = 0; i < 30; i++) valid.update(i % 5)
    const stored = valid.getState()
    const malformed = new PrototypeNoveltyEnsemble(ENSEMBLE)
    malformed.setState({
      config: stored.config,
      channels: [
        { ...stored.channels[0]!, config: { ...SMALL, step: 0 } } as never,
        null as never,
      ],
    } as never)
    const state = malformed.getState()
    expect(state.channels[0]!.i).toBe(1)
    expect(state.channels[1]!.i).toBe(1)

    const partial = new PrototypeNoveltyEnsemble(ENSEMBLE)
    for (let i = 0; i < 30; i++) partial.update(i % 5)
    const partialStored = partial.getState()
    const restored = new PrototypeNoveltyEnsemble(ENSEMBLE)
    restored.setState({ config: partialStored.config, channels: [partialStored.channels[0]!] })
    expect(restored.getState().channels[0]!.i).toBe(partialStored.channels[0]!.i)
    expect(restored.getState().channels[1]!.i).toBe(1)
    expect(restored.update(3)).toBeGreaterThanOrEqual(0)

    const reset = new PrototypeNoveltyEnsemble(ENSEMBLE)
    for (let i = 0; i < 20; i++) reset.update(i)
    reset.reset()
    expect(reset.getState()).toEqual(new PrototypeNoveltyEnsemble(ENSEMBLE).getState())
  })
})
