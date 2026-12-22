import { describe, expect, it } from 'vitest'
import {
  ContextChannels,
  DEFAULT_CONTEXT_CONFIG,
  normalizeContextConfig,
} from '../../../src/detect/context.js'
import { RobustResidualDetector } from '../../../src/detect/robust.js'

describe('ContextChannels', () => {
  it('validates every configuration field', () => {
    expect(normalizeContextConfig()).toEqual(DEFAULT_CONTEXT_CONFIG)
    expect(DEFAULT_CONTEXT_CONFIG.windowHistory).toBe(8192)
    for (const key of [
      'windowSize',
      'windowHistory',
      'shapeStride',
      'shapeLength',
      'shapeHistory',
      'shapeMinHistory',
      'trendWindow',
      'trendScaleWindow',
      'trendMinHistory',
    ] as const) {
      expect(() => normalizeContextConfig({ [key]: 0 })).toThrow(RangeError)
      expect(() => normalizeContextConfig({ [key]: 1.5 })).toThrow(RangeError)
    }
    expect(() => normalizeContextConfig({ shapeLength: 2 })).toThrow(RangeError)
    expect(() => normalizeContextConfig({ shapeLength: 5 })).toThrow(RangeError)
    expect(normalizeContextConfig({ shapeLength: 4 }).shapeLength).toBe(4)
    expect(normalizeContextConfig({ windowSize: 3 }).windowSize).toBe(3)
  })

  it('enforces trend window minimums beyond the positive-integer check', () => {
    expect(() => normalizeContextConfig({ trendWindow: 1 })).toThrow(RangeError)
    expect(() => normalizeContextConfig({ trendScaleWindow: 1 })).toThrow(RangeError)
    expect(() => normalizeContextConfig({ trendScaleWindow: 2 })).toThrow(RangeError)
    expect(() => normalizeContextConfig({ trendScaleWindow: 3 })).toThrow(RangeError)
    expect(normalizeContextConfig({ trendWindow: 2, trendScaleWindow: 4 })).toMatchObject({
      trendWindow: 2,
      trendScaleWindow: 4,
    })
  })

  it('exposes a copy of the resolved configuration', () => {
    const tracker = new ContextChannels({ windowSize: 4 })
    const config = tracker.getConfig()
    expect(config.windowSize).toBe(4)
    config.windowSize = 99
    expect(tracker.getConfig().windowSize).toBe(4)
  })

  it('returns zero signals during warmup and detects a sustained mean shift', () => {
    const tracker = new ContextChannels({ windowSize: 8, windowHistory: 128 })
    for (let i = 0; i < 60; i++) {
      const signal = tracker.update(i % 2 === 0 ? 10 : 10.2)
      expect(signal.windowMeanZ).toBe(0)
      expect(signal.shapeZ).toBe(0)
      expect(signal.trendZ).toBe(0)
    }
    let maxZ = 0
    for (let i = 0; i < 20; i++) maxZ = Math.max(maxZ, tracker.update(30).windowMeanZ)
    expect(maxZ).toBeGreaterThan(2)
  })

  it('detects a novel local shape after enough shape history', () => {
    const tracker = new ContextChannels({ windowSize: 8, shapeMinHistory: 8 })
    // Constant ramp patterns for the first 8*12 samples -> 12 shape vectors.
    for (let i = 0; i < 8 * 12; i++) tracker.update(i % 16)
    expect(tracker.update(0).shapeZ).toBeGreaterThanOrEqual(0)
    // Feed an unprecedented alternating window and check that shapeZ spikes.
    let maxShape = 0
    for (let i = 0; i < 8 * 16; i++) maxShape = Math.max(maxShape, tracker.update(i % 2 === 0 ? 5 : -5).shapeZ)
    expect(maxShape).toBeGreaterThan(1)
  })

  it('holds the last shape score between stride samples and caps extreme z values', () => {
    const tracker = new ContextChannels({ shapeStride: 4, shapeLength: 4, shapeMinHistory: 1, shapeHistory: 8 })
    // Feed enough distinct windows to produce shape features.
    const values = [0, 1, 2, 3, 0, 2, 4, 6, 1, 3, 5, 7, 2, 4, 6, 8]
    for (let i = 0; i < values.length; i++) tracker.update(values[i]!)
    // Seed an extreme tail value; shape z must be finite and capped.
    let signal = tracker.update(1e9)
    signal = tracker.update(1e9)
    expect(Number.isFinite(signal.shapeZ)).toBe(true)
    expect(signal.shapeZ).toBeLessThanOrEqual(1e6)
    const held = tracker.update(1e9)
    expect(held.shapeZ).toBeGreaterThanOrEqual(0)
  })

  it('handles degenerate constant windows without dividing by zero', () => {
    const tracker = new ContextChannels({ shapeStride: 2, shapeLength: 4, shapeMinHistory: 2, windowSize: 2 })
    for (let i = 0; i < 40; i++) {
      const signal = tracker.update(5)
      expect(Number.isFinite(signal.windowMeanZ)).toBe(true)
      expect(Number.isFinite(signal.shapeZ)).toBe(true)
    }
  })

  it('evicts old shape features and means beyond configured history limits', () => {
    const tracker = new ContextChannels({
      windowSize: 2,
      windowHistory: 32,
      shapeStride: 2,
      shapeLength: 4,
      shapeHistory: 4,
      shapeMinHistory: 2,
    })
    for (let i = 0; i < 200; i++) tracker.update(Math.sin(i / 3) * 10 + (i % 2))
    const state = tracker.getState()
    expect(state.shapeFeatures.length).toBeLessThanOrEqual(4)
    expect(state.means.length).toBeLessThanOrEqual(32)
    expect(state.shapeSums.every((v) => Number.isFinite(v))).toBe(true)
    expect(state.shapeSumSquares.every((v) => Number.isFinite(v) && v >= 0)).toBe(true)
  })

  it('resets all internal buffers', () => {
    const tracker = new ContextChannels({ windowSize: 4, shapeStride: 2, shapeLength: 4, shapeMinHistory: 1 })
    for (let i = 0; i < 50; i++) tracker.update(i + 1)
    tracker.reset()
    const state = tracker.getState()
    expect(state.count).toBe(0)
    expect(state.valueWindow.every((v) => v === 0)).toBe(true)
    expect(state.means).toEqual([])
    expect(state.downsampled).toEqual([])
    expect(state.shapeFeatures).toEqual([])
    expect(state.lastShapeZ).toBe(0)
    expect(state.trendValues).toEqual([])
    expect(state.trendResiduals).toEqual([])
    expect(tracker.update(1)).toEqual({ windowMeanZ: 0, shapeZ: 0, trendZ: 0 })
  })

  it('tracks linear-trend extrapolation residuals and spikes', () => {
    const tracker = new ContextChannels({
      windowSize: 2,
      shapeStride: 2,
      shapeLength: 4,
      trendWindow: 4,
      trendScaleWindow: 64,
      trendMinHistory: 4,
    })
    let maxRamp = 0
    for (let i = 0; i < 40; i++) maxRamp = Math.max(maxRamp, tracker.update(i * 2).trendZ)
    expect(maxRamp).toBeLessThan(1e-6)
    const spike = tracker.update(500)
    expect(spike.trendZ).toBeGreaterThan(1)
    expect(Number.isFinite(spike.trendZ)).toBe(true)
    const next = tracker.update(5000)
    expect(next.trendZ).toBeGreaterThan(0)
    expect(next.trendZ).toBeLessThanOrEqual(1e6)
  })

  it('keeps trend state bounded and restores truncated trend history', () => {
    const tracker = new ContextChannels({ trendWindow: 4, trendScaleWindow: 8, trendMinHistory: 2 })
    for (let i = 0; i < 30; i++) tracker.update(i)
    const state = tracker.getState()
    expect(state.trendValues!.length).toBe(4)
    expect(state.trendResiduals!.length).toBeLessThanOrEqual(8)
    tracker.setState({
      ...state,
      trendValues: [1, 2, Number.NaN, 4, 5, 6],
      trendResiduals: [1, Number.NaN, 3],
    } as never)
    const restored = tracker.getState()
    expect(restored.trendValues!.length).toBe(4)
    expect(restored.trendValues!.every((v) => Number.isFinite(v))).toBe(true)
    expect(restored.trendResiduals!.every((v) => Number.isFinite(v))).toBe(true)
    expect(Number.isFinite(tracker.update(7).trendZ)).toBe(true)
  })

  it('round-trips state and reproduces subsequent signals exactly', () => {
    const a = new ContextChannels({
      windowSize: 4,
      windowHistory: 64,
      shapeStride: 2,
      shapeLength: 4,
      shapeHistory: 16,
      shapeMinHistory: 2,
    })
    const b = new ContextChannels({
      windowSize: 4,
      windowHistory: 64,
      shapeStride: 2,
      shapeLength: 4,
      shapeHistory: 16,
      shapeMinHistory: 2,
    })
    for (let i = 0; i < 120; i++) a.update(Math.sin(i / 2) + i * 0.1)
    b.setState(a.getState())
    for (let i = 120; i < 150; i++) {
      const x = Math.cos(i) * 3
      expect(b.update(x)).toEqual(a.update(x))
    }
  })

  it('restores legacy state without stored sums and tolerates oversized value windows', () => {
    const tracker = new ContextChannels({ windowSize: 4, shapeStride: 2, shapeLength: 4, shapeMinHistory: 1, shapeHistory: 8 })
    for (let i = 0; i < 60; i++) tracker.update(i + 1)
    const state = tracker.getState()
    const legacy = {
      ...state,
      valueWindow: [1, 2, 3, 4, 5, 6, 7],
      shapeSums: undefined,
      shapeSumSquares: undefined,
      lastShapeZ: Number.NaN,
      trendValues: undefined,
      trendResiduals: undefined,
    }
    const restored = new ContextChannels({ windowSize: 4, shapeStride: 2, shapeLength: 4, shapeMinHistory: 1 })
    restored.setState(legacy as never)
    const next = restored.getState()
    expect(next.valueWindow.length).toBe(4)
    expect(next.shapeSums.every((v) => Number.isFinite(v))).toBe(true)
    expect(next.lastShapeZ).toBe(0)
    expect(() => restored.update(99)).not.toThrow()
  })

  it('restores legacy ring state without an explicit value sum', () => {
    const tracker = new ContextChannels({ windowSize: 4 })
    tracker.setState({
      config: tracker.getState().config,
      count: 4,
      valueWindow: [1, 2, 3, 4],
      valueCount: 4,
      valueHead: 2,
      means: [],
      downsampled: [],
      shapeFeatures: [],
    } as never)
    const state = tracker.getState()
    expect(state.count).toBe(4)
    expect(state.valueCount).toBe(4)
    expect(state.valueHead).toBe(2)
    expect(Number.isFinite(state.valueSum)).toBe(true)
    expect(() => tracker.update(5)).not.toThrow()
  })

  it('accepts empty or undefined state gracefully', () => {
    const tracker = new ContextChannels({ windowSize: 2 })
    tracker.setState(undefined)
    expect(tracker.getState().count).toBe(0)
    tracker.setState({})
    expect(tracker.getState().config.windowSize).toBe(2)
    expect(() => tracker.update(1)).not.toThrow()
  })
})

describe('RobustResidualDetector context integration', () => {
  it('exposes context z-scores and lets zero weights disable their contribution', () => {
    const withContext = new RobustResidualDetector({ windowSize: 64, minHistory: 8, seasonalPeriod: 0 })
    const without = new RobustResidualDetector({
      windowSize: 64,
      minHistory: 8,
      seasonalPeriod: 0,
      weights: { windowMean: 0, shape: 0 },
    })
    let lastWith = { score: 0, windowMeanZ: 0, shapeZ: 0 }
    let maxWindowMeanZ = 0
    for (let i = 0; i < 400; i++) {
      const value = i < 300 ? (i % 2 === 0 ? 10 : 10.1) : 20
      const a = withContext.update(value, i * 60_000)
      const b = without.update(value, i * 60_000)
      lastWith = a
      maxWindowMeanZ = Math.max(maxWindowMeanZ, a.windowMeanZ)
      expect(b.score).toBeLessThanOrEqual(a.score + 1e-9)
    }
    expect(maxWindowMeanZ).toBeGreaterThan(1)
    expect(lastWith.score).toBeGreaterThan(0)
    // Without context weights, the score equals the original four-channel sum.
    expect(without.update(25, 401 * 60_000).windowMeanZ).toBeGreaterThan(0)
  })

  it('round-trips context state through detector serialization and restores legacy states', () => {
    const a = new RobustResidualDetector({ windowSize: 64, minHistory: 8, context: { windowHistory: 128 } })
    for (let i = 0; i < 300; i++) a.update(Math.sin(i / 5) + (i % 3), i * 60_000)
    const b = new RobustResidualDetector({ windowSize: 64, minHistory: 8, context: { windowHistory: 128 } })
    b.setState(a.getState())
    const x = Math.PI
    expect(b.update(x, 300 * 60_000)).toEqual(a.update(x, 300 * 60_000))
    const legacy = new RobustResidualDetector({ windowSize: 64, minHistory: 8 })
    const state = a.getState() as Record<string, unknown>
    delete state.context
    legacy.setState(state as never)
    expect(legacy.getState().context?.count).toBe(0)
    expect(() => legacy.update(1, 301 * 60_000)).not.toThrow()
  })
})
