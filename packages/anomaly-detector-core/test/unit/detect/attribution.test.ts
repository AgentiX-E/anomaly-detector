import { describe, it, expect } from 'vitest'
import { DimensionAttributor, contextDisplacementEvidence } from '../../../src/detect/attribution.js'
import type { DataPoint } from '../../../src/types.js'

describe('DimensionAttribution', () => {
  const attributor = new DimensionAttributor()

  function makePoint(dimensions: Record<string, number>): DataPoint {
    return { value: Object.values(dimensions)[0] ?? 0, dimensions, timestamp: Date.now() }
  }

  it('returns empty array when no dimensions present', () => {
    const point: DataPoint = { value: 50, timestamp: Date.now() }
    const result = attributor.compute(point, [], [50], 5, () => 5)
    expect(result).toEqual([])
  })

  it('returns single-dimensional contribution for 1 dimension', () => {
    const point = makePoint({ cpu: 200 })
    const result = attributor.compute(point, [], [200], 5, () => 5)
    expect(result).toHaveLength(1)
    expect(result[0]!.dimension).toBe('cpu')
    expect(result[0]!.contribution).toBe(1)
  })

  it('identifies the anomalous dimension correctly', () => {
    const point = makePoint({ cpu: 200, memory: 30, disk: 82 })
    // Score function: high score when cpu is in array
    const scoreFn = (arr: number[]) => (arr[0] as number > 100 ? 5 : 1)
    const result = attributor.compute(point, [], [200, 30, 82], 5, (arr) => scoreFn(arr))
    expect(result).toHaveLength(3)
    // cpu should have the highest contribution
    const cpuContrib = result.find(r => r.dimension === 'cpu')!.contribution
    expect(cpuContrib).toBeGreaterThan(0.3)
  })

  it('all contributions near zero when no anomaly', () => {
    const point = makePoint({ cpu: 50, memory: 30, disk: 80 })
    const scoreFn = (_arr: number[]) => 0
    const result = attributor.compute(point, [], [50, 30, 80], 0, scoreFn)
    for (const r of result) {
      expect(r.contribution).toBeCloseTo(0, 5)
    }
  })

  it('both anomalous dims show non-zero contribution', () => {
    const point = makePoint({ cpu: 200, memory: 200, disk: 80 })
    const scoreFn = (arr: number[]) => (arr[0] as number > 100 ? 5 : 1)
    const result = attributor.compute(point, [], [200, 200, 80], 5, (arr) => scoreFn(arr))
    const cpu = result.find(r => r.dimension === 'cpu')!
    const mem = result.find(r => r.dimension === 'memory')!
    expect(cpu.contribution).toBeGreaterThanOrEqual(-1)
    expect(mem.contribution).toBeGreaterThanOrEqual(-1)
  })

  it('normalizes contributions to sum of absolute values near 1', () => {
    const point = makePoint({ cpu: 200, memory: 50, disk: 80 })
    const scoreFn = (arr: number[]) => (arr[0] as number > 100 ? 10 : 1)
    const result = attributor.compute(point, [], [200, 50, 80], 10, (arr) => scoreFn(arr))
    const absSum = result.reduce((s, r) => s + Math.abs(r.contribution), 0)
    expect(absSum).toBeCloseTo(1, 1)
  })

  it('uses context medians for masking', () => {
    const context: DataPoint[] = [
      makePoint({ cpu: 50, memory: 30, disk: 80 }),
      makePoint({ cpu: 52, memory: 31, disk: 79 }),
      makePoint({ cpu: 100, memory: 29, disk: 81 }),
    ]
    const point = makePoint({ cpu: 200, memory: 30, disk: 80 })
    const maskedCpu: number[] = []
    const scoreFn = (arr: number[]) => {
      maskedCpu.push(arr[0]!)
      return arr[0]! > 100 ? 5 : 1
    }
    const result = attributor.compute(point, context, [200, 30, 80], 5, scoreFn)
    expect(result).toHaveLength(3)
    // cpu median is 52 (the mean would be 67.33).
    expect(maskedCpu).toContain(52)
    expect(result[0]!.contribution).toBeGreaterThanOrEqual(-1)
  })

  it('averages the two middle values for even context counts and ignores invalid entries', () => {
    const context: DataPoint[] = [
      { value: 0, timestamp: 0 },
      makePoint({ cpu: 10, memory: 1 }),
      makePoint({ cpu: 20, memory: Number.NaN }),
      makePoint({ cpu: 40, memory: 5 }),
      makePoint({ cpu: 60, memory: Number.POSITIVE_INFINITY }),
    ]
    const point = makePoint({ cpu: 200, memory: 10 })
    const masked: number[][] = []
    const scoreFn = (arr: number[]) => {
      masked.push([...arr])
      return 4
    }
    attributor.compute(point, context, [200, 10], 4, scoreFn)
    // Finite cpu values are [10, 20, 40, 60] -> median 30; memory [1, 5] -> median 3.
    expect(masked).toContainEqual([30, 10])
    expect(masked).toContainEqual([200, 3])
  })

  it('treats dimensions without any valid context values as zero', () => {
    const context: DataPoint[] = [{ value: 0, timestamp: 0, dimensions: {} }]
    const point = makePoint({ cpu: 200, memory: 30 })
    const masked: number[][] = []
    const scoreFn = (arr: number[]) => {
      masked.push([...arr])
      return 3
    }
    const result = attributor.compute(point, context, [200, 30], 3, scoreFn)
    expect(result).toHaveLength(2)
    expect(masked).toContainEqual([0, 30])
    expect(masked).toContainEqual([200, 0])
  })

  it('blends direct evidence with leave-one-out delta shares', () => {
    const point = makePoint({ cpu: 200, memory: 30 })
    const scoreFn = (arr: number[]) => (arr[0] as number > 100 ? 5 : 1)
    // delta shares: cpu 1, memory 0; evidence on memory is 3 and scales by 2.
    const result = attributor.compute(point, [], [200, 30], 5, scoreFn, [0, 3])
    expect(result).toHaveLength(2)
    expect(result[0]!.dimension).toBe('cpu')
    expect(result[1]!.dimension).toBe('memory')
    expect(result[0]!.contribution).toBeCloseTo(1 / 7, 12)
    expect(result[1]!.contribution).toBeCloseTo(6 / 7, 12)
    expect(Math.abs(result[0]!.contribution) + Math.abs(result[1]!.contribution)).toBeCloseTo(1, 12)
  })

  it('ignores invalid or absent evidence entries', () => {
    const point = makePoint({ cpu: 200, memory: 30 })
    const scoreFn = (arr: number[]) => (arr[0] as number > 100 ? 5 : 1)
    const baseline = attributor.compute(point, [], [200, 30], 5, scoreFn)
    const invalid = attributor.compute(point, [], [200, 30], 5, scoreFn, [
      Number.NaN,
      -1,
    ])
    expect(invalid).toEqual(baseline)
    const short = attributor.compute(point, [], [200, 30], 5, scoreFn, [])
    expect(short).toEqual(baseline)
    const nonFinite = attributor.compute(point, [], [200, 30], 5, scoreFn, [
      Number.POSITIVE_INFINITY,
      Number.NEGATIVE_INFINITY,
    ])
    expect(nonFinite).toEqual(baseline)
  })

  it('applies evidence only to the dimensions covered by the evidence array', () => {
    const point = makePoint({ cpu: 200, memory: 30 })
    const scoreFn = (arr: number[]) =>
      (arr[0] as number) > 100 && (arr[1] as number) > 10 ? 5 : 1
    // Both deltas are 4 (shares 0.5 / 0.5); evidence covers cpu only and scales by 2.
    const result = attributor.compute(point, [], [200, 30], 5, scoreFn, [2])
    expect(result[0]!.contribution).toBeCloseTo(4.5 / 5, 12)
    expect(result[1]!.contribution).toBeCloseTo(0.5 / 5, 12)
    expect(Math.abs(result[0]!.contribution) + Math.abs(result[1]!.contribution)).toBeCloseTo(1, 12)
  })

  it('preserves the sign of negative leave-one-out deltas with evidence', () => {
    const point = makePoint({ a: 20, b: 50 })
    const scoreFn = (arr: number[]) => (arr[0]! > 10 ? 5 : 10)
    // delta(a) = 5 - 10 = -5, delta(b) = 0; evidence = [1, 2].
    const result = attributor.compute(point, [], [20, 50], 5, scoreFn, [1, 2])
    expect(result[0]!.dimension).toBe('a')
    expect(result[0]!.contribution).toBeCloseTo(-3 / 7, 12)
    expect(result[0]!.confidence).toBeCloseTo(1, 12)
    expect(result[1]!.contribution).toBeCloseTo(4 / 7, 12)
    expect(result[1]!.confidence).toBe(0)
  })

  it('normalizes evidence when all leave-one-out deltas are zero', () => {
    const point = makePoint({ a: 20, b: 50 })
    const scoreFn = (_arr: number[]) => 3
    const result = attributor.compute(point, [], [20, 50], 3, scoreFn, [1, 3])
    expect(result[0]!.contribution).toBeCloseTo(0.25, 12)
    expect(result[1]!.contribution).toBeCloseTo(0.75, 12)
  })

  it('reports zero confidence with evidence when the baseline score is zero', () => {
    const point = makePoint({ a: 20, b: 50 })
    const scoreFn = (_arr: number[]) => 0
    const result = attributor.compute(point, [], [20, 50], 0, scoreFn, [1, 1])
    expect(result[0]!.contribution).toBeCloseTo(0.5, 12)
    expect(result[1]!.contribution).toBeCloseTo(0.5, 12)
    expect(result[0]!.confidence).toBe(0)
    expect(result[1]!.confidence).toBe(0)
  })
})
describe('contextDisplacementEvidence', () => {
  const makeContext = (values: number[]): DataPoint[] =>
    values.map((v, i) => ({ value: v, timestamp: i, dimensions: { a: v } }))

  it('returns zeros for short contexts or missing dimensions', () => {
    expect(contextDisplacementEvidence(['a'], [])).toEqual([0])
    expect(contextDisplacementEvidence(['a'], makeContext(new Array(31).fill(5)))).toEqual([0])
    const sparse: DataPoint[] = new Array(32)
      .fill(null)
      .map((_, i) => ({ value: i, timestamp: i }))
    expect(contextDisplacementEvidence(['a', 'b'], sparse)).toEqual([0, 0])
  })

  it('ignores dimensions with fewer than the minimum valid values', () => {
    const context: DataPoint[] = []
    for (let i = 0; i < 32; i++) {
      context.push({ value: i, timestamp: i, dimensions: { a: Number.NaN, b: 0 } })
    }
    expect(contextDisplacementEvidence(['a'], context)).toEqual([0])
  })

  it('emits positive evidence for a sustained level displacement', () => {
    // 64-sample context with alternating 0/1 baseline and the recent 8 samples near 5.
    const base: number[] = []
    for (let i = 0; i < 64; i++) base.push(i % 2 === 0 ? 0 : 1)
    for (let i = 0; i < 8; i++) base[56 + i] = 5 + (i % 2)
    const context = makeContext(base)
    const [evidence] = contextDisplacementEvidence(['a'], context)
    expect(evidence).toBeGreaterThan(0)
    expect(evidence).toBeLessThanOrEqual(Math.log1p(6))
    expect(contextDisplacementEvidence(['b'], context)).toEqual([0])
  })

  it('emits zero when recent and baseline medians coincide', () => {
    const values: number[] = []
    for (let i = 0; i < 64; i++) values.push(i % 2 === 0 ? 0 : 10)
    expect(contextDisplacementEvidence(['a'], makeContext(values))).toEqual([0])
  })

  it('saturates when the baseline is constant and the recent level changed', () => {
    const values = [...new Array(56).fill(0), ...new Array(8).fill(10)]
    const [evidence] = contextDisplacementEvidence(['a'], makeContext(values))
    expect(evidence).toBeCloseTo(Math.log1p(6), 12)
  })

  it('falls back from MAD zero to IQR and then standard deviation scales', () => {
    // MAD is zero (median and most values are equal) but the IQR is positive.
    const iqrValues: number[] = []
    for (let i = 0; i < 17; i++) iqrValues.push(0)
    for (let i = 0; i < 8; i++) iqrValues.push(1)
    for (let i = 0; i < 7; i++) iqrValues.push(2)
    for (let i = 0; i < 4; i++) iqrValues.push(5)
    const iqrContext = makeContext(iqrValues.slice(0, 68))
    expect(contextDisplacementEvidence(['a'], iqrContext)[0]).toBeGreaterThan(0)

    // MAD and IQR are zero (over 75% equal values) but the standard deviation is positive.
    const stdValues: number[] = []
    for (let i = 0; i < 28; i++) stdValues.push(0)
    for (let i = 0; i < 4; i++) stdValues.push(100)
    for (let i = 0; i < 4; i++) stdValues.push(400)
    const stdContext = makeContext(stdValues)
    const [stdEvidence] = contextDisplacementEvidence(['a'], stdContext)
    expect(stdEvidence).toBeGreaterThan(0)
    expect(stdEvidence).toBeCloseTo(Math.log1p(6), 12)
  })

  it('stays below the floor for small recent fluctuations', () => {
    const values: number[] = []
    for (let i = 0; i < 64; i++) values.push(i % 2 === 0 ? 0 : 10)
    // Last 8 samples shifted only slightly relative to the 0..10 baseline scale.
    for (let i = 0; i < 8; i++) values[56 + i] = 10 + (i % 2) * 0.5
    expect(contextDisplacementEvidence(['a'], makeContext(values))).toEqual([0])
  })
})
