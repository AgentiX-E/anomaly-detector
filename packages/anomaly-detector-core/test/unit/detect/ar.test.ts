/**
 * Causal differenced AR residual channel — configuration validation,
 * causality, predictability ratio semantics, RLS numerical fallbacks,
 * state round-trip, and malformed snapshot tolerance.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_AR_CONFIG,
  DEFAULT_AR_VIEW_CONFIG,
  ArResidualChannel,
  normalizeArConfig,
  normalizeArViewConfig,
} from '../../../src/detect/ar.js'
import {
  DEFAULT_AR_CONFIG as EXPORTED_DEFAULT_CONFIG,
  DEFAULT_AR_VIEW_CONFIG as EXPORTED_DEFAULT_VIEW,
  ArResidualChannel as ExportedChannel,
  normalizeArConfig as exportedNormalizeConfig,
  normalizeArViewConfig as exportedNormalizeView,
} from '../../../src/detect/index.js'
import { RobustResidualDetector, saturateZ } from '../../../src/detect/robust.js'

const SMALL = {
  order: 2,
  scaleWindow: 8,
  minHistory: 4,
  forgettingFactor: 0.98,
  ridge: 0.05,
}

function series(count: number): number[] {
  const out: number[] = []
  for (let i = 0; i < count; i++) {
    let value = Math.sin(i / 5) * 4 + Math.cos(i / 11) * 1.5
    if (i >= 80 && i < 96) value += 6
    out.push(value)
  }
  return out
}

describe('normalizeArConfig', () => {
  it('returns fresh defaults for empty, undefined and null input', () => {
    expect(normalizeArConfig()).toEqual(DEFAULT_AR_CONFIG)
    expect(normalizeArConfig(null)).toEqual(DEFAULT_AR_CONFIG)
    expect(normalizeArConfig({})).toEqual(DEFAULT_AR_CONFIG)
    const copy = normalizeArConfig()
    expect(copy).not.toBe(DEFAULT_AR_CONFIG)
    expect(EXPORTED_DEFAULT_CONFIG).toEqual(DEFAULT_AR_CONFIG)
    expect(EXPORTED_DEFAULT_VIEW).toEqual(DEFAULT_AR_VIEW_CONFIG)
    expect(exportedNormalizeConfig({})).toEqual(DEFAULT_AR_CONFIG)
    expect(exportedNormalizeView({})).toEqual(DEFAULT_AR_VIEW_CONFIG)
  })

  it('merges partial overrides and accepts boundary values', () => {
    expect(normalizeArConfig({ order: 1 })).toEqual({ ...DEFAULT_AR_CONFIG, order: 1 })
    expect(normalizeArConfig({ order: 64 })).toEqual({ ...DEFAULT_AR_CONFIG, order: 64 })
    expect(normalizeArConfig({ forgettingFactor: 1 })).toEqual({
      ...DEFAULT_AR_CONFIG,
      forgettingFactor: 1,
    })
    expect(normalizeArConfig({ forgettingFactor: Number.MIN_VALUE })).toEqual({
      ...DEFAULT_AR_CONFIG,
      forgettingFactor: Number.MIN_VALUE,
    })
    expect(normalizeArConfig({ scaleWindow: 8 })).toEqual({
      ...DEFAULT_AR_CONFIG,
      scaleWindow: 8,
    })
    expect(normalizeArConfig({ minHistory: 1 })).toEqual({
      ...DEFAULT_AR_CONFIG,
      minHistory: 1,
    })
    expect(normalizeArConfig({ ridge: 1e-9 })).toEqual({
      ...DEFAULT_AR_CONFIG,
      ridge: 1e-9,
    })
  })

  it('rejects invalid order, forgetting factor, window, history and ridge', () => {
    expect(() => normalizeArConfig({ order: 0 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ order: 2.5 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ order: 65 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ order: '8' as unknown as number })).toThrow(RangeError)
    expect(() => normalizeArConfig({ forgettingFactor: 0 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ forgettingFactor: 1.01 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ forgettingFactor: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeArConfig({ forgettingFactor: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    )
    expect(() => normalizeArConfig({ forgettingFactor: '1' as unknown as number })).toThrow(
      RangeError,
    )
    expect(() => normalizeArConfig({ scaleWindow: 7 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ scaleWindow: 8.5 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ minHistory: 0 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ minHistory: 1.5 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ ridge: 0 })).toThrow(RangeError)
    expect(() => normalizeArConfig({ ridge: 0.5 })).not.toThrow()
    expect(() => normalizeArConfig({ ridge: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeArConfig({ ridge: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeArConfig({ ridge: '0.1' as unknown as number })).toThrow(RangeError)
  })
})

describe('normalizeArViewConfig', () => {
  it('returns fresh defaults and merges partial overrides', () => {
    const copy = normalizeArViewConfig()
    expect(copy).toEqual(DEFAULT_AR_VIEW_CONFIG)
    expect(copy).not.toBe(DEFAULT_AR_VIEW_CONFIG)
    expect(normalizeArViewConfig(null)).toEqual(DEFAULT_AR_VIEW_CONFIG)
    expect(normalizeArViewConfig({})).toEqual(DEFAULT_AR_VIEW_CONFIG)
    expect(normalizeArViewConfig({ margin: 0, scale: 0, clip: 0.5 })).toEqual({
      margin: 0,
      scale: 0,
      clip: 0.5,
    })
  })

  it('rejects invalid margin, scale and clip', () => {
    expect(() => normalizeArViewConfig({ margin: -1 })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ margin: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ margin: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ margin: '0.4' as unknown as number })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ scale: -0.1 })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ scale: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ scale: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ scale: '0.5' as unknown as number })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ clip: 0 })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ clip: -1 })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ clip: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ clip: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeArViewConfig({ clip: '4' as unknown as number })).toThrow(RangeError)
  })
})

describe('ArResidualChannel', () => {
  it('is exported from the detect barrel and returns cloned configuration', () => {
    expect(ExportedChannel).toBe(ArResidualChannel)
    const channel = new ArResidualChannel(SMALL)
    const config = channel.getConfig()
    expect(config).toEqual(normalizeArConfig(SMALL))
    config.order = 99
    expect(channel.getConfig().order).toBe(SMALL.order)
  })

  it('emits zero evidence during warmup and finite bounded signals afterwards', () => {
    const channel = new ArResidualChannel(SMALL)
    const values = series(160)
    let maxZ = 0
    let maxQuality = 0
    for (let i = 0; i < values.length; i++) {
      const signal = channel.update(values[i]!)
      expect(Number.isFinite(signal.z)).toBe(true)
      expect(signal.z).toBeGreaterThanOrEqual(0)
      expect(signal.z).toBeLessThanOrEqual(1e6)
      expect(signal.quality).toBeGreaterThanOrEqual(0)
      expect(signal.quality).toBeLessThanOrEqual(1)
      if (i < SMALL.order) expect(signal).toEqual({ z: 0, quality: 0 })
      maxZ = Math.max(maxZ, signal.z)
      maxQuality = Math.max(maxQuality, signal.quality)
    }
    expect(maxZ).toBeGreaterThan(0)
    expect(maxQuality).toBeGreaterThan(0)
    expect(channel.quality).toBeGreaterThanOrEqual(0)
  })

  it('returns the held emission for non-finite inputs without mutating state', () => {
    const channel = new ArResidualChannel(SMALL)
    for (const value of series(40)) channel.update(value)
    const before = channel.getState()
    const held = { z: before.lastZ, quality: before.lastQuality }
    expect(channel.update(Number.NaN)).toEqual(held)
    expect(channel.update(Number.POSITIVE_INFINITY)).toEqual(held)
    expect(channel.update(Number.NEGATIVE_INFINITY)).toEqual(held)
    expect(channel.getState()).toEqual(before)
  })

  it('handles non-finite first differences after extreme finite values', () => {
    const channel = new ArResidualChannel(SMALL)
    channel.update(1e308)
    const extreme = channel.update(-1e308)
    expect(extreme).toEqual({ z: 0, quality: 0 })
    const state = channel.getState()
    expect(state.count).toBe(2)
    expect(state.lastValue).toBe(-1e308)
    // Subsequent finite updates continue without corrupting the state.
    expect(() => channel.update(0)).not.toThrow()
    expect(channel.update(1)).toEqual({ z: 0, quality: 0 })
  })

  it('keeps constant series at zero z-score and zero predictability', () => {
    const channel = new ArResidualChannel({ ...SMALL, minHistory: 1 })
    let sawZeroDeviation = false
    for (let i = 0; i < 40; i++) {
      const signal = channel.update(5)
      expect(Number.isFinite(signal.z)).toBe(true)
      expect(signal.quality).toBe(0)
      if (signal.z === 0 && i >= SMALL.order) sawZeroDeviation = true
    }
    expect(sawZeroDeviation).toBe(true)
    expect(channel.getState().lastZ).toBe(0)
  })

  it('covers minimum-history boundaries for scale and quality', () => {
    const early = new ArResidualChannel({ ...SMALL, minHistory: 2, scaleWindow: 8 })
    const signals = series(30).map((v) => early.update(v))
    expect(signals.some((s) => s.quality > 0)).toBe(true)
    const tiny = new ArResidualChannel({ ...SMALL, minHistory: 1, order: 1, scaleWindow: 8 })
    for (const v of series(30)) {
      const s = tiny.update(v)
      expect(s.z).toBeGreaterThanOrEqual(0)
    }
  })

  it('is strictly causal: changing future observations never affects past outputs', () => {
    const prefix = series(60)
    const a = new ArResidualChannel(SMALL)
    const b = new ArResidualChannel(SMALL)
    const outA: Array<{ z: number; quality: number }> = []
    const outB: Array<{ z: number; quality: number }> = []
    for (const value of prefix) {
      outA.push(a.update(value))
      outB.push(b.update(value))
    }
    for (let i = 0; i < 40; i++) outA.push(a.update(100 + i * 7))
    for (let i = 0; i < 40; i++) outB.push(b.update(-50 + Math.sin(i)))
    expect(outB.slice(0, prefix.length)).toEqual(outA.slice(0, prefix.length))
    expect(outA.slice(prefix.length)).not.toEqual(outB.slice(prefix.length))
  })

  it('is deterministic and reset restores identical future emissions', () => {
    const a = new ArResidualChannel(SMALL)
    const b = new ArResidualChannel(SMALL)
    const values = series(120)
    for (const value of values) expect(b.update(value)).toEqual(a.update(value))
    const fresh = new ArResidualChannel(SMALL)
    const baseline = values.slice(0, 60).map((v) => fresh.update(v))
    a.reset()
    const afterReset = values.slice(0, 60).map((v) => a.update(v))
    expect(afterReset).toEqual(baseline)
  })

  it('round-trips state and reproduces future emissions exactly', () => {
    const channel = new ArResidualChannel(SMALL)
    const values = series(160)
    for (let i = 0; i < 90; i++) channel.update(values[i]!)
    const state = channel.getState()
    expect(state.config).toEqual(normalizeArConfig(SMALL))
    expect(state.theta).toHaveLength(SMALL.order + 1)
    expect(state.covariance).toHaveLength((SMALL.order + 1) ** 2)
    expect(state.lags.length).toBeLessThanOrEqual(SMALL.order)
    expect(state.residuals.length).toBe(state.targets.length)
    expect(state.residuals.length).toBeLessThanOrEqual(SMALL.scaleWindow)

    const restored = new ArResidualChannel(SMALL)
    restored.setState(state)
    expect(restored.getConfig()).toEqual(SMALL)
    const roundTripped = restored.getState()
    expect(roundTripped.count).toBe(state.count)
    expect(roundTripped.lastValue).toBe(state.lastValue)
    expect(roundTripped.lags).toEqual(state.lags)
    expect(roundTripped.theta).toEqual(state.theta)
    expect(roundTripped.covariance).toEqual(state.covariance)
    expect(roundTripped.residuals).toEqual(state.residuals)
    expect(roundTripped.targets).toEqual(state.targets)
    expect(roundTripped.lastZ).toBe(state.lastZ)
    expect(roundTripped.lastQuality).toBe(state.lastQuality)

    for (let i = 90; i < values.length; i++) {
      const a = channel.update(values[i]!)
      const b = restored.update(values[i]!)
      expect(b.z).toBeCloseTo(a.z, 9)
      expect(b.quality).toBeCloseTo(a.quality, 9)
    }
  })

  it('round-trips full windows after overflow', () => {
    const config = { ...SMALL, order: 3, scaleWindow: 8 }
    const channel = new ArResidualChannel(config)
    const values = series(120)
    for (const value of values) channel.update(value)
    const state = channel.getState()
    expect(state.residuals).toHaveLength(8)
    expect(state.targets).toHaveLength(8)
    expect(state.lags).toHaveLength(3)
    const restored = new ArResidualChannel(config)
    restored.setState(state)
    expect(restored.getState().residuals).toEqual(state.residuals)
    expect(restored.getState().targets).toEqual(state.targets)
    for (let i = 0; i < 20; i++) {
      const next = Math.sin(i) * 3 + i
      const a = channel.update(next)
      const b = restored.update(next)
      expect(b.z).toBeCloseTo(a.z, 9)
      expect(b.quality).toBeCloseTo(a.quality, 9)
    }
  })

  it('tolerates null, malformed and legacy state snapshots', () => {
    const channel = new ArResidualChannel(SMALL)
    for (const v of series(30)) channel.update(v)
    const cleanState = channel.getState()

    channel.setState(null as never)
    expect(channel.getState().count).toBe(0)
    channel.setState(undefined as never)
    expect(channel.getState().count).toBe(0)
    channel.setState('bad' as never)
    expect(channel.getState().count).toBe(0)

    // Invalid config falls back to reset.
    channel.setState({ ...cleanState, config: { ...cleanState.config, order: 0 } as never })
    expect(channel.getState().count).toBe(0)

    // Invalid count, lastValue, lags and model fields are sanitized.
    channel.setState({
      ...cleanState,
      count: -5,
      lastValue: 'x' as never,
      lags: [1, Number.NaN, 2, 3, Number.POSITIVE_INFINITY],
      theta: [Number.NaN],
      covariance: [1, 2, 3],
    } as never)
    const sanitized = channel.getState()
    expect(sanitized.count).toBe(0)
    expect(sanitized.lastValue).toBeNull()
    expect(sanitized.lags).toEqual([1, 2, 3].slice(-SMALL.order))
    expect(sanitized.theta.every((v) => v === 0)).toBe(true)
    expect(
      sanitized.covariance.every(
        (v, i) => v === (i % (SMALL.order + 2) === 0 ? SMALL.ridge : 0),
      ),
    ).toBe(true)

    // Non-integer count and non-array lags/residuals/targets are ignored.
    channel.setState({
      ...cleanState,
      count: 1.5,
      lags: 'oops' as never,
      residuals: 'no' as never,
      targets: null as never,
    } as never)
    expect(channel.getState().count).toBe(0)
    expect(channel.getState().residuals).toEqual([])

    // NaN entries inside residual/target arrays are filtered before alignment.
    channel.setState({
      ...cleanState,
      residuals: [1, Number.NaN, 2, 3],
      targets: [10, 20, Number.POSITIVE_INFINITY, 30],
    } as never)
    const filtered = channel.getState()
    expect(filtered.residuals).toEqual([1, 2, 3])
    expect(filtered.targets).toEqual([10, 20, 30])

    // Last z and quality are clamped into their valid ranges.
    channel.setState({
      ...cleanState,
      lastZ: -3,
      lastQuality: Number.NaN,
    } as never)
    expect(channel.getState().lastZ).toBe(0)
    expect(channel.getState().lastQuality).toBe(0)
    channel.setState({
      ...cleanState,
      lastZ: 5e9,
      lastQuality: 2,
    } as never)
    expect(channel.getState().lastZ).toBe(1e6)
    expect(channel.getState().lastQuality).toBe(1)
    channel.setState({
      ...cleanState,
      lastZ: Number.NaN,
      lastQuality: Number.NaN,
    } as never)
    expect(channel.getState().lastZ).toBe(0)
    expect(channel.getState().lastQuality).toBe(0)
    channel.setState({
      ...cleanState,
      lastZ: Number.POSITIVE_INFINITY,
      lastQuality: 0.4,
    } as never)
    expect(channel.getState().lastZ).toBe(0)
    expect(channel.getState().lastQuality).toBeCloseTo(0.4, 12)

    // Missing config falls back to the channel's current configuration.
    channel.setState({ count: 3 } as never)
    expect(channel.getState().count).toBe(3)
    expect(channel.getConfig()).toEqual(normalizeArConfig(SMALL))

    // Correctly sized model vectors containing non-finite entries are rejected.
    channel.setState({
      ...cleanState,
      theta: [0, Number.NaN, 0],
      covariance: [0, 0, 0, 0, 0, 0, 0, 0, 0],
    } as never)
    expect(channel.getState().theta.every((v) => v === 0)).toBe(true)
    channel.setState({
      ...cleanState,
      theta: [0, 0, 0],
      covariance: [0, 0, 0, 0, Number.POSITIVE_INFINITY, 0, 0, 0, 0],
    } as never)
    const rejected = channel.getState()
    expect(rejected.covariance.every((v, i) => v === (i % 4 === 0 ? SMALL.ridge : 0))).toBe(true)
  })

  it('recovers from a non-finite prediction by resetting the model', () => {
    const channel = new ArResidualChannel({ ...SMALL, order: 1, minHistory: 1, scaleWindow: 8 })
    // Seed a valid snapshot with catastrophic coefficients so prediction overflows.
    const base = new ArResidualChannel({ ...SMALL, order: 1, minHistory: 1, scaleWindow: 8 })
    for (const v of [0, 1, 2, 3]) base.update(v)
    const state = base.getState()
    state.theta = [1e308, 1e308]
    state.covariance = [0.01, 0, 0, 0.01]
    state.lags = [1e308]
    state.lastValue = 0
    state.count = 8
    channel.setState(state)
    const signal = channel.update(-1e308)
    expect(Number.isFinite(signal.z)).toBe(true)
    expect(Number.isFinite(signal.quality)).toBe(true)
    // The prediction overflow resets theta while preserving finite windows.
    const next = channel.update(0)
    expect(Number.isFinite(next.z)).toBe(true)
  })

  it('recovers from overflowing RLS updates', () => {
    const channel = new ArResidualChannel({
      ...SMALL,
      order: 2,
      minHistory: 1,
      scaleWindow: 8,
      forgettingFactor: Number.MIN_VALUE,
    })
    const outputs = series(40).map((v) => channel.update(v))
    expect(outputs.every((s) => Number.isFinite(s.z) && Number.isFinite(s.quality))).toBe(true)
  })

  it('recovers when updated coefficients overflow', () => {
    const config = { order: 2, minHistory: 1, scaleWindow: 8, forgettingFactor: 1, ridge: 0.01 }
    const channel = new ArResidualChannel(config)
    channel.setState({
      config,
      count: 4,
      lastValue: 0,
      lags: [0.1, 0],
      theta: [0, 1.7e308, 0],
      covariance: [1e-300, 0, 0, 0, 1e10, 0, 0, 0, 1],
      residuals: [0, 0, 0, 0],
      targets: [0, 0, 0, 0],
      lastZ: 0,
      lastQuality: 0,
    })
    const signal = channel.update(1.79e308)
    expect(Number.isFinite(signal.z)).toBe(true)
    expect(Number.isFinite(signal.quality)).toBe(true)
    expect(channel.getState().theta.every((v) => Number.isFinite(v))).toBe(true)
  })

  it('recovers when the RLS denominator collapses', () => {
    const channel = new ArResidualChannel({
      order: 1,
      minHistory: 1,
      scaleWindow: 8,
      forgettingFactor: 1e-300,
      ridge: 1e-300,
    })
    const outputs = series(30).map((v) => channel.update(v))
    expect(outputs.every((s) => Number.isFinite(s.z) && Number.isFinite(s.quality))).toBe(true)
    expect(channel.getConfig().ridge).toBe(1e-300)
  })

  it('rejects malformed state without leaking previous contents', () => {
    const channel = new ArResidualChannel(SMALL)
    for (const v of series(40)) channel.update(v)
    channel.setState({ config: { ...SMALL, ridge: -1 } as never })
    const state = channel.getState()
    expect(state.count).toBe(0)
    expect(state.residuals).toEqual([])
    expect(state.theta.every((v) => v === 0)).toBe(true)
  })
})

describe('predictability-gated AR view in RobustResidualDetector', () => {
  const baseConfig = {
    windowSize: 64,
    minHistory: 1,
    seasonalPeriod: 0,
    knnView: { scale: 0 },
    polyView: { scale: 0 },
    regimeView: { scale: 0 },
    sustainView: { window: 1 },
    ar: { ...SMALL, order: 2, scaleWindow: 8, minHistory: 4 },
  }

  it('exposes defaults in state and validates constructor overrides', () => {
    const defaults = new RobustResidualDetector()
    const config = defaults.getState().config
    expect(config.ar).toEqual(DEFAULT_AR_CONFIG)
    expect(config.arView).toEqual(DEFAULT_AR_VIEW_CONFIG)
    expect(() => new RobustResidualDetector({ ar: { order: 0 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ arView: { clip: 0 } })).toThrow(RangeError)
    const custom = new RobustResidualDetector({ arView: { margin: 0.2, scale: 0.7, clip: 3 } })
    expect(custom.getState().config.arView).toEqual({ margin: 0.2, scale: 0.7, clip: 3 })
  })

  it('applies the quality-scaled relative gate on top of the sustained score', () => {
    const values = series(160)
    const view = { margin: 0.4, scale: 0.5, clip: 4 }
    const reference = new RobustResidualDetector({
      ...baseConfig,
      arView: { scale: 0 },
    })
    const gated = new RobustResidualDetector({
      ...baseConfig,
      arView: view,
    })
    let active = 0
    let inactive = 0
    let observedQuality = 0
    for (const value of values) {
      const base = reference.update(value, 0)
      const sig = gated.update(value, 0)
      expect(sig.arZ).toBeGreaterThanOrEqual(0)
      expect(sig.arQuality).toBeGreaterThanOrEqual(0)
      expect(sig.arQuality).toBeLessThanOrEqual(1)
      observedQuality = Math.max(observedQuality, sig.arQuality)
      const arLog = Math.min(Math.log1p(sig.arZ), view.clip)
      const expected = Math.max(
        base.score,
        (1 - view.margin * sig.arQuality) * base.score + view.scale * sig.arQuality * arLog,
      )
      expect(sig.score).toBeCloseTo(expected, 10)
      if (expected > base.score + 1e-9) active += 1
      else if (Math.abs(expected - base.score) <= 1e-9) inactive += 1
    }
    expect(observedQuality).toBeGreaterThan(0)
    expect(active).toBeGreaterThan(0)
    expect(inactive).toBeGreaterThan(0)
  })

  it('leaves the score unchanged for constant series and when scale is zero', () => {
    const reference = new RobustResidualDetector({ ...baseConfig, arView: { scale: 0 } })
    const gated = new RobustResidualDetector({ ...baseConfig })
    for (let i = 0; i < 40; i++) {
      const value = 5
      const base = reference.update(value, 0)
      const sig = gated.update(value, 0)
      expect(sig.arQuality).toBe(0)
      expect(sig.score).toBeCloseTo(base.score, 12)
      expect(sig.score).toBe(0)
    }
  })

  it('round-trips AR state and tolerates legacy snapshots without AR state', () => {
    const config = {
      ...baseConfig,
      knn: {
        scales: [{ windowLength: 12, stride: 2, librarySize: 8 }],
        librarySize: 16,
        neighbors: 2,
        distanceWindow: 64,
        minHistory: 4,
      },
      arView: { margin: 0.4, scale: 0.5, clip: 4 },
    }
    const det = new RobustResidualDetector(config as never)
    const values = series(160)
    for (let i = 0; i < 100; i++) det.update(values[i]!, 0)
    const state = det.getState()
    expect(state.ar).toBeDefined()
    expect(state.ar!.count).toBeGreaterThan(0)

    const restored = new RobustResidualDetector(config as never)
    restored.setState(state)
    expect(restored.getState().ar).toEqual(state.ar)

    const legacyState = { ...state }
    delete legacyState.ar
    const legacy = new RobustResidualDetector(config as never)
    legacy.setState(legacyState)
    expect(legacy.getState().ar!.count).toBe(0)
    expect(legacy.getState().ar!.residuals).toEqual([])

    for (let i = 100; i < values.length; i++) {
      const a = det.update(values[i]!, 0)
      const b = restored.update(values[i]!, 0)
      expect(b.score).toBeCloseTo(a.score, 12)
      expect(b.arZ).toBeCloseTo(a.arZ, 12)
      expect(b.arQuality).toBeCloseTo(a.arQuality, 12)
    }
  })

  it('returns neutral AR fields for non-finite observations', () => {
    const det = new RobustResidualDetector()
    for (const value of series(50)) det.update(value, 0)
    const held = det.update(Number.NaN, 0)
    expect(held.arZ).toBe(0)
    expect(held.arQuality).toBe(0)
    expect(held.score).toBe(0)
  })

  it('resets AR history alongside other channels', () => {
    const det = new RobustResidualDetector()
    const values = series(120)
    for (const value of values) det.update(value, 0)
    det.reset()
    const fresh = new RobustResidualDetector()
    for (const value of values.slice(0, 60)) {
      const a = det.update(value, 0)
      const b = fresh.update(value, 0)
      expect(a.score).toBeCloseTo(b.score, 12)
      expect(a.arQuality).toBeCloseTo(b.arQuality, 12)
    }
  })
})

describe('AR view math helpers used by the gate', () => {
  it('clips log residual evidence with saturateZ-compatible inputs', () => {
    expect(saturateZ(0)).toBe(0)
    expect(Math.min(Math.log1p(0), 4)).toBe(0)
  })
})
