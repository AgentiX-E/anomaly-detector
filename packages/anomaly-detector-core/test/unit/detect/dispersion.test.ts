/**
 * Causal dispersion-collapse channel — configuration validation, anchored
 * detection, warmup/early-anchor behaviour, state round-trip and malformed
 * snapshot tolerance.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_DISPERSION_CONFIG,
  DispersionShiftChannel,
  normalizeDispersionConfig,
  robustAnchor,
} from '../../../src/detect/dispersion.js'
import {
  DEFAULT_DISPERSION_CONFIG as EXPORTED_DEFAULT,
  DispersionShiftChannel as ExportedChannel,
  normalizeDispersionConfig as exportedNormalize,
} from '../../../src/detect/index.js'

/** Deterministic ALTERNATING signal with period-4 structure. */
function varying(count: number, amplitude = 10): number[] {
  const out: number[] = []
  for (let i = 0; i < count; i++) out.push(amplitude * Math.sin(i / 3))
  return out
}

describe('dispersion shift channel', () => {
  it('falls back from a degenerate MAD to the IQR scale and keeps it finite', () => {
    const anchor = robustAnchor([0, 0, 0, 0, 0, 1, 1, 1, 1])
    expect(anchor.center).toBe(0)
    expect(anchor.scale).toBeCloseTo(1 / 1.349, 12)
    const dominated = robustAnchor([0, 0, 0, 0, 0, 0, 0, 0, 0])
    expect(dominated).toEqual({ center: 0, scale: 1 })
    const sparse = robustAnchor([0, 0, 0, 0, 0, 0, 0, 1e-10])
    expect(sparse.center).toBe(0)
    expect(sparse.scale).toBe(0.05)
  })

  it('exports the default configuration through the detect entry point', () => {
    expect(EXPORTED_DEFAULT).toEqual(DEFAULT_DISPERSION_CONFIG)
    expect(EXPORTED_DEFAULT).toEqual({ warmupSize: 1024, windowLength: 32, minDeviation: 1.7 })
    expect(exportedNormalize({})).toEqual(DEFAULT_DISPERSION_CONFIG)
    expect(ExportedChannel).toBe(DispersionShiftChannel)
  })

  it('normalizes partial configurations and rejects malformed values', () => {
    expect(normalizeDispersionConfig()).toEqual(DEFAULT_DISPERSION_CONFIG)
    expect(normalizeDispersionConfig(null)).toEqual(DEFAULT_DISPERSION_CONFIG)
    expect(normalizeDispersionConfig({ warmupSize: 64, windowLength: 8 })).toEqual({
      warmupSize: 64,
      windowLength: 8,
      minDeviation: 1.7,
    })
    expect(normalizeDispersionConfig({ warmupSize: 64, minDeviation: 0.5 })).toEqual({
      warmupSize: 64,
      windowLength: DEFAULT_DISPERSION_CONFIG.windowLength,
      minDeviation: 0.5,
    })
    expect(normalizeDispersionConfig({ windowLength: 8 })).toEqual({
      warmupSize: DEFAULT_DISPERSION_CONFIG.warmupSize,
      windowLength: 8,
      minDeviation: 1.7,
    })
  })

  it('validates numeric ranges', () => {
    expect(() => normalizeDispersionConfig({ warmupSize: 7 })).toThrow(RangeError)
    expect(() => normalizeDispersionConfig({ warmupSize: 10.5 })).toThrow(RangeError)
    expect(() => normalizeDispersionConfig({ windowLength: 3 })).toThrow(RangeError)
    expect(() => normalizeDispersionConfig({ windowLength: 4.5 })).toThrow(RangeError)
    expect(() => normalizeDispersionConfig({ warmupSize: 8, windowLength: 9 })).toThrow(
      RangeError,
    )
    expect(() => normalizeDispersionConfig({ minDeviation: -1 })).toThrow(RangeError)
    expect(() => normalizeDispersionConfig({ minDeviation: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeDispersionConfig({ minDeviation: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    )
  })

  it('returns a defensive configuration copy', () => {
    const channel = new DispersionShiftChannel({ warmupSize: 64, windowLength: 8 })
    const config = channel.getConfig()
    expect(config).toEqual({ warmupSize: 64, windowLength: 8, minDeviation: 1.7 })
    config.warmupSize = 999
    expect(channel.getConfig().warmupSize).toBe(64)
  })

  it('stays silent during warmup and detects a sustained collapse afterwards', () => {
    const channel = new DispersionShiftChannel({ warmupSize: 64, windowLength: 8 })
    const pre = varying(80)
    let warmupMax = 0
    for (let i = 0; i < 32; i++) warmupMax = Math.max(warmupMax, channel.update(pre[i]!))
    expect(warmupMax).toBe(0)
    for (let i = 32; i < 80; i++) channel.update(pre[i]!)
    let collapsed = 0
    for (let i = 0; i < 40; i++) collapsed = Math.max(collapsed, channel.update(5))
    expect(collapsed).toBeGreaterThan(5)
    expect(collapsed).toBeLessThanOrEqual(1e6)
  })

  it('detects early collapses with the provisional half-warmup anchor', () => {
    const channel = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    let z = 0
    // 36 varying samples fill the provisional anchor (frozen at count 32),
    // then a constant run collapses the trailing dispersion before warmup ends.
    for (const value of varying(36)) channel.update(value)
    for (let i = 0; i < 8; i++) z = Math.max(z, channel.update(1))
    expect(z).toBeGreaterThan(0.5)
  })

  it('is one-sided: dispersion expansion does not emit evidence', () => {
    const channel = new DispersionShiftChannel({ warmupSize: 64, windowLength: 8 })
    for (const value of varying(80, 1)) channel.update(value)
    let expanded = 0
    for (let i = 0; i < 32; i++) {
      expanded = Math.max(expanded, channel.update(i % 2 === 0 ? 100 : -100))
    }
    expect(expanded).toBe(0)
  })

  it('stays silent on a constant series and with too few warmup values', () => {
    const flat = new DispersionShiftChannel({ warmupSize: 64, windowLength: 8 })
    for (let i = 0; i < 120; i++) expect(flat.update(7)).toBe(0)
    const tiny = new DispersionShiftChannel({ warmupSize: 8, windowLength: 4 })
    for (let i = 0; i < 40; i++) expect(tiny.update(i)).toBe(0)
  })

  it('holds the last score on non-finite input without mutating state', () => {
    const channel = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    for (const value of varying(70)) channel.update(value)
    let peak = 0
    for (let i = 0; i < 20; i++) peak = Math.max(peak, channel.update(1))
    expect(peak).toBeGreaterThan(0)
    const before = JSON.stringify(channel.getState())
    expect(channel.update(Number.NaN)).toBe(peak)
    expect(channel.update(Number.POSITIVE_INFINITY)).toBe(peak)
    expect(JSON.stringify(channel.getState())).toBe(before)
  })

  it('round-trips state exactly and resets cleanly', () => {
    const source = new DispersionShiftChannel({ warmupSize: 64, windowLength: 8 })
    for (const value of varying(80)) source.update(value)
    const mid = source.getState()
    const clone = new DispersionShiftChannel()
    clone.setState(mid)
    expect(clone.getConfig()).toEqual({ warmupSize: 64, windowLength: 8, minDeviation: 1.7 })
    expect(clone.getState()).toEqual(mid)
    for (let i = 0; i < 30; i++) {
      expect(clone.update(2)).toBe(source.update(2))
    }
    const after = source.getState()
    const restored = new DispersionShiftChannel()
    restored.setState(after)
    expect(restored.getState().window).toEqual(after.window)
    expect(restored.getState().anchorReady).toBe(true)
    restored.reset()
    expect(restored.getState()).toMatchObject({
      count: 0,
      window: [],
      warmupLogStds: [],
      anchorReady: false,
      anchorCenter: 0,
      anchorScale: 0,
      lastZ: 0,
    })
  })

  it('round-trips mid-warmup provisional-anchor state', () => {
    const source = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    let z = 0
    for (let i = 0; i < 36; i++) source.update(Math.sin(i / 2) * 5)
    for (let i = 0; i < 4; i++) z = Math.max(z, source.update(1))
    expect(z).toBeGreaterThan(0)
    const state = source.getState()
    expect(state.anchorReady).toBe(false)
    const restored = new DispersionShiftChannel()
    restored.setState(state)
    for (let i = 0; i < 12; i++) expect(restored.update(1)).toBe(source.update(1))
    for (const value of varying(20)) expect(restored.update(value)).toBe(source.update(value))
  })

  it('tolerates missing, malformed and out-of-range snapshots', () => {
    const channel = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    channel.setState(null)
    expect(channel.getState().count).toBe(0)
    channel.setState(undefined)
    expect(channel.getState().count).toBe(0)
    channel.setState({ config: { warmupSize: 1, windowLength: 9 } } as never)
    expect(channel.getConfig()).toEqual({ warmupSize: 64, windowLength: 4, minDeviation: 1.7 })
    channel.setState({ count: 2, window: 'bad' } as never)
    expect(channel.getConfig()).toEqual({ warmupSize: 64, windowLength: 4, minDeviation: 1.7 })
    expect(channel.getState().window).toEqual([])
    channel.setState({
      config: { warmupSize: 32, windowLength: 4 },
      count: 10,
      window: [1, Number.NaN, 3],
      warmupLogStds: [0, 'bad', 1, null] as never,
      anchorReady: true,
      anchorCenter: Number.NaN,
      anchorScale: -1,
      lastZ: 1e9,
    } as never)
    let state = channel.getState()
    expect(state.window).toEqual([])
    expect(state.warmupLogStds).toEqual([])
    expect(state.anchorCenter).toBe(0)
    expect(state.anchorScale).toBe(0)
    expect(state.lastZ).toBe(1e6)
    channel.setState({
      config: { warmupSize: 32, windowLength: 4 },
      count: 2,
      window: [1, 2, 3, 4, 5, 6],
      warmupLogStds: new Array(10).fill(0.5),
      anchorReady: false,
      lastZ: Number.NaN,
    } as never)
    state = channel.getState()
    expect(state.window).toEqual([3, 4, 5, 6])
    expect(state.count).toBe(4)
    expect(state.lastZ).toBe(0)
    expect(state.warmupLogStds).toHaveLength(10)
  })

  it('reports the recent raw-window standard deviation', () => {
    const channel = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    expect(channel.recentStdDev()).toBe(0)
    channel.update(1)
    channel.update(2)
    channel.update(3)
    // Ring not yet full: no standard deviation reported.
    expect(channel.recentStdDev()).toBe(0)
    channel.update(4)
    // Population standard deviation of [1, 2, 3, 4] is sqrt(1.25).
    expect(channel.recentStdDev()).toBeCloseTo(Math.sqrt(1.25), 12)
    const held = channel.recentStdDev()
    channel.update(Number.NaN)
    channel.update(Number.POSITIVE_INFINITY)
    expect(channel.recentStdDev()).toBe(held)
    channel.update(10)
    // Window is now [2, 3, 4, 10].
    const expected = (() => {
      const values = [2, 3, 4, 10]
      const mean = values.reduce((s, v) => s + v, 0) / values.length
      const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / values.length
      return Math.sqrt(variance)
    })()
    expect(channel.recentStdDev()).toBeCloseTo(expected, 12)
    channel.reset()
    expect(channel.recentStdDev()).toBe(0)
  })

  it('restores the recent standard deviation from full window snapshots only', () => {
    const source = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    for (const value of [1, 2, 3, 4]) source.update(value)
    const restored = new DispersionShiftChannel()
    restored.setState(source.getState())
    expect(restored.recentStdDev()).toBeCloseTo(Math.sqrt(1.25), 12)

    const partial = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    partial.setState({
      config: { warmupSize: 64, windowLength: 4 },
      count: 2,
      window: [1, 2],
      warmupLogStds: [],
      anchorReady: false,
    })
    expect(partial.recentStdDev()).toBe(0)

    const malformed = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    malformed.setState({
      config: { warmupSize: 64, windowLength: 4 },
      window: [1, Number.NaN, 3, 4],
    } as never)
    expect(malformed.recentStdDev()).toBe(0)
  })

  it('recovers early and full anchors from partial snapshots', () => {
    const early = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    early.setState({
      config: { warmupSize: 64, windowLength: 4 },
      count: 33,
      window: [1, 1, 1, 1],
      warmupLogStds: new Array(30).fill(0.5),
      anchorReady: false,
    })
    expect(early.update(1)).toBeGreaterThan(0)

    const shortEarly = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    shortEarly.setState({
      config: { warmupSize: 64, windowLength: 4 },
      count: 31,
      window: [1, 2, 3, 4],
      warmupLogStds: [],
      anchorReady: false,
    })
    expect(shortEarly.update(1)).toBe(0)

    const lateFull = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    lateFull.setState({
      config: { warmupSize: 64, windowLength: 4 },
      count: 70,
      window: [1, 1, 1, 1],
      warmupLogStds: new Array(40).fill(0.5),
      anchorReady: false,
    })
    expect(lateFull.update(1)).toBeGreaterThan(0)

    const lateShort = new DispersionShiftChannel({ warmupSize: 64, windowLength: 4 })
    lateShort.setState({
      config: { warmupSize: 64, windowLength: 4 },
      count: 70,
      window: [1, 2, 3, 4],
      warmupLogStds: [],
      anchorReady: false,
    })
    expect(lateShort.update(1)).toBe(0)
  })
})
