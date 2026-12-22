/**
 * ShapeNeighborChannel — causal subsequence-neighbour novelty, config validation
 * and exact state persistence.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_NEIGHBOR_CONFIG,
  ShapeNeighborChannel,
  normalizeNeighborConfig,
} from '../../../src/detect/neighbor.js'
import { RobustResidualDetector } from '../../../src/detect/robust.js'

describe('ShapeNeighborChannel', () => {
  it('validates configuration and exposes a copy', () => {
    expect(normalizeNeighborConfig()).toEqual(DEFAULT_NEIGHBOR_CONFIG)
    expect(normalizeNeighborConfig({ windowLength: 8, stride: 2, librarySize: 4 })).toEqual({
      windowLength: 8,
      stride: 2,
      librarySize: 4,
    })
    expect(() => normalizeNeighborConfig({ windowLength: 3 })).toThrow(RangeError)
    expect(() => normalizeNeighborConfig({ windowLength: 4.5 })).toThrow(RangeError)
    expect(() => normalizeNeighborConfig({ stride: 0 })).toThrow(RangeError)
    expect(() => normalizeNeighborConfig({ stride: 1.5 })).toThrow(RangeError)
    expect(() => normalizeNeighborConfig({ librarySize: 0 })).toThrow(RangeError)
    expect(() => normalizeNeighborConfig({ librarySize: 2.5 })).toThrow(RangeError)
    const channel = new ShapeNeighborChannel({ windowLength: 8 })
    const config = channel.getConfig()
    config.windowLength = 99
    expect(channel.getConfig().windowLength).toBe(8)
  })

  it('returns zero before a full window and ignores non-finite inputs', () => {
    const channel = new ShapeNeighborChannel({ windowLength: 8, stride: 2, librarySize: 2 })
    for (let i = 0; i < 7; i++) expect(channel.update(i)).toBe(0)
    const before = channel.getState()
    expect(channel.update(Number.NaN)).toBe(0)
    expect(channel.update(Number.POSITIVE_INFINITY)).toBe(0)
    expect(channel.getState()).toEqual(before)
  })

  it('matches repeated shapes and flags a novel pattern', () => {
    const channel = new ShapeNeighborChannel({ windowLength: 8, stride: 1, librarySize: 8 })
    // Repeated linear ramp windows produce the same normalized shape.
    let maxRamp = 0
    for (let i = 0; i < 40; i++) maxRamp = Math.max(maxRamp, channel.update(i))
    expect(maxRamp).toBeLessThan(1e-3)
    // Alternating high/low pattern is unseen and should raise a clear distance.
    let maxNovel = 0
    for (let i = 0; i < 24; i++) maxNovel = Math.max(maxNovel, channel.update(i % 2 === 0 ? 10 : -10))
    expect(maxNovel).toBeGreaterThan(1)
  })

  it('holds the boundary distance between stride updates', () => {
    const channel = new ShapeNeighborChannel({ windowLength: 4, stride: 4, librarySize: 4 })
    const values = [0, 1, 2, 3, 4, 5, 6, 7, 0, 50, 0, 50, 51, 52, 53, 54]
    const scores = values.map((v) => channel.update(v))
    // First boundary (index 3) has an empty library, next ramp matches, then the spike jumps.
    expect(scores[3]).toBe(0)
    expect(scores[4]).toBe(0)
    expect(scores[7]).toBe(scores[4])
    expect(scores[11]).toBe(scores[11])
    expect(scores[11]).toBeGreaterThan(scores[7]!)
    expect(scores[12]).toBe(scores[11])
  })

  it('handles constant windows and degenerate scales without NaN', () => {
    const channel = new ShapeNeighborChannel({ windowLength: 4, stride: 1, librarySize: 2 })
    let max = 0
    for (let i = 0; i < 30; i++) {
      const score = channel.update(5)
      expect(Number.isFinite(score)).toBe(true)
      max = Math.max(max, score)
    }
    expect(max).toBe(0)
  })

  it('recycles prototypes when the library is full', () => {
    const channel = new ShapeNeighborChannel({ windowLength: 4, stride: 1, librarySize: 2 })
    for (let i = 0; i < 10; i++) channel.update(i)
    let saw = 0
    for (let i = 0; i < 6; i++) saw += channel.update(i % 2 === 0 ? 20 : -20)
    expect(saw).toBeGreaterThan(0)
    expect(channel.getState().library.length).toBe(2)
  })

  it('round-trips state and reproduces future scores exactly', () => {
    const config = { windowLength: 8, stride: 2, librarySize: 4 }
    const a = new ShapeNeighborChannel(config)
    for (let i = 0; i < 37; i++) a.update(Math.sin(i / 3) * 4 + (i % 3))
    const state = a.getState()
    const b = new ShapeNeighborChannel(config)
    b.setState(state)
    expect(b.getState()).toEqual(state)
    for (let i = 37; i < 80; i++) {
      const value = Math.sin(i / 3) * 4 + (i % 3)
      expect(b.update(value)).toBe(a.update(value))
    }
  })

  it('resets all buffers and accepts legacy or malformed states', () => {
    const channel = new ShapeNeighborChannel({ windowLength: 4, stride: 1, librarySize: 2 })
    for (let i = 0; i < 12; i++) channel.update(i)
    channel.reset()
    const cleared = channel.getState()
    expect(cleared.count).toBe(0)
    expect(cleared.library).toEqual([])
    expect(cleared.lastDistance).toBe(0)
    expect(cleared.ring.every((v) => v === 0)).toBe(true)

    channel.setState(undefined)
    expect(channel.getState().count).toBe(0)
    channel.setState(null)
    expect(channel.getState().count).toBe(0)
    channel.setState({ config: { windowLength: 0, stride: 1, librarySize: 1 } } as never)
    expect(channel.getState().config).toEqual({ windowLength: 4, stride: 1, librarySize: 2 })
    channel.setState({ count: 1 } as never)
    expect(channel.getState().config).toEqual({ windowLength: 4, stride: 1, librarySize: 2 })

    channel.setState({
      config: { windowLength: 4, stride: 1, librarySize: 2 },
      count: -2,
      ring: [1, Number.NaN, 3, Number.POSITIVE_INFINITY],
      ringHead: 1.5,
      library: [
        [1, 2],
        [1, 2, 3, Number.NaN],
        [1, Number.NaN, 3, 4],
        [1, 2, 3, 4],
        [5, 6, 7, 8],
        [9, 10, 11, 12],
      ],
      nextEvict: 7,
      lastDistance: -1,
    } as never)
    const sanitized = channel.getState()
    expect(sanitized.count).toBe(0)
    expect(sanitized.ring[0]).toBe(1)
    expect(sanitized.ring[1]).toBe(0)
    expect(sanitized.ring[2]).toBe(3)
    expect(sanitized.library).toEqual([
      [1, 2, 3, 4],
      [5, 6, 7, 8],
    ])
    expect(sanitized.nextEvict).toBe(1)
    expect(sanitized.lastDistance).toBe(0)

    channel.setState({ config: { windowLength: 4, stride: 1, librarySize: 2 }, count: 3, ring: null as never })
    expect(Number.isFinite(channel.update(2))).toBe(true)
  })

  it('reconfigures when a valid state carries a different configuration', () => {
    const channel = new ShapeNeighborChannel({ windowLength: 4, stride: 1, librarySize: 2 })
    channel.update(1)
    channel.setState({
      config: { windowLength: 8, stride: 2, librarySize: 3 },
      count: 12,
      ring: [1, 2, 3, 4, 5, 6, 7, 8],
      ringHead: 0,
      library: [],
      nextEvict: 0,
      lastDistance: 0,
    })
    expect(channel.getConfig()).toEqual({ windowLength: 8, stride: 2, librarySize: 3 })
    expect(channel.getState().ring).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
  })

  it('integrates into the robust detector with weight, signal and state', () => {
    expect(() => new RobustResidualDetector({ neighbor: { windowLength: 2 } })).toThrow(RangeError)
    const config = { windowLength: 8, stride: 2, librarySize: 4 }
    const detector = new RobustResidualDetector({ neighbor: config, weights: { neighbor: 0.4 } })
    let sawPositive = 0
    let distance = 0
    for (let i = 0; i < 60; i++) {
      const signal = detector.update(i % 5 === 0 ? 20 : Math.sin(i / 4), i)
      expect(signal.neighborDistance).toBeGreaterThanOrEqual(0)
      if (signal.neighborDistance > 0) {
        sawPositive++
        distance = Math.max(distance, signal.neighborDistance)
      }
    }
    expect(sawPositive).toBeGreaterThan(0)
    expect(distance).toBeGreaterThan(0)

    const zeroWeight = new RobustResidualDetector({ neighbor: config, weights: { neighbor: 0 } })
    for (let i = 0; i < 40; i++) {
      const signal = zeroWeight.update(i % 5 === 0 ? 20 : Math.sin(i / 4), i)
      expect(Number.isFinite(signal.score)).toBe(true)
    }

    const state = detector.getState()
    expect(state.neighbor).toBeDefined()
    const restored = new RobustResidualDetector()
    restored.setState(state)
    for (let i = 60; i < 90; i++) {
      const value = i % 5 === 0 ? 20 : Math.sin(i / 4)
      expect(restored.update(value, i)).toEqual(detector.update(value, i))
    }
    detector.reset()
    expect(detector.getState().neighbor!.count).toBe(0)

    const legacy = new RobustResidualDetector({ neighbor: config })
    const legacyState = legacy.getState()
    delete legacyState.neighbor
    const legacyRestored = new RobustResidualDetector({ neighbor: config })
    legacyRestored.setState(legacyState)
    expect(legacyRestored.getState().neighbor!.count).toBe(0)
  })
})
