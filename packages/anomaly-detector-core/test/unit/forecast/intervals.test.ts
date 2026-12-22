import { describe, it, expect } from 'vitest'
import {
  capForecastIntervals,
  INTERVAL_DISPERSION_SCALE,
  INTERVAL_HORIZON_GROWTH,
} from '../../../src/forecast/intervals.js'
import { predictWithFallback } from '../../../src/forecast/predict.js'
import { normalizeForecastArray } from '../../../src/forecast/validation.js'

describe('capForecastIntervals', () => {
  it('leaves narrow model intervals untouched and returns copies', () => {
    const lower = [0.5, 1.5]
    const upper = [1.5, 2.5]
    const result = capForecastIntervals(new Float64Array([1, 2, 3]), [1, 2], lower, upper)
    expect(result.lower).toEqual(lower)
    expect(result.upper).toEqual(upper)
    expect(result.lower).not.toBe(lower)
    expect(result.upper).not.toBe(upper)
  })

  it('clamps overly wide lower and upper sides independently, preserving asymmetry', () => {
    // sigma = 1 for [0, 2]; horizon 1 bound = 1.2.
    const result = capForecastIntervals([0, 2], [0], [-100], [0.25])
    const bound = INTERVAL_DISPERSION_SCALE
    expect(result.lower[0]).toBeCloseTo(-bound, 12)
    expect(result.upper[0]).toBeCloseTo(0.25, 12)
    // horizon 2 grows linearly
    const two = capForecastIntervals([0, 2], [0, 0], [-100, -100], [100, 100])
    const bound2 = bound * (1 + INTERVAL_HORIZON_GROWTH)
    expect(two.lower[0]).toBeCloseTo(-bound, 12)
    expect(two.lower[1]).toBeCloseTo(-bound2, 12)
    expect(two.upper[1]).toBeCloseTo(bound2, 12)
  })

  it('collapses intervals when the context has zero dispersion', () => {
    const result = capForecastIntervals([5, 5, 5], [5, 5], [0, 0], [10, 10])
    expect(result.lower).toEqual([5, 5])
    expect(result.upper).toEqual([5, 5])
  })

  it('ignores non-finite context values and handles an empty or all-invalid context', () => {
    const withInvalid = capForecastIntervals(
      [Number.NaN, 0, Number.POSITIVE_INFINITY, 2],
      [0],
      [-100],
      [100]
    )
    const bound = INTERVAL_DISPERSION_SCALE
    expect(withInvalid.lower[0]).toBeCloseTo(-bound, 12)
    expect(withInvalid.upper[0]).toBeCloseTo(bound, 12)

    const empty = capForecastIntervals([], [1], [0], [2])
    expect(empty.lower).toEqual([1])
    expect(empty.upper).toEqual([1])
    const invalid = capForecastIntervals([Number.NaN], [1], [0], [2])
    expect(invalid.lower).toEqual([1])
    expect(invalid.upper).toEqual([1])
  })

  it('returns mismatched or empty interval arrays unchanged', () => {
    const empty = capForecastIntervals([1, 2], [], [], [])
    expect(empty).toEqual({ lower: [], upper: [] })
    const missing = capForecastIntervals([1, 2], [3], [], [])
    expect(missing).toEqual({ lower: [], upper: [] })
    const mismatch = capForecastIntervals([1, 2], [3, 4], [2], [4])
    expect(mismatch).toEqual({ lower: [2], upper: [4] })
  })

  it('skips non-finite predictions and interval endpoints', () => {
    const result = capForecastIntervals(
      [0, 2],
      [Number.NaN, 0],
      [Number.NaN, -100],
      [Number.POSITIVE_INFINITY, 100]
    )
    const bound = INTERVAL_DISPERSION_SCALE
    expect(Number.isNaN(result.lower[0])).toBe(true)
    expect(result.upper[0]).toBe(Number.POSITIVE_INFINITY)
    const bound2 = bound * (1 + INTERVAL_HORIZON_GROWTH)
    expect(result.lower[1]).toBeCloseTo(-bound2, 12)
    expect(result.upper[1]).toBeCloseTo(bound2, 12)
  })
})

describe('predictWithFallback interval guard', () => {
  it('caps absurd model intervals for a low-dispersion context through the production path', () => {
    const model = class {
      fit(): void {}
      predictWithIntervals(): { values: number[]; lower: number[]; upper: number[] } {
        return { values: [20, 21], lower: [-80, -80], upper: [120, 120] }
      }
    }
    const out = predictWithFallback(
      new Float64Array(64).fill(20),
      'Model',
      {
        models: { Model: model },
        horizon: 2,
        normalize: normalizeForecastArray,
        fallbackOrder: [],
      }
    )
    expect(out.predicted).toEqual([20, 21])
    expect(out.lower).toEqual([20, 21])
    expect(out.upper).toEqual([20, 21])
  })
})
