/**
 * Drift detector validation, serialization and edge branches.
 */
import { describe, it, expect } from 'vitest'
import { DriftDetector, computeKs } from '../../../src/detect/drift.js'

describe('DriftDetector — validation', () => {
  it('rejects an unknown detector type', () => {
    expect(() => new DriftDetector('bogus' as never)).toThrow(RangeError)
  })

  it('validates config fields', () => {
    expect(() => new DriftDetector('adwin', { minWindowSize: 1 })).toThrow(RangeError)
    expect(() => new DriftDetector('adwin', { delta: 0 })).toThrow(RangeError)
    expect(() => new DriftDetector('adwin', { delta: 1 })).toThrow(RangeError)
    expect(() => new DriftDetector('adwin', { alpha: 0 })).toThrow(RangeError)
    expect(() => new DriftDetector('adwin', { alpha: 1 })).toThrow(RangeError)
    expect(() => new DriftDetector('adwin', { windowSize: 1 })).toThrow(RangeError)
    expect(() => new DriftDetector('adwin', { minWindowSize: 10, maxWindowSize: 5 })).toThrow(RangeError)
  })

  it('ignores non-finite values and defaults timestamps', () => {
    const d = new DriftDetector('adwin')
    expect(d.update(Number.NaN).detected).toBe(false)
    expect(d.update(1).detected).toBe(false)
  })

  it('caps the ADWIN window at maxWindowSize', () => {
    const d = new DriftDetector('adwin', { minWindowSize: 4, maxWindowSize: 5 })
    for (let i = 0; i < 10; i++) d.update(i % 2, i)
    const state = d.getState()
    expect(state.window!.length).toBeLessThanOrEqual(5)
  })

  it('detects an ADWIN level shift with info', () => {
    const d = new DriftDetector('adwin', { minWindowSize: 20, delta: 0.002 })
    let detected = null
    for (let i = 0; i < 100; i++) {
      const r = d.update(i < 30 ? 0 : 100, i)
      if (r.detected) detected = r
    }
    expect(detected).not.toBeNull()
    expect(detected!.info!.detector).toBe('adwin')
    expect(detected!.info!.preDriftMean).toBeLessThan(detected!.info!.postDriftMean)
    expect(detected!.info!.magnitude).toBeGreaterThan(0)
  })
})

describe('DriftDetector — KSWIN and serialization', () => {
  it('detects a KSWIN shift and resets windows', () => {
    const d = new DriftDetector('kswin', { windowSize: 20, alpha: 0.005 })
    let detected = null
    for (let i = 0; i < 120; i++) {
      const r = d.update(i < 40 ? i % 3 : 100 + (i % 3), i)
      if (r.detected) detected = r
    }
    expect(detected).not.toBeNull()
    expect(detected!.info!.detector).toBe('kswin')
    const state = d.getState()
    expect(Array.isArray(state.refWindow)).toBe(true)
    expect(Array.isArray(state.testWindow)).toBe(true)
  })

  it('returns no drift when distributions match', () => {
    const d = new DriftDetector('kswin', { windowSize: 10 })
    for (let i = 0; i < 80; i++) {
      expect(d.update(i % 5, i).detected).toBe(false)
    }
    // No detection path hits the sliding reference update branch.
  })

  it('round-trips ADWIN state and tolerates missing fields', () => {
    const d = new DriftDetector('adwin', { minWindowSize: 5, maxWindowSize: 20 })
    for (let i = 0; i < 15; i++) d.update(i, i)
    const restored = DriftDetector.fromState(d.getState() as unknown as Record<string, unknown>)
    const next = restored.getState()
    expect(next.window).toHaveLength(15)
    const sparse = DriftDetector.fromState({ type: 'adwin', window: [1, Number.NaN, 2] })
    expect(sparse.getState().preDriftMean).toBe(0)
    expect(sparse.getState().window).toEqual([1, 2])
    const defaults = DriftDetector.fromState({ type: 'adwin' })
    expect(defaults.getState().config.minWindowSize).toBe(100)
    expect(defaults.getState().window).toEqual([])
    expect(defaults.getState().driftCount).toBe(0)
    expect(defaults.getState().lastDetectionAt).toBe(0)
  })

  it('restores KSWIN state and handles missing windows', () => {
    const d = new DriftDetector('kswin', { windowSize: 4 })
    for (let i = 0; i < 6; i++) d.update(i, i)
    const restored = DriftDetector.fromState(d.getState() as unknown as Record<string, unknown>)
    expect(restored.getState().refWindow!.length).toBe(4)
    expect(restored.getState().testWindow!.length).toBe(2)
    const empty = DriftDetector.fromState({ type: 'kswin', config: { windowSize: 4 } })
    expect(empty.getState().refWindow).toEqual([])
    expect(empty.getState().testWindow).toEqual([])
    expect(empty.update(1, 1).detected).toBe(false)
  })

  it('resets all state', () => {
    const d = new DriftDetector('adwin', { minWindowSize: 5 })
    for (let i = 0; i < 10; i++) d.update(i, i)
    d.reset()
    expect(d.getState().window).toEqual([])
    expect(d.getState().driftCount).toBe(0)
  })
})

describe('computeKs', () => {
  it('handles empty samples and identical samples', () => {
    expect(computeKs([], [1, 2])).toBe(0)
    expect(computeKs([1, 2], [])).toBe(0)
    expect(computeKs([1, 2, 3], [1, 2, 3])).toBe(0)
    expect(computeKs([1, 1, 1], [2, 2, 2])).toBe(1)
  })
})
