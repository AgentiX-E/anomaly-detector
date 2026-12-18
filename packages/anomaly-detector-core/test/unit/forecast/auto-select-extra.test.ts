/**
 * AutoModelSelector validation and heuristic branches.
 */
import { describe, it, expect } from 'vitest'
import { AutoModelSelector } from '../../../src/forecast/auto-select.js'
import type { DataPoint } from '../../../src/types.js'

function series(values: number[]): DataPoint[] {
  return values.map((value, i) => ({ value, timestamp: i }))
}

describe('AutoModelSelector — validation', () => {
  it('rejects invalid thresholds and seasonalPeriod', () => {
    expect(() => new AutoModelSelector(true, { shortThreshold: 0 })).toThrow(RangeError)
    expect(() => new AutoModelSelector(true, { seasonalityThreshold: 2 })).toThrow(RangeError)
    expect(() => new AutoModelSelector(true, { trendThreshold: -1 })).toThrow(RangeError)
    expect(() => new AutoModelSelector(true, { intermittencyThreshold: Number.NaN })).toThrow(RangeError)
    expect(() => new AutoModelSelector(true, { seasonalPeriod: 1 })).toThrow(RangeError)
    expect(() => new AutoModelSelector(true, { seasonalPeriod: 2.5 })).toThrow(RangeError)
  })
})

describe('AutoModelSelector — selection branches', () => {
  it('returns AutoForecaster for disabled, empty, non-array and non-finite inputs', () => {
    const sel = new AutoModelSelector(true)
    expect(sel.select([])).toBe('AutoForecaster')
    expect(sel.select(null as never)).toBe('AutoForecaster')
    expect(sel.select([{ value: Number.NaN, timestamp: 0 }])).toBe('AutoForecaster')
    expect(new AutoModelSelector(false).select(series([1, 2, 3])).valueOf()).toBe('AutoForecaster')
  })

  it('honours forceModel', () => {
    expect(new AutoModelSelector(true, { forceModel: 'Custom' }).select(series([1, 2]))).toBe('Custom')
  })

  it('selects Theta for short series and Croston for intermittent series', () => {
    const sel = new AutoModelSelector(true, { shortThreshold: 5 })
    expect(sel.select(series([1, 2, 3]))).toBe('ThetaForecaster')
    const sparse = [1, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]
    expect(sel.select(series(sparse))).toBe('CrostonForecaster')
  })

  it('selects ETS for seasonal data with explicit period', () => {
    const values: number[] = []
    for (let i = 0; i < 60; i++) values.push(10 + Math.sin((i / 12) * Math.PI * 2) * 5)
    const sel = new AutoModelSelector(true, { seasonalityThreshold: 0.3, seasonalPeriod: 12 })
    expect(sel.select(series(values))).toBe('AutoETSForecaster')
  })

  it('selects ARIMA for trending data and AutoForecaster for flat noise', () => {
    const trend = Array.from({ length: 40 }, (_, i) => i * 2 + (i % 2 === 0 ? 0.1 : -0.1))
    expect(new AutoModelSelector(true, { trendThreshold: 0.5, seasonalityThreshold: 0.99 }).select(series(trend))).toBe('AutoARIMAForecaster')
    const flat = Array.from({ length: 40 }, () => 10)
    expect(new AutoModelSelector(true).select(series(flat))).toBe('AutoForecaster')
  })

  it('handles constant series and very short inputs in heuristics', () => {
    const constant = Array.from({ length: 30 }, () => 5)
    expect(new AutoModelSelector(true, { shortThreshold: 2 }).select(series(constant))).toBe('AutoForecaster')
    const two = new AutoModelSelector(true, { shortThreshold: 2 })
    expect(two.select(series([1, 2]))).toBe('AutoForecaster')
  })
})
