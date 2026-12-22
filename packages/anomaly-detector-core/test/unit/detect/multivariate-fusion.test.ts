import { describe, it, expect } from 'vitest'
import {
  DEFAULT_MULTIVARIATE_FUSION_CONFIG,
  fuseMultivariateBaseScore,
  normalizeMultivariateFusionConfig,
} from '../../../src/detect/multivariate-fusion.js'
import { TrcfDetector } from '../../../src/detect/trcf-detector.js'
import { createDetector } from '../../../src/engine.js'
import type { DataPoint } from '../../../src/types.js'

function multivariateDetector(maxWeight: number): TrcfDetector {
  return new TrcfDetector({
    windowSize: 256,
    anomalyRate: 0.005,
    numberOfTrees: 10,
    normalize: true,
    attributionEnabled: false,
    attributionContextSize: 256,
    driftEnabled: false,
    driftDetector: 'adwin',
    robust: true,
    fusion: { maxWeight },
  })
}

function point(timestamp: number, a: number, b: number): DataPoint {
  return { value: (a + b) / 2, timestamp, dimensions: { a, b } }
}

describe('multivariate fusion configuration', () => {
  it('defaults to 0.35 max weight', () => {
    expect(DEFAULT_MULTIVARIATE_FUSION_CONFIG.maxWeight).toBe(0.35)
    expect(normalizeMultivariateFusionConfig()).toEqual({ maxWeight: 0.35 })
    expect(normalizeMultivariateFusionConfig(null)).toEqual({ maxWeight: 0.35 })
    expect(normalizeMultivariateFusionConfig({})).toEqual({ maxWeight: 0.35 })
  })

  it('accepts custom weights at both boundaries', () => {
    expect(normalizeMultivariateFusionConfig({ maxWeight: 0 })).toEqual({ maxWeight: 0 })
    expect(normalizeMultivariateFusionConfig({ maxWeight: 0.75 })).toEqual({ maxWeight: 0.75 })
    expect(normalizeMultivariateFusionConfig({ maxWeight: 1 })).toEqual({ maxWeight: 1 })
  })

  it('rejects out-of-range and non-finite weights', () => {
    expect(() => normalizeMultivariateFusionConfig({ maxWeight: -0.01 })).toThrow(RangeError)
    expect(() => normalizeMultivariateFusionConfig({ maxWeight: 1.01 })).toThrow(RangeError)
    expect(() => normalizeMultivariateFusionConfig({ maxWeight: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeMultivariateFusionConfig({ maxWeight: Number.POSITIVE_INFINITY })).toThrow(
      RangeError,
    )
  })

  it('fuses max and mean with the configured weight', () => {
    expect(fuseMultivariateBaseScore(4, 1)).toBeCloseTo(0.35 * 4 + 0.65 * 1, 12)
    expect(fuseMultivariateBaseScore(4, 1, { maxWeight: 0 })).toBe(1)
    expect(fuseMultivariateBaseScore(4, 1, { maxWeight: 1 })).toBe(4)
    expect(fuseMultivariateBaseScore(2.5, 2.5, { maxWeight: 0.35 })).toBeCloseTo(2.5, 12)
  })

  it('passes the configured weight through createDetector without error', () => {
    const detector = createDetector({
      detector: { type: 'trcf', trcf: { fusion: { maxWeight: 0.5 } } },
    })
    expect(detector).toBeDefined()
  })

  it('rejects invalid weights at construction and state restore', () => {
    expect(() => multivariateDetector(1.5)).toThrow(RangeError)
    const detector = multivariateDetector(0.5)
    detector.detect(point(1_700_000_000_000, 1, 2), [])
    const state = JSON.parse(new TextDecoder().decode(detector.getState()))
    state.config.fusion = { maxWeight: -0.5 }
    const encoded = new TextEncoder().encode(JSON.stringify(state))
    expect(() => multivariateDetector(0.5).setState(encoded)).toThrow(RangeError)
  })

  it('weights the maximum dimension score more strongly as maxWeight rises', () => {
    const maxDetector = multivariateDetector(1)
    const meanDetector = multivariateDetector(0)
    let maxScore = 0
    let meanScore = 0
    for (let i = 0; i < 80; i++) {
      const timestamp = 1_700_000_000_000 + i * 60_000
      const a = 50 + Math.sin(i / 4) * 2 + (i === 79 ? 40 : 0)
      const b = 20 + Math.cos(i / 5) * 1.5
      maxScore = maxDetector.detect(point(timestamp, a, b), []).score
      meanScore = meanDetector.detect(point(timestamp, a, b), []).score
    }
    expect(maxScore).toBeGreaterThan(meanScore)
  })

  it('is invariant to maxWeight when all dimensions agree', () => {
    const maxDetector = multivariateDetector(1)
    const meanDetector = multivariateDetector(0)
    let maxScore = 0
    let meanScore = 0
    for (let i = 0; i < 40; i++) {
      const timestamp = 1_700_000_000_000 + i * 60_000
      const value = 10 + Math.sin(i / 3) * 2
      maxScore = maxDetector.detect(point(timestamp, value, value), []).score
      meanScore = meanDetector.detect(point(timestamp, value, value), []).score
    }
    expect(maxScore).toBeCloseTo(meanScore, 12)
  })

  it('persists the configured weight across getState/setState', () => {
    const source = multivariateDetector(0.5)
    for (let i = 0; i < 40; i++) {
      source.detect(point(1_700_000_000_000 + i * 60_000, 50 + i * 0.1, 20 - i * 0.05), [])
    }
    const restored = multivariateDetector(0.9)
    restored.setState(source.getState())
    const state = JSON.parse(new TextDecoder().decode(restored.getState()))
    expect(state.config.fusion).toEqual({ maxWeight: 0.5 })
    const next = point(1_700_000_000_000 + 40 * 60_000, 54, 18)
    expect(restored.detect(next, []).score).toBe(source.detect(next, []).score)
  })
})
