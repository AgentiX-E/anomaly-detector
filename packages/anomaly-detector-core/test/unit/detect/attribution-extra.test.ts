/**
 * Attribution edge branches: empty dims, partial history, non-finite scores.
 */
import { describe, it, expect } from 'vitest'
import { DimensionAttributor } from '../../../src/detect/attribution.js'
import type { DataPoint } from '../../../src/types.js'

const att = new DimensionAttributor()

describe('DimensionAttributor — edge cases', () => {
  it('returns empty for missing or empty dimensions', () => {
    expect(att.compute({ value: 1, timestamp: 1 }, [], [1], 1, () => 0)).toEqual([])
    expect(att.compute({ value: 1, timestamp: 1, dimensions: {} }, [], [1], 1, () => 0)).toEqual([])
  })

  it('handles partial and invalid history dimensions', () => {
    const point: DataPoint = { value: 1, timestamp: 1, dimensions: { a: 10, b: 20 } }
    const context: DataPoint[] = [
      { value: 1, timestamp: 0, dimensions: { a: 1 } },
      { value: 1, timestamp: 0, dimensions: { a: 3, b: 4 } },
      { value: 1, timestamp: 0 },
      { value: 1, timestamp: 0, dimensions: { a: Number.NaN, b: 8 } },
    ]
    const r = att.compute(point, context, [10, 20], 30, (masked) => masked[0]! + masked[1]!)
    expect(r).toHaveLength(2)
    // means: a=(1+3)/2=2, b=(4+8)/2=6
    // baseline=30; masked a=[2,20]->22 delta 8; masked b=[10,6]->16 delta 14
    const byName = Object.fromEntries(r.map((x) => [x.dimension, x]))
    expect(byName.a!.contribution).toBeCloseTo(8 / 22, 6)
    expect(byName.b!.contribution).toBeCloseTo(14 / 22, 6)
    expect(byName.a!.confidence).toBeCloseTo(8 / 30, 6)
  })

  it('tolerates non-finite masked scores and handles empty context means', () => {
    const point: DataPoint = { value: 1, timestamp: 1, dimensions: { a: 10, b: 20 } }
    const r = att.compute(point, [], [10, 20], 5, (masked) => masked[0] === 0 ? Number.NaN : 5)
    expect(r).toHaveLength(2)
    expect(r.every((x) => Number.isFinite(x.contribution) && Number.isFinite(x.confidence))).toBe(true)
  })

  it('returns zero confidence when baseline is zero or non-finite', () => {
    const point: DataPoint = { value: 1, timestamp: 1, dimensions: { a: 1, b: 2 } }
    const zero = att.compute(point, [], [1, 2], 0, () => 0)
    expect(zero.every((x) => x.contribution === 0 && x.confidence === 0)).toBe(true)
    const nan = att.compute(point, [], [1, 2], Number.NaN, () => 0)
    expect(nan.every((x) => x.contribution === 0 && x.confidence === 0)).toBe(true)
  })

  it('single dimension reports full contribution when baseline positive', () => {
    const r1 = att.compute({ value: 1, timestamp: 1, dimensions: { a: 5 } }, [], [5], 2, () => 0)
    expect(r1[0]).toEqual({ dimension: 'a', contribution: 1, confidence: 1 })
    const r0 = att.compute({ value: 1, timestamp: 1, dimensions: { a: 5 } }, [], [5], 0, () => 0)
    expect(r0[0]).toEqual({ dimension: 'a', contribution: 0, confidence: 0 })
  })
})
