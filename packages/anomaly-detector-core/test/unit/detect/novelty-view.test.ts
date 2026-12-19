/**
 * Corroborated sparse-novelty promotion view — configuration validation,
 * causal percentile lifting, state persistence and legacy-state tolerance.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_NOVELTY_VIEW_CONFIG,
  RobustResidualDetector,
  normalizeNoveltyViewConfig,
} from '../../../src/detect/robust.js'
import {
  DEFAULT_NOVELTY_VIEW_CONFIG as EXPORTED_DEFAULT,
  normalizeNoveltyViewConfig as exportedNormalize,
} from '../../../src/detect/index.js'

const CLOSED = { minPercentile: 0, minWindowMeanZ: Number.MAX_VALUE } as const
const OPEN = { minPercentile: 0, minWindowMeanZ: 0 } as const

function series(): number[] {
  // A long stable cycle followed by a mild shape excursion lets the causal
  // prototype-novelty memory finish warmup and fire on the new shape while
  // the continuous score sits in the upper rank tail.
  const values: number[] = []
  let seed = 7
  for (let i = 0; i < 1400; i++) {
    seed = (seed * 16807) % 2147483647
    let v = Math.sin(i / 11) * 3 + (seed / 2147483647 - 0.5) * 0.05
    if (i >= 1100 && i < 1150) v = Math.sin(i / 11) * 2.2 + 1.2
    if (i >= 1150 && i < 1230) v += Math.sin((i - 1150) / 4) * 1.1
    values.push(v)
  }
  return values
}

describe('normalizeNoveltyViewConfig', () => {
  it('returns defaults for empty, undefined and null input', () => {
    expect(normalizeNoveltyViewConfig()).toEqual({ minPercentile: 0.8, minWindowMeanZ: 4 })
    expect(normalizeNoveltyViewConfig(null)).toEqual(DEFAULT_NOVELTY_VIEW_CONFIG)
    expect(normalizeNoveltyViewConfig({})).toEqual(DEFAULT_NOVELTY_VIEW_CONFIG)
    expect(DEFAULT_NOVELTY_VIEW_CONFIG).not.toBe(normalizeNoveltyViewConfig())
    expect(EXPORTED_DEFAULT).toEqual(DEFAULT_NOVELTY_VIEW_CONFIG)
    expect(exportedNormalize({ minPercentile: 0.5 })).toEqual({ minPercentile: 0.5, minWindowMeanZ: 4 })
  })

  it('merges partial overrides and accepts boundary values', () => {
    expect(normalizeNoveltyViewConfig({ minPercentile: 0 })).toEqual({ minPercentile: 0, minWindowMeanZ: 4 })
    expect(normalizeNoveltyViewConfig({ minPercentile: 1 })).toEqual({ minPercentile: 1, minWindowMeanZ: 4 })
    expect(normalizeNoveltyViewConfig({ minWindowMeanZ: 0 })).toEqual({ minPercentile: 0.8, minWindowMeanZ: 0 })
    expect(normalizeNoveltyViewConfig({ minPercentile: 0.25, minWindowMeanZ: 7.5 })).toEqual({
      minPercentile: 0.25,
      minWindowMeanZ: 7.5,
    })
  })

  it('rejects invalid thresholds', () => {
    expect(() => normalizeNoveltyViewConfig({ minPercentile: -0.01 })).toThrow(RangeError)
    expect(() => normalizeNoveltyViewConfig({ minPercentile: 1.01 })).toThrow(RangeError)
    expect(() => normalizeNoveltyViewConfig({ minPercentile: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeNoveltyViewConfig({ minPercentile: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeNoveltyViewConfig({ minPercentile: '0.5' as unknown as number })).toThrow(RangeError)
    expect(() => normalizeNoveltyViewConfig({ minWindowMeanZ: -1 })).toThrow(RangeError)
    expect(() => normalizeNoveltyViewConfig({ minWindowMeanZ: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeNoveltyViewConfig({ minWindowMeanZ: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeNoveltyViewConfig({ minWindowMeanZ: '4' as unknown as number })).toThrow(RangeError)
  })

  it('is validated by the detector constructor and exposed in config state', () => {
    expect(() => new RobustResidualDetector({ noveltyView: { minPercentile: 2 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ noveltyView: { minWindowMeanZ: -1 } })).toThrow(RangeError)
    const det = new RobustResidualDetector({ noveltyView: { minPercentile: 0.6, minWindowMeanZ: 2 } })
    expect(det.getState().config.noveltyView).toEqual({ minPercentile: 0.6, minWindowMeanZ: 2 })
    const defaults = new RobustResidualDetector()
    expect(defaults.getState().config.noveltyView).toEqual(DEFAULT_NOVELTY_VIEW_CONFIG)
  })
})

describe('corroborated sparse-novelty promotion', () => {
  it('lifts only calibrated percentiles, never the continuous score', () => {
    const closed = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: CLOSED,
    })
    const open = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: OPEN,
    })
    let promoted = 0
    for (const value of series()) {
      const base = closed.update(value, 0)
      const lifted = open.update(value, 0)
      expect(lifted.score).toBeCloseTo(base.score, 12)
      expect(lifted.percentile).toBeGreaterThanOrEqual(base.percentile - 1e-12)
      if (lifted.percentile > base.percentile + 1e-15) promoted += 1
    }
    expect(promoted).toBeGreaterThan(0)
  })

  it('requires both the percentile tail and the sustained window-mean gate', () => {
    const closed = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: CLOSED,
    })
    const open = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: OPEN,
    })
    const tailOnly = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: { minPercentile: 0.9, minWindowMeanZ: 0 },
    })
    const windowOnly = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: { minPercentile: 0, minWindowMeanZ: 1e9 },
    })
    let tailPromoted = 0
    let windowPromoted = 0
    for (const value of series()) {
      const base = closed.update(value, 0)
      const full = open.update(value, 0)
      const tail = tailOnly.update(value, 0)
      const win = windowOnly.update(value, 0)
      expect(win.percentile).toBeCloseTo(base.percentile, 12)
      expect(tail.percentile).toBeGreaterThanOrEqual(base.percentile - 1e-12)
      expect(tail.percentile).toBeLessThanOrEqual(full.percentile + 1e-12)
      if (tail.percentile > base.percentile + 1e-15) {
        expect(base.percentile).toBeGreaterThanOrEqual(0.9 - 1e-12)
        tailPromoted += 1
      }
      if (win.percentile > base.percentile + 1e-15) windowPromoted += 1
    }
    expect(tailPromoted).toBeGreaterThan(0)
    expect(windowPromoted).toBe(0)
  })

  it('respects a high percentile threshold and blocks low-tail promotions', () => {
    const high = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: { minPercentile: 0.99, minWindowMeanZ: 0 },
    })
    const base = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: CLOSED,
    })
    let blocked = 0
    for (const value of series()) {
      const a = base.update(value, 0)
      const b = high.update(value, 0)
      if (a.percentile < 0.99 - 1e-12) {
        expect(b.percentile).toBeCloseTo(a.percentile, 12)
        blocked += 1
      }
    }
    expect(blocked).toBeGreaterThan(0)
  })

  it('never lowers a percentile when novelty ties or trails', () => {
    const closed = new RobustResidualDetector({
      windowSize: 48,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: CLOSED,
    })
    const open = new RobustResidualDetector({
      windowSize: 48,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: OPEN,
    })
    const constant = new Array<number>(200).fill(5)
    for (const value of constant) {
      const base = closed.update(value, 0)
      const lifted = open.update(value, 0)
      expect(lifted.percentile).toBeCloseTo(base.percentile, 12)
    }
  })
})

describe('corroborated sparse-novelty state handling', () => {
  it('round-trips the novelty window and reproduces subsequent percentiles', () => {
    const config = {
      windowSize: 48,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: { minPercentile: 0.5, minWindowMeanZ: 2 },
    }
    const det = new RobustResidualDetector(config)
    for (const value of series().slice(0, 160)) det.update(value, 0)
    const state = det.getState()
    expect(state.noveltyWindow).toHaveLength(160)
    expect(state.noveltyWindow!.every((v) => Number.isFinite(v))).toBe(true)

    const restored = new RobustResidualDetector(config)
    restored.setState(state)
    expect(restored.getState().noveltyWindow).toEqual(state.noveltyWindow)
    for (const value of series().slice(160, 240)) {
      const a = det.update(value, 0)
      const b = restored.update(value, 0)
      expect(b.score).toBeCloseTo(a.score, 12)
      expect(b.percentile).toBeCloseTo(a.percentile, 12)
    }
  })

  it('tolerates legacy snapshots without a novelty window', () => {
    const det = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: { minPercentile: 0.5, minWindowMeanZ: 2 },
    })
    for (let i = 0; i < 60; i++) det.update(Math.sin(i / 2) * 3, 0)
    const state = det.getState()
    const legacy = { ...state }
    delete (legacy as { noveltyWindow?: number[] }).noveltyWindow
    const restored = new RobustResidualDetector({ windowSize: 32, minHistory: 1, seasonalPeriod: 0 })
    restored.setState(legacy)
    expect(restored.getState().noveltyWindow).toEqual([])
    expect(Number.isFinite(restored.update(5, 0).percentile)).toBe(true)
  })

  it('rejects invalid persisted config and sanitizes malformed novelty windows', () => {
    const det = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: { minPercentile: 0.5, minWindowMeanZ: 2 },
    })
    for (let i = 0; i < 40; i++) det.update(Math.cos(i / 2), 0)
    const state = det.getState()
    const malformed = {
      ...state,
      noveltyWindow: ['bad', Number.NaN, 1, 2] as unknown as number[],
    }
    det.setState(malformed)
    expect(det.getState().noveltyWindow).toEqual([1, 2])
    expect(Number.isFinite(det.update(2, 0).percentile)).toBe(true)

    const badConfig = {
      ...state,
      config: { ...state.config, noveltyView: { minPercentile: 2, minWindowMeanZ: 1 } },
    }
    expect(() => det.setState(badConfig)).toThrow(RangeError)
  })

  it('clears the novelty window on reset and ignores non-finite updates', () => {
    const config = {
      windowSize: 40,
      minHistory: 1,
      seasonalPeriod: 0,
      noveltyView: { minPercentile: 0.5, minWindowMeanZ: 2 },
    }
    const det = new RobustResidualDetector(config)
    for (let i = 0; i < 80; i++) det.update(10 + Math.sin(i / 2) * 2, 0)
    const before = det.getState().noveltyWindow
    expect(before!.length).toBeGreaterThan(0)
    const neutral = det.update(Number.NaN, 0)
    expect(neutral.percentile).toBe(0)
    expect(det.getState().noveltyWindow).toEqual(before)

    det.reset()
    expect(det.getState().noveltyWindow).toEqual([])
    const fresh = new RobustResidualDetector(config)
    for (let i = 0; i < 120; i++) {
      const value = Math.sin(i / 3) * 4 + (i % 11 === 0 ? 9 : 0)
      expect(det.update(value, 0).percentile).toBeCloseTo(fresh.update(value, 0).percentile, 12)
    }
  })
})
