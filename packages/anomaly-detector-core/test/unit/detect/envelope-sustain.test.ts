/**
 * Sustained-evidence envelope in the multivariate envelope channel:
 * configuration, promotion semantics, state round-trip and legacy restore.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_ENVELOPE_CONFIG,
  MultivariateEnvelopeChannel,
  normalizeEnvelopeConfig,
  type EnvelopeConfigInput,
  type EnvelopeState,
} from '../../../src/detect/envelope.js'
import { TrcfDetector } from '../../../src/detect/index.js'

const BASE: EnvelopeConfigInput = {
  warmupSize: 8,
  calibrationSplit: 12,
  calibrationSize: 16,
  smoothing: 1,
  activityThreshold: 0.01,
  activityFloor: 0.05,
  activityPrior: 4,
  activityPower: 2,
  scaleFloor: 1e-3,
  maxExcess: 10,
  quantile: 0.01,
  rateAlpha: 0.01,
  rateScale: 0.05,
  minIqrRatio: 1e-9,
  percentileWindow: 32,
  percentileDetrendWindow: 4,
  percentileScoreGain: 0,
}

describe('sustained-evidence envelope', () => {
  it('exposes and validates the sustain window and strength', () => {
    expect(DEFAULT_ENVELOPE_CONFIG.sustainWindow).toBe(512)
    expect(DEFAULT_ENVELOPE_CONFIG.sustainStrength).toBe(0.4)
    expect(normalizeEnvelopeConfig({ sustainWindow: 1 }).sustainWindow).toBe(1)
    expect(normalizeEnvelopeConfig({ sustainStrength: 0 }).sustainStrength).toBe(0)
    expect(normalizeEnvelopeConfig({ sustainStrength: 1 }).sustainStrength).toBe(1)
    expect(() => normalizeEnvelopeConfig({ sustainWindow: 0 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ sustainWindow: 1.5 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ sustainWindow: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ sustainStrength: -0.01 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ sustainStrength: 1.01 })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ sustainStrength: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeEnvelopeConfig({ sustainStrength: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    )
  })

  it('promotes dips below the trailing mean but keeps onsets and raw ring values', () => {
    const channel = new MultivariateEnvelopeChannel({
      ...BASE,
      sustainWindow: 2,
      sustainStrength: 0.5,
      percentileGradeWeight: 0,
    })
    const scores = [10, 10, 100, 2, 2].map((base) => channel.updateWithPercentile([1], base, 0))
    expect(scores.map((entry) => entry.score)).toEqual([10, 10, 100, 25.5, 2])
    for (const entry of scores) {
      expect(entry.percentile).toBeGreaterThanOrEqual(0)
      expect(entry.percentile).toBeLessThanOrEqual(1)
    }
    // The ring stores the raw pre-promotion scores, not the promoted output.
    expect(channel.getState().sustainRing).toEqual([2, 2])
    expect(channel.getState().sustainSum).toBe(4)
  })

  it('is the identity when strength is zero while still tracking the ring', () => {
    const channel = new MultivariateEnvelopeChannel({
      ...BASE,
      sustainWindow: 2,
      sustainStrength: 0,
      percentileGradeWeight: 0,
    })
    const bases = [3, 7, 1, 9]
    const scores = bases.map((base) => channel.updateWithPercentile([1], base, 0).score)
    expect(scores).toEqual(bases)
    expect(channel.getState().sustainRing).toEqual([1, 9])
    expect(channel.getState().sustainSum).toBe(10)
  })

  it('round-trips the sustain ring through state serialization', () => {
    const config = { ...BASE, sustainWindow: 3, sustainStrength: 0.5 }
    const original = new MultivariateEnvelopeChannel(config)
    for (let i = 0; i < 14; i++) {
      original.updateWithPercentile([Math.sin(i / 2), i % 3], 1 + (i % 4), 0, i % 2 ? 0.25 : 0)
    }
    const snapshot = original.getState()
    expect(snapshot.sustainRing).toHaveLength(3)
    expect(snapshot.sustainSum).toBeCloseTo(snapshot.sustainRing!.reduce((a, b) => a + b, 0), 12)
    const restored = new MultivariateEnvelopeChannel(config)
    restored.setState(snapshot)
    for (let i = 14; i < 20; i++) {
      const row = [Math.cos(i / 3), i % 2]
      const base = 2 + (i % 3)
      const a = original.updateWithPercentile(row, base, 0, 0.1)
      const b = restored.updateWithPercentile(row, base, 0, 0.1)
      expect(b.score).toBeCloseTo(a.score, 12)
      expect(b.percentile).toBeCloseTo(a.percentile, 12)
    }
  })

  it('restores legacy snapshots without sustain fields and sanitizes malformed rings', () => {
    const config = { ...BASE, sustainWindow: 2, sustainStrength: 0.5 }
    const warm = new MultivariateEnvelopeChannel(config)
    for (let i = 0; i < 10; i++) warm.updateWithPercentile([1, 2], 1 + i, 0)
    const legacy = warm.getState()
    delete legacy.sustainRing
    delete legacy.sustainSum
    const restoredLegacy = new MultivariateEnvelopeChannel(config)
    restoredLegacy.setState(legacy)
    expect(restoredLegacy.getState().sustainRing).toEqual([])
    expect(restoredLegacy.getState().sustainSum).toBe(0)
    const next = new MultivariateEnvelopeChannel(config)
    const clean = warm.getState()
    clean.sustainRing = []
    delete clean.sustainSum
    next.setState(clean)
    const a = restoredLegacy.updateWithPercentile([1, 2], 5, 0)
    const b = next.updateWithPercentile([1, 2], 5, 0)
    expect(a.score).toBeCloseTo(b.score, 12)
    expect(a.percentile).toBeCloseTo(b.percentile, 12)

    const malformed = new MultivariateEnvelopeChannel(config)
    malformed.setState({
      ...warm.getState(),
      sustainRing: 'bad' as never,
      sustainSum: Number.NaN,
    } as Partial<EnvelopeState>)
    expect(malformed.getState().sustainRing).toEqual([])
    expect(malformed.getState().sustainSum).toBe(0)

    const filtered = new MultivariateEnvelopeChannel(config)
    filtered.setState({
      ...warm.getState(),
      sustainRing: [1, Number.NaN, 2, 3, 4],
      sustainSum: Number.NaN,
    } as Partial<EnvelopeState>)
    expect(filtered.getState().sustainRing).toEqual([3, 4])
    expect(filtered.getState().sustainSum).toBe(7)
  })

  it('restores the sustain ring in the warmup branch', () => {
    const config = { ...BASE, sustainWindow: 4, sustainStrength: 0.5 }
    const channel = new MultivariateEnvelopeChannel(config)
    channel.updateWithPercentile([1, 2], 1, 0)
    channel.updateWithPercentile([1, 2], 2, 0)
    const snapshot = channel.getState()
    expect(snapshot.quantilesReady).toBe(false)
    snapshot.sustainRing = [1, 2]
    snapshot.sustainSum = 3
    const restored = new MultivariateEnvelopeChannel(config)
    restored.setState(snapshot)
    expect(restored.getState().sustainRing).toEqual([1, 2])
    expect(restored.getState().sustainSum).toBe(3)
    const a = channel.updateWithPercentile([1, 2], 3, 0)
    const b = restored.updateWithPercentile([1, 2], 3, 0)
    expect(b.score).toBe(a.score)
  })

  it('is wired through TrcfDetector envelope configuration and state', () => {
    const detector = new TrcfDetector({
      windowSize: 32,
      attributionEnabled: false,
      driftEnabled: false,
      envelope: { ...BASE, sustainWindow: 4, sustainStrength: 0.3 },
    })
    for (let i = 0; i < 24; i++) {
      const result = detector.detect(
        { value: i, timestamp: 1000 + i, dimensions: { a: Math.sin(i / 2), b: i % 3 } },
        [],
      )
      expect(Number.isFinite(result.score)).toBe(true)
    }
    const state = detector.getState()
    const restored = new TrcfDetector({
      windowSize: 32,
      attributionEnabled: false,
      driftEnabled: false,
      envelope: { ...BASE, sustainWindow: 4, sustainStrength: 0.3 },
    })
    restored.setState(state)
    const probe = { value: 24, timestamp: 1024, dimensions: { a: 0.5, b: 1 } }
    expect(restored.detect(probe, []).score).toBeCloseTo(detector.detect(probe, []).score, 12)
  })
})
