/**
 * DimensionReliability — causal per-dimension chatter weighting.
 */
import { describe, it, expect } from 'vitest'
import {
  BINARY_CHATTER_TAU,
  DimensionReliability,
  type DimensionReliabilityState,
} from '../../../src/detect/reliability.js'

describe('DimensionReliability', () => {
  it('returns unit weight before any observation', () => {
    const tracker = new DimensionReliability()
    expect(tracker.weight()).toBe(1)
    expect(tracker.getState()).toEqual({
      version: 1,
      first: null,
      second: null,
      multi: false,
      last: null,
      changes: 0,
      samples: 0,
    })
  })

  it('keeps unit weight for a single observation', () => {
    const tracker = new DimensionReliability()
    expect(tracker.update(5)).toBe(1)
    const state = tracker.getState()
    expect(state.samples).toBe(1)
    expect(state.first).toBe(5)
    expect(state.last).toBe(5)
    expect(state.changes).toBe(0)
    expect(state.multi).toBe(false)
  })

  it('keeps unit weight for a constant binary channel', () => {
    const tracker = new DimensionReliability()
    for (let i = 0; i < 100; i++) expect(tracker.update(0)).toBe(1)
    const state = tracker.getState()
    expect(state.samples).toBe(100)
    expect(state.changes).toBe(0)
  })

  it('suppresses a chattering binary channel toward tau / (1 + tau)', () => {
    const tracker = new DimensionReliability()
    let last = 0
    let weight = 1
    for (let i = 0; i < 200; i++) {
      last = 1 - last
      weight = tracker.update(last)
    }
    // 199 transitions, all changing: rate = 1.
    expect(weight).toBeCloseTo(1 / (1 + 1 / BINARY_CHATTER_TAU), 12)
    expect(weight).toBeLessThan(0.001)
    const state = tracker.getState()
    expect(state.second).toBe(0)
    expect(state.multi).toBe(false)
    expect(state.changes).toBe(199)
  })

  it('weights rare binary flips proportionally to the change rate', () => {
    const tracker = new DimensionReliability()
    tracker.update(0)
    for (let i = 0; i < 9997; i++) tracker.update(0)
    const weight = tracker.update(1)
    // 9999 samples -> 9998 transitions; one change -> rate = 1 / 9998.
    const expected = 1 / (1 + 1 / 9998 / BINARY_CHATTER_TAU)
    expect(weight).toBeCloseTo(expected, 12)
  })

  it('locks a channel to unit weight once it has three distinct values', () => {
    const tracker = new DimensionReliability()
    expect(tracker.update(0)).toBe(1)
    expect(tracker.update(1)).toBeLessThan(1)
    expect(tracker.getState().multi).toBe(false)
    const weight = tracker.update(2)
    expect(weight).toBe(1)
    expect(tracker.getState().multi).toBe(true)
    // Subsequent chattering never lowers the weight again.
    let next = 2
    for (let i = 0; i < 100; i++) {
      next = next === 2 ? 0 : 2
      expect(tracker.update(next)).toBe(1)
    }
    expect(tracker.getState().multi).toBe(true)
  })

  it('ignores non-finite inputs without mutating state', () => {
    const tracker = new DimensionReliability()
    tracker.update(0)
    tracker.update(1)
    const before = tracker.getState()
    expect(tracker.update(Number.NaN)).toBeCloseTo(tracker.weight(), 12)
    expect(tracker.update(Number.POSITIVE_INFINITY)).toBeCloseTo(tracker.weight(), 12)
    expect(tracker.update(Number.NEGATIVE_INFINITY)).toBeCloseTo(tracker.weight(), 12)
    expect(tracker.getState()).toEqual(before)
  })

  it('treats non-finite input before the first sample as a no-op', () => {
    const tracker = new DimensionReliability()
    expect(tracker.update(Number.NaN)).toBe(1)
    expect(tracker.getState().samples).toBe(0)
  })

  it('resets all state', () => {
    const tracker = new DimensionReliability()
    tracker.update(0)
    tracker.update(1)
    tracker.update(0)
    tracker.reset()
    expect(tracker.getState()).toEqual({
      version: 1,
      first: null,
      second: null,
      multi: false,
      last: null,
      changes: 0,
      samples: 0,
    })
    expect(tracker.weight()).toBe(1)
  })

  it('round-trips serialized state and continues identically', () => {
    const source = new DimensionReliability()
    const values = [0, 1, 1, 0, 1, 0, 0, 1, 1, 0]
    for (const value of values) source.update(value)
    const state = JSON.parse(JSON.stringify(source.getState())) as DimensionReliabilityState
    const restored = new DimensionReliability()
    restored.setState(state)
    expect(restored.getState()).toEqual(source.getState())
    expect(restored.weight()).toBe(source.weight())
    for (const value of [1, 0, 1, 1, 0, 1]) {
      expect(restored.update(value)).toBe(source.update(value))
    }
  })

  it('restores a multi-valued snapshot with unit weight', () => {
    const tracker = new DimensionReliability()
    tracker.setState({
      version: 1,
      first: 1,
      second: 2,
      multi: true,
      last: 3,
      changes: 4,
      samples: 5,
    })
    expect(tracker.weight()).toBe(1)
    expect(tracker.update(4)).toBe(1)
  })

  it('falls back to fresh state for malformed snapshots', () => {
    const invalid: unknown[] = [
      undefined,
      null,
      'state',
      42,
      [],
      {},
      { samples: -1, changes: 0 },
      { samples: 1.5, changes: 0 },
      { samples: '2', changes: 0 },
      { samples: 2, changes: -1 },
      { samples: 2, changes: 0.5 },
      { samples: 2, changes: '1' },
      { samples: 0, changes: 0, first: 1 },
      { samples: 3, changes: 1, first: null },
    ]
    for (const candidate of invalid) {
      const tracker = new DimensionReliability()
      tracker.update(0)
      tracker.update(1)
      tracker.setState(candidate)
      expect(tracker.getState()).toEqual({
        version: 1,
        first: null,
        second: null,
        multi: false,
        last: null,
        changes: 0,
        samples: 0,
      })
      expect(tracker.weight()).toBe(1)
    }
  })

  it('sanitizes non-finite fields and clamps an excessive change count', () => {
    const tracker = new DimensionReliability()
    tracker.setState({
      version: 1,
      first: 2,
      second: Number.NaN,
      multi: 'yes',
      last: Number.POSITIVE_INFINITY,
      changes: 99,
      samples: 5,
    } as unknown)
    const state = tracker.getState()
    expect(state.first).toBe(2)
    expect(state.second).toBeNull()
    expect(state.multi).toBe(false)
    expect(state.last).toBeNull()
    expect(state.changes).toBe(4)
    expect(state.samples).toBe(5)
    expect(tracker.weight()).toBeCloseTo(1 / (1 + 4 / 4 / BINARY_CHATTER_TAU), 12)
  })

  it('treats a single restored sample as unit weight', () => {
    const tracker = new DimensionReliability()
    tracker.setState({
      version: 1,
      first: 1,
      second: null,
      multi: false,
      last: 1,
      changes: 0,
      samples: 1,
    })
    expect(tracker.weight()).toBe(1)
    expect(tracker.update(1)).toBe(1)
    expect(tracker.update(0)).toBeLessThan(1)
  })
})
