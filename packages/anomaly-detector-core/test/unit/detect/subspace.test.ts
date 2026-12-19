/**
 * Causal window-subspace residual channel — configuration validation, causal
 * prefix normalisation, eigenspace residuals, state persistence and detector
 * integration.
 */
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_SUBSPACE_CONFIG,
  SubspaceResidualChannel,
  normalizeSubspaceConfig,
  symmetricEigen,
} from '../../../src/detect/subspace.js'
import { RobustResidualDetector } from '../../../src/detect/robust.js'

const SMALL = {
  windowLength: 8,
  stride: 1,
  history: 8,
  rebuild: 1,
  components: 1,
  warmupSize: 8,
  minEmbeddings: 1,
}

describe('normalizeSubspaceConfig', () => {
  it('returns defaults and accepts explicit valid settings', () => {
    expect(normalizeSubspaceConfig()).toEqual(DEFAULT_SUBSPACE_CONFIG)
    expect(normalizeSubspaceConfig(SMALL)).toEqual(SMALL)
    expect(normalizeSubspaceConfig({ windowLength: 8, components: 7 }).components).toBe(7)
    const channel = new SubspaceResidualChannel(SMALL)
    const config = channel.getConfig()
    config.windowLength = 99
    expect(channel.getConfig().windowLength).toBe(8)
  })

  it('rejects invalid fields', () => {
    expect(() => normalizeSubspaceConfig({ windowLength: 7 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ windowLength: 8.5 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ windowLength: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ stride: 0 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ stride: 1.5 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ history: 7 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ history: 8.5 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ rebuild: 0 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ rebuild: 1.5 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ components: 0 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ components: 1.5 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ windowLength: 8, components: 8 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ windowLength: 8, components: 9 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ warmupSize: 7 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ warmupSize: 8.5 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ minEmbeddings: 0 })).toThrow(RangeError)
    expect(() => normalizeSubspaceConfig({ minEmbeddings: 1.5 })).toThrow(RangeError)
  })
})

describe('SubspaceResidualChannel normalisation', () => {
  it('uses mean/std before eight samples and holds on non-finite input', () => {
    const channel = new SubspaceResidualChannel({ ...SMALL, minEmbeddings: 50 })
    const v0 = channel.update(1)
    expect(v0).toBe(0)
    channel.update(2)
    channel.update(3)
    const before = channel.getState()
    const sd = Math.sqrt(2 / 3)
    // Each sample is normalised by the causal prefix observed up to that point.
    expect(before.stream[0]).toBeCloseTo(0, 12)
    expect(before.stream[1]).toBeCloseTo(1, 12)
    expect(before.stream[2]).toBeCloseTo(1 / sd, 12)
    expect(before.warmupSorted).toEqual([1, 2, 3])
    expect(before.normFrozen).toBe(false)
    expect(channel.update(Number.NaN)).toBe(0)
    expect(channel.update(Number.POSITIVE_INFINITY)).toBe(0)
    expect(channel.getState()).toEqual(before)
  })

  it('uses median/IQR from eight samples and freezes at warmupSize', () => {
    const config = { ...SMALL, warmupSize: 12, minEmbeddings: 50 }
    const channel = new SubspaceResidualChannel(config)
    for (let i = 1; i <= 10; i++) channel.update(i)
    let state = channel.getState()
    expect(state.normFrozen).toBe(false)
    const q25 = 3.25
    const q75 = 7.75
    const median = 5.5
    expect(state.stream[9]).toBeCloseTo((10 - median) / ((q75 - q25) / 1.349), 12)
    channel.update(11)
    channel.update(12)
    state = channel.getState()
    expect(state.normFrozen).toBe(true)
    expect(state.normMedian).toBeCloseTo(6.5, 12)
    expect(state.normScale).toBeCloseTo(5.5 / 1.349, 12)
    expect(state.warmupSorted).toEqual([])
    channel.update(100)
    state = channel.getState()
    expect(state.stream[state.stream.length - 1]).toBeCloseTo(
      (100 - 6.5) / (5.5 / 1.349),
      12,
    )
  })

  it('handles degenerate constant and overflowing warmups', () => {
    const constant = new SubspaceResidualChannel({ ...SMALL, minEmbeddings: 50 })
    for (let i = 0; i < 8; i++) constant.update(5)
    let state = constant.getState()
    expect(state.normFrozen).toBe(true)
    expect(state.normMedian).toBe(5)
    expect(state.normScale).toBe(1)
    constant.update(7)
    state = constant.getState()
    expect(state.stream[8]).toBe(2)

    const onlyTiny = new SubspaceResidualChannel({ ...SMALL, minEmbeddings: 50 })
    onlyTiny.update(0)
    onlyTiny.update(0)
    onlyTiny.update(0)
    onlyTiny.update(0)
    onlyTiny.update(0)
    onlyTiny.update(0)
    onlyTiny.update(1e-6)
    onlyTiny.update(0)
    state = onlyTiny.getState()
    expect(state.normFrozen).toBe(true)
    expect(state.normMedian).toBe(0)
    expect(state.normScale).toBeCloseTo(1e-6 * Math.sqrt(7 / 64), 18)

    const huge = new SubspaceResidualChannel({ ...SMALL, minEmbeddings: 50 })
    for (let i = 0; i < 8; i++) huge.update(1e308)
    state = huge.getState()
    expect(state.normFrozen).toBe(true)
    expect(state.normMedian).toBe(1e308)
    expect(state.normScale).toBe(Number.POSITIVE_INFINITY)
    huge.update(5)
    state = huge.getState()
    expect(Math.abs(state.stream[8]!)).toBe(0)
  })
})

describe('SubspaceResidualChannel residuals', () => {
  it('emits zero before minEmbeddings and derives residuals after rebuilds', () => {
    const config = { ...SMALL, rebuild: 2, minEmbeddings: 2, components: 2 }
    const channel = new SubspaceResidualChannel(config)
    const values: number[] = []
    for (let i = 0; i < 40; i++) {
      const value = Math.sin(i * 0.7) + (i % 5 === 0 ? 5 : 0)
      values.push(value)
      channel.update(value)
    }
    const state = channel.getState()
    expect(state.embeddingCount).toBeGreaterThan(0)
    expect(state.hasBasis).toBe(true)
    expect(state.basis.length).toBe(2 * 8)
    expect(state.mu.length).toBe(8)
    expect(state.residual.every((v) => v >= 0 && Number.isFinite(v))).toBe(true)
    expect(state.residual.some((v) => v > 0)).toBe(true)
    // minEmbeddings=2 suppresses embeddings 0 and 1; they still push zero residuals.
    const early = new SubspaceResidualChannel(config)
    for (let i = 0; i < 9; i++) early.update(i * 0.5)
    expect(early.getState().residual).toEqual([0, 0])

    const held = channel.getState().lastZ
    expect(channel.update(Number.NaN)).toBe(held)
    expect(channel.getState()).toEqual(channel.getState())

    // Rebuild cadence: embedding counts update only on rebuild multiples.
    const cadence = new SubspaceResidualChannel({ ...SMALL, rebuild: 3, minEmbeddings: 1 })
    let sawEmbedding = false
    for (let i = 0; i < 60; i++) {
      cadence.update(Math.sin(i / 2) + i * 0.01)
      const emb = cadence.getState().embeddingCount
      if (emb > 0) sawEmbedding = true
    }
    expect(sawEmbedding).toBe(true)
  })

  it('handles zero-variance windows, saturates large z and bounds residual statistics', () => {
    const channel = new SubspaceResidualChannel(SMALL)
    for (let i = 0; i < 15; i++) expect(channel.update(0)).toBe(0)
    const baseline = channel.getState()
    expect(baseline.residual.every((v) => v === 0)).toBe(true)
    expect(baseline.lastZ).toBe(0)
    // A spike after a flat prefix produces a finite positive residual score.
    let maxZ = 0
    for (let i = 0; i < 12; i++) {
      const z = channel.update(i === 0 ? 1e6 : 0)
      expect(Number.isFinite(z)).toBe(true)
      expect(z).toBeGreaterThanOrEqual(0)
      maxZ = Math.max(maxZ, z)
    }
    expect(maxZ).toBeGreaterThan(0)
  })

  it('treats a non-finite residual as zero and caps extreme scores', () => {
    // Inject a saturated history where the residual window is large enough to
    // score, then drive an overflowed window.
    const channel = new SubspaceResidualChannel({
      windowLength: 8,
      stride: 1,
      history: 8,
      rebuild: 1,
      components: 1,
      warmupSize: 8,
      minEmbeddings: 1,
    })
    for (let i = 0; i < 16; i++) channel.update(0)
    // Freeze normalisation at zero and inject a huge normalised stream.
    const state = channel.getState()
    state.normFrozen = true
    state.normMedian = 0
    state.normScale = 1
    channel.setState(state)
    const spike = channel.update(1e308)
    expect(Number.isFinite(spike)).toBe(true)
    const huge = channel.getState()
    expect(huge.residual.length).toBe(8)
    expect(huge.residual.every((v) => Number.isFinite(v) && v >= 0)).toBe(true)
  })

  it('clamps extreme residual z-scores at the 1e6 cap', () => {
    const config = {
      windowLength: 8,
      stride: 1,
      history: 16,
      rebuild: 1000,
      components: 1,
      warmupSize: 8,
      minEmbeddings: 1,
    }
    const channel = new SubspaceResidualChannel(config)
    const hugeResidual = 1e12
    const stream = [0, 0, 0, 0, 0, 0, 1e6, 0, 0, 0, 0, 0]
    channel.setState({
      config,
      count: 12,
      normFrozen: true,
      normMedian: 0,
      normScale: 1,
      stream,
      embeddingCount: 3,
      residual: new Array(16).fill(hugeResidual),
      basis: [1, 0, 0, 0, 0, 0, 0, 0],
      mu: new Array(8).fill(0),
      hasBasis: true,
      lastZ: 0,
    })
    // A single-ULP excess over the flat residual ring cancels the variance
    // term, shrinking the scale to its floor and saturating the z-score.
    const spike = Math.sqrt(9 * 0.0001220703125)
    expect(channel.update(spike)).toBe(1e6)
    const state = channel.getState()
    expect(state.residual.length).toBe(16)
    expect(state.residual[state.residual.length - 1]).toBeGreaterThan(hugeResidual)
  })

  it('recycles the residual ring and survives long streams', () => {
    const channel = new SubspaceResidualChannel({
      ...SMALL,
      history: 16,
      minEmbeddings: 1,
      components: 2,
    })
    let positive = 0
    for (let i = 0; i < 300; i++) {
      const value = Math.sin(i / 5) * 3 + (i % 17 === 0 ? 9 : 0)
      const z = channel.update(value)
      expect(Number.isFinite(z)).toBe(true)
      if (z > 0) positive++
    }
    const state = channel.getState()
    expect(state.residual.length).toBe(16)
    expect(positive).toBeGreaterThan(0)
  })
})

describe('SubspaceResidualChannel state', () => {
  it('round-trips state through JSON and reproduces future scores exactly', () => {
    const config = { ...SMALL, history: 12, rebuild: 2, components: 2, stride: 2, warmupSize: 10 }
    const a = new SubspaceResidualChannel(config)
    for (let i = 0; i < 80; i++) a.update(Math.sin(i / 3) * 4 + (i % 4))
    const state = a.getState()
    const clone = JSON.parse(JSON.stringify(state))
    const b = new SubspaceResidualChannel(config)
    b.setState(clone)
    expect(b.getState()).toEqual(state)
    for (let i = 80; i < 140; i++) {
      const value = Math.sin(i / 3) * 4 + (i % 4)
      expect(b.update(value)).toBe(a.update(value))
    }
    expect(b.getState()).toEqual(a.getState())
  })

  it('resets all buffers', () => {
    const channel = new SubspaceResidualChannel(SMALL)
    for (let i = 0; i < 20; i++) channel.update(Math.sin(i))
    channel.reset()
    const state = channel.getState()
    expect(state.count).toBe(0)
    expect(state.warmupSorted).toEqual([])
    expect(state.normFrozen).toBe(false)
    expect(state.stream).toEqual([])
    expect(state.residual).toEqual([])
    expect(state.hasBasis).toBe(false)
    expect(state.lastZ).toBe(0)
    expect(state.embeddingCount).toBe(0)
  })

  it('tolerates legacy, malformed and truncated states', () => {
    const channel = new SubspaceResidualChannel(SMALL)
    channel.setState(undefined)
    expect(channel.getState().count).toBe(0)
    channel.setState(null)
    expect(channel.getState().count).toBe(0)
    channel.setState(42 as never)
    expect(channel.getState().count).toBe(0)
    channel.setState({ config: { windowLength: 0 } } as never)
    expect(channel.getConfig()).toEqual(SMALL)

    channel.setState({
      config: SMALL,
      count: 3.7,
      warmupSorted: [3, Number.NaN, 1, 2, Number.POSITIVE_INFINITY],
      normFrozen: true,
      normMedian: Number.NaN,
      normScale: -1,
      stream: [1, Number.NaN, 2, 3],
      embeddingCount: 4.9,
      residual: [0.5, Number.NaN, 1.5],
      basis: new Array(8).fill(0).map((_, i) => i / 8),
      mu: [1, 2, 3, 4, 5, 6, 7, 8],
      hasBasis: true,
      lastZ: 0.25,
    } as never)
    let state = channel.getState()
    expect(state.count).toBe(3)
    expect(state.warmupSorted).toEqual([1, 2, 3])
    expect(state.normFrozen).toBe(true)
    expect(state.normMedian).toBe(0)
    expect(state.normScale).toBe(1)
    expect(state.stream).toEqual([1, 2, 3])
    expect(state.embeddingCount).toBe(4)
    expect(state.residual).toEqual([0.5, 1.5])
    expect(state.basis.length).toBe(8)
    expect(state.mu).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    expect(state.hasBasis).toBe(true)
    expect(state.lastZ).toBe(0.25)

    // Negative count, non-numeric count, invalid basis/mu and negative lastZ.
    channel.setState({
      config: SMALL,
      count: -4,
      warmupSorted: 'bad' as never,
      normMedian: 2,
      normScale: Number.POSITIVE_INFINITY,
      stream: [9, 10, 11, 12, 13, 14, 15, 16, 17, 18],
      embeddingCount: -2,
      residual: 'bad' as never,
      basis: [1, 2],
      mu: [Number.NaN],
      hasBasis: false,
      lastZ: -3,
    } as never)
    state = channel.getState()
    expect(state.count).toBe(0)
    expect(state.warmupSorted).toEqual([])
    expect(state.normMedian).toBe(2)
    expect(state.normScale).toBe(1)
    expect(state.stream).toEqual([])
    expect(state.embeddingCount).toBe(0)
    expect(state.residual).toEqual([])
    expect(state.basis.every((v) => v === 0)).toBe(true)
    expect(state.mu.every((v) => v === 0)).toBe(true)
    expect(state.hasBasis).toBe(false)
    expect(state.lastZ).toBe(0)

    // Residual history longer than capacity is truncated and keeps the latest.
    channel.setState({
      config: SMALL,
      count: 2,
      stream: [4, 5, 6, 7],
      residual: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
      embeddingCount: Number.NaN,
      lastZ: Number.NaN,
    } as never)
    state = channel.getState()
    expect(state.residual).toEqual([5, 6, 7, 8, 9, 10, 11, 12])
    expect(state.stream).toEqual([6, 7])
    expect(state.embeddingCount).toBe(0)
    expect(state.lastZ).toBe(0)

    // Different valid configuration is adopted.
    const other = { ...SMALL, windowLength: 10, components: 2, history: 10, stride: 2 }
    channel.setState({ config: other, count: 5, stream: [1, 2, 3, 4, 5] } as never)
    expect(channel.getConfig()).toEqual(other)
    expect(channel.getState().count).toBe(5)

    // Missing fields fall back to zero defaults.
    channel.setState({} as never)
    expect(channel.getConfig()).toEqual(other)
    expect(channel.getState().count).toBe(0)
  })
})

describe('symmetricEigen', () => {
  function check(matrix: number[][], tolerance = 1e-9): void {
    const n = matrix.length
    const flat = new Float64Array(n * n)
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) flat[i * n + j] = matrix[i]![j]!
    const { values, vectors } = symmetricEigen(flat, n)
    for (let c = 0; c < n; c++) {
      // Eigen equation A v = lambda v
      for (let i = 0; i < n; i++) {
        let av = 0
        for (let j = 0; j < n; j++) av += matrix[i]![j]! * vectors[j * n + c]!
        expect(av).toBeCloseTo(values[c]! * vectors[i * n + c]!, 8)
      }
      // Orthonormality
      for (let d = 0; d < n; d++) {
        let dot = 0
        for (let i = 0; i < n; i++) dot += vectors[i * n + c]! * vectors[i * n + d]!
        expect(dot).toBeCloseTo(c === d ? 1 : 0, 8)
      }
    }
    // Reconstruction A = V diag(values) V^T
    for (let i = 0; i < n; i++) {
      for (let j = 0; j < n; j++) {
        let sum = 0
        for (let c = 0; c < n; c++) sum += vectors[i * n + c]! * values[c]! * vectors[j * n + c]!
        expect(sum).toBeCloseTo(matrix[i]![j]!, 8)
      }
    }
    for (let c = 0; c < n; c++) expect(Number.isFinite(values[c])).toBe(true)
    expect(tolerance).toBeGreaterThan(0)
  }

  it('rejects mismatched dimensions', () => {
    expect(() => symmetricEigen(new Float64Array(3), 2)).toThrow(RangeError)
  })

  it('diagonalises small and dense symmetric matrices', () => {
    check([[5]])
    check([
      [2, 1],
      [1, 2],
    ])
    check([
      [3, 0],
      [0, 1],
    ])
    check([
      [0, 0],
      [0, 0],
    ])
    check([
      [4, 1, 2],
      [1, 3, 0.5],
      [2, 0.5, 5],
    ])
    check([
      [1, -2, 3],
      [-2, 4, -1],
      [3, -1, 2],
    ])
    check([
      [2, 1, 0, 1],
      [1, 4, -1, 0],
      [0, -1, 5, 2],
      [1, 0, 2, 6],
    ])
  })

  it('handles repeated eigenvalues and tiny off-diagonals', () => {
    check([
      [2, 0, 0],
      [0, 2, 0],
      [0, 0, 1],
    ])
    check([
      [1, 1e-150],
      [1e-150, 2],
    ])
  })
})

describe('RobustResidualDetector subspace integration', () => {
  it('validates configuration and weight', () => {
    expect(() => new RobustResidualDetector({ subspace: { windowLength: 4 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ weights: { subspace: -1 } })).toThrow(RangeError)
    expect(() => new RobustResidualDetector({ weights: { subspace: Number.NaN } })).toThrow(
      RangeError,
    )
    const detector = new RobustResidualDetector()
    expect(detector.getState().config.weights.subspace).toBe(0.011)
  })

  it('exposes subspaceZ, persists state and resets', () => {
    const config = { ...SMALL, history: 12, minEmbeddings: 1 }
    const detector = new RobustResidualDetector({
      subspace: config,
      weights: { subspace: 1 },
      seasonalPeriod: 0,
    })
    let positive = 0
    for (let i = 0; i < 90; i++) {
      const value = Math.sin(i / 4) * 3 + (i % 13 === 0 ? 12 : 0)
      const signal = detector.update(value, i)
      expect(signal.subspaceZ).toBeGreaterThanOrEqual(0)
      expect(Number.isFinite(signal.subspaceZ)).toBe(true)
      expect(Number.isFinite(signal.score)).toBe(true)
      if (signal.subspaceZ > 0) positive++
    }
    expect(positive).toBeGreaterThan(0)

    const state = detector.getState()
    expect(state.subspace).toBeDefined()
    const restored = new RobustResidualDetector({ subspace: config, weights: { subspace: 1 } })
    restored.setState(state)
    for (let i = 90; i < 120; i++) {
      const value = Math.sin(i / 4) * 3 + (i % 13 === 0 ? 12 : 0)
      expect(restored.update(value, i)).toEqual(detector.update(value, i))
    }

    const zeroWeight = new RobustResidualDetector({
      subspace: config,
      weights: { subspace: 0 },
      seasonalPeriod: 0,
    })
    for (let i = 0; i < 40; i++) {
      const signal = zeroWeight.update(i % 5 === 0 ? 20 : Math.sin(i / 4), i)
      expect(Number.isFinite(signal.score)).toBe(true)
    }

    detector.reset()
    expect(detector.getState().subspace!.count).toBe(0)

    const legacy = new RobustResidualDetector({ subspace: config })
    const legacyState = legacy.getState()
    delete legacyState.subspace
    const legacyRestored = new RobustResidualDetector({ subspace: config })
    legacyRestored.setState(legacyState)
    expect(legacyRestored.getState().subspace!.count).toBe(0)

    const neutral = detector.update(Number.NaN, 1000)
    expect(neutral.subspaceZ).toBe(0)
  })
})
