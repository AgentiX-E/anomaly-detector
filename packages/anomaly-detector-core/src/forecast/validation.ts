/**
 * Shared input validation helpers for forecast adapters.
 *
 * @module forecast/validation
 */

import type { DataPoint } from '../types.js'

export interface ForecastSeriesInput {
  values: Float64Array
  timestamps: number[]
}

/**
 * Validate forecast inputs and convert them to a dense numeric series.
 * Throws descriptive RangeError/TypeError instead of passing NaN into WASM.
 */
export function validateForecastInput(
  context: DataPoint[],
  horizon: number
): ForecastSeriesInput {
  if (!Array.isArray(context)) {
    throw new TypeError('Forecast context must be an array of DataPoint')
  }
  if (!Number.isInteger(horizon) || horizon < 1) {
    throw new RangeError('Forecast horizon must be an integer >= 1')
  }
  const values: number[] = []
  const timestamps: number[] = []
  for (const point of context) {
    if (!point || !Number.isFinite(point.value)) {
      throw new RangeError('Forecast context contains a non-finite value')
    }
    values.push(point.value)
    timestamps.push(Number.isFinite(point.timestamp) ? point.timestamp : 0)
  }
  if (values.length < 2) {
    throw new RangeError('Forecast requires at least 2 finite context points')
  }
  return { values: new Float64Array(values), timestamps }
}

/** Coerce a returned forecast array into a finite number[] of length horizon. */
export function normalizeForecastArray(
  raw: ArrayLike<number> | null | undefined,
  horizon: number
): number[] {
  if (!raw) return []
  const out: number[] = []
  const limit = Math.min(raw.length, horizon)
  for (let i = 0; i < limit; i++) {
    const value = raw[i]
    if (value === undefined || !Number.isFinite(value)) return []
    out.push(value)
  }
  return out
}
