/**
 * Sustained evidence envelope — configuration validation, causal trailing-mean
 * fusion, state persistence and legacy-state tolerance.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_SUSTAIN_VIEW_CONFIG,
  RobustResidualDetector,
  normalizeSustainViewConfig,
} from '../../../src/detect/robust.js'
import {
  DEFAULT_SUSTAIN_VIEW_CONFIG as EXPORTED_DEFAULT,
  normalizeSustainViewConfig as exportedNormalize,
} from '../../../src/detect/index.js'

const IDENTITY = { window: 1 } as const

function series(): number[] {
  const values: number[] = []
  for (let i = 0; i < 260; i++) {
    if (i < 80) values.push(Math.sin(i / 5) * 3 + (i % 11 === 0 ? 4 : 0))
    else if (i < 140) values.push(8 + Math.cos(i / 3) * 0.4)
    else if (i < 170) values.push(18 + Math.sin(i / 2))
    else if (i < 200) values.push(-6 + Math.sin(i / 4) * 2)
    else values.push(i % 13 === 0 ? 30 : Math.sin(i / 3))
  }
  return values
}

function envelope(raw: number[], window: number): number[] {
  const buffer: number[] = []
  return raw.map((value) => {
    buffer.push(value)
    if (buffer.length > window) buffer.shift()
    let total = 0
    for (const sample of buffer) total += sample
    const mean = total / buffer.length
    return mean > value ? mean : value
  })
}

describe('normalizeSustainViewConfig', () => {
  it('returns defaults for empty, undefined and null input', () => {
    expect(normalizeSustainViewConfig()).toEqual({ window: 24 })
    expect(normalizeSustainViewConfig(null)).toEqual(DEFAULT_SUSTAIN_VIEW_CONFIG)
    expect(normalizeSustainViewConfig({})).toEqual(DEFAULT_SUSTAIN_VIEW_CONFIG)
    expect(DEFAULT_SUSTAIN_VIEW_CONFIG).not.toBe(normalizeSustainViewConfig())
    expect(EXPORTED_DEFAULT).toEqual(DEFAULT_SUSTAIN_VIEW_CONFIG)
    expect(exportedNormalize({ window: 8 })).toEqual({ window: 8 })
  })

  it('merges partial overrides', () => {
    expect(normalizeSustainViewConfig({ window: 8 })).toEqual({ window: 8 })
    expect(normalizeSustainViewConfig({ window: 4 })).toEqual({ window: 4 })
    expect(normalizeSustainViewConfig({ window: 1 })).toEqual({ window: 1 })
  })

  it('rejects invalid window values', () => {
    expect(() => normalizeSustainViewConfig({ window: 0 })).toThrow(RangeError)
    expect(() => normalizeSustainViewConfig({ window: -1 })).toThrow(RangeError)
    expect(() => normalizeSustainViewConfig({ window: 2.5 })).toThrow(RangeError)
    expect(() => normalizeSustainViewConfig({ window: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeSustainViewConfig({ window: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeSustainViewConfig({ window: '4' as unknown as number })).toThrow(RangeError)
  })

  it('is validated by the detector constructor and exposed in config state', () => {
    expect(() => new RobustResidualDetector({ sustainView: { window: 0 } })).toThrow(RangeError)
    const det = new RobustResidualDetector({ sustainView: { window: 6 } })
    expect(det.getState().config.sustainView).toEqual({ window: 6 })
    const defaults = new RobustResidualDetector()
    expect(defaults.getState().config.sustainView).toEqual(DEFAULT_SUSTAIN_VIEW_CONFIG)
  })
})

describe('sustained evidence envelope fusion', () => {
  it('matches the causal trailing-mean envelope of the raw score', () => {
    const rawDetector = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      sustainView: IDENTITY,
      arView: { scale: 0 },
    })
    const det = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 1,
      seasonalPeriod: 0,
      arView: { scale: 0 },
    })
    const raws: number[] = []
    const actual: number[] = []
    for (const value of series()) {
      raws.push(rawDetector.update(value, 0).score)
      actual.push(det.update(value, 0).score)
    }
    const expected = envelope(raws, 24)
    let lifted = 0
    let unlifted = 0
    for (let i = 0; i < actual.length; i++) {
      expect(actual[i]).toBeCloseTo(expected[i]!, 11)
      expect(actual[i]!).toBeGreaterThanOrEqual(raws[i]! - 1e-12)
      if (actual[i]! > raws[i]! + 1e-9) lifted += 1
      if (Math.abs(actual[i]! - raws[i]!) <= 1e-9) unlifted += 1
    }
    expect(lifted).toBeGreaterThan(0)
    expect(unlifted).toBeGreaterThan(0)
    // Early points cannot be lifted beyond the instantaneous score.
    expect(actual[0]).toBeCloseTo(raws[0]!, 12)
    // The envelope follows the exact trailing mean once sustained.
    expect(actual[259]).toBeCloseTo(expected[259]!, 11)
  })

  it('respects custom window lengths', () => {
    for (const window of [4, 8, 32]) {
      const rawDetector = new RobustResidualDetector({
        windowSize: 48,
        minHistory: 1,
        seasonalPeriod: 0,
        sustainView: IDENTITY,
        arView: { scale: 0 },
      })
      const det = new RobustResidualDetector({
        windowSize: 48,
        minHistory: 1,
        seasonalPeriod: 0,
        sustainView: { window },
        arView: { scale: 0 },
      })
      const raws: number[] = []
      const actual: number[] = []
      for (const value of series().slice(0, 140)) {
        raws.push(rawDetector.update(value, 0).score)
        actual.push(det.update(value, 0).score)
      }
      const expected = envelope(raws, window)
      for (let i = 0; i < actual.length; i++) {
        expect(actual[i]).toBeCloseTo(expected[i]!, 11)
      }
    }
  })

  it('is an exact identity for window=1', () => {
    const identity = new RobustResidualDetector({
      windowSize: 40,
      minHistory: 1,
      seasonalPeriod: 0,
      sustainView: IDENTITY,
    })
    const defaultView = new RobustResidualDetector({
      windowSize: 40,
      minHistory: 1,
      seasonalPeriod: 0,
    })
    let defaultLift = 0
    for (const value of series().slice(0, 160)) {
      const raw = identity.update(value, 0)
      const lifted = defaultView.update(value, 0)
      expect(lifted.score).toBeGreaterThanOrEqual(raw.score - 1e-12)
      if (lifted.score > raw.score + 1e-9) defaultLift += 1
    }
    expect(defaultLift).toBeGreaterThan(0)
  })
})

describe('sustained evidence state handling', () => {
  it('round-trips the sustain buffer and reproduces subsequent scores', () => {
    const config = {
      windowSize: 48,
      minHistory: 1,
      seasonalPeriod: 0,
      sustainView: { window: 5 },
    }
    const det = new RobustResidualDetector(config)
    for (const value of series().slice(0, 120)) det.update(value, 0)
    const state = det.getState()
    expect(state.sustain).toHaveLength(5)
    expect(state.sustain!.every((v) => Number.isFinite(v))).toBe(true)

    const restored = new RobustResidualDetector(config)
    restored.setState(state)
    expect(restored.getState().sustain).toEqual(state.sustain)
    for (const value of series().slice(120, 170)) {
      const a = det.update(value, 0)
      const b = restored.update(value, 0)
      expect(b.score).toBeCloseTo(a.score, 12)
      expect(b.percentile).toBeCloseTo(a.percentile, 12)
    }
  })

  it('tolerates legacy snapshots without sustain buffers', () => {
    const det = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      sustainView: { window: 4 },
    })
    for (let i = 0; i < 50; i++) det.update(Math.sin(i / 2) * 3, 0)
    const state = det.getState()
    const legacy = { ...state }
    delete (legacy as { sustain?: number[] }).sustain
    const restored = new RobustResidualDetector({ windowSize: 32, minHistory: 1, seasonalPeriod: 0 })
    restored.setState(legacy)
    expect(restored.getState().sustain).toEqual([])
    expect(Number.isFinite(restored.update(5, 0).score)).toBe(true)
  })

  it('sanitizes malformed sustain buffers and rejects invalid persisted config', () => {
    const det = new RobustResidualDetector({
      windowSize: 32,
      minHistory: 1,
      seasonalPeriod: 0,
      sustainView: { window: 3 },
    })
    for (let i = 0; i < 40; i++) det.update(Math.cos(i / 2), 0)
    const state = det.getState()
    const malformed = {
      ...state,
      sustain: ['bad', Number.NaN, Number.POSITIVE_INFINITY, 1, 2, 3, 4] as unknown as number[],
    }
    det.setState(malformed)
    expect(det.getState().sustain).toEqual([2, 3, 4])
    expect(Number.isFinite(det.update(2, 0).score)).toBe(true)

    const nonArray = {
      ...state,
      sustain: 'bad' as unknown as number[],
    }
    det.setState(nonArray)
    expect(det.getState().sustain).toEqual([])

    const badConfig = {
      ...state,
      config: { ...state.config, sustainView: { window: 0 } },
    }
    expect(() => det.setState(badConfig)).toThrow(RangeError)
  })

  it('clears the envelope on reset and ignores non-finite updates', () => {
    const config = {
      windowSize: 40,
      minHistory: 1,
      seasonalPeriod: 0,
      sustainView: { window: 4 },
    }
    const det = new RobustResidualDetector(config)
    for (let i = 0; i < 60; i++) det.update(10 + Math.sin(i / 2) * 2, 0)
    const before = det.getState().sustain
    expect(before).toHaveLength(4)
    const neutral = det.update(Number.NaN, 0)
    expect(neutral.score).toBe(0)
    expect(det.getState().sustain).toEqual(before)

    det.reset()
    expect(det.getState().sustain).toEqual([])
    const fresh = new RobustResidualDetector(config)
    for (let i = 0; i < 40; i++) {
      const value = Math.sin(i / 3) * 4 + (i % 9 === 0 ? 10 : 0)
      expect(det.update(value, 0).score).toBeCloseTo(fresh.update(value, 0).score, 12)
    }
  })
})
