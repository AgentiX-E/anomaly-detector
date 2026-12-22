/**
 * Forecast fallback and input validation tests using real WASM-backed models.
 */
import { describe, it, expect } from 'vitest'
import { predictWithFallback, type ModelCtor } from '../../../src/forecast/predict.js'
import {
  validateForecastInput,
  normalizeForecastArray,
} from '../../../src/forecast/validation.js'

function makeCtor(behavior: (self: Record<string, unknown>) => void): ModelCtor {
  return class {
    constructor() {
      behavior(this as unknown as Record<string, unknown>)
    }
  }
}

describe('validateForecastInput', () => {
  it('rejects non-array context and invalid horizons', () => {
    expect(() => validateForecastInput(null as never, 1)).toThrow(TypeError)
    expect(() => validateForecastInput([], 0 as never)).toThrow(RangeError)
    expect(() => validateForecastInput([], 2.5)).toThrow(RangeError)
  })

  it('rejects non-finite values and too-short context', () => {
    expect(() => validateForecastInput([
      { value: 1, timestamp: 1 },
      { value: Number.NaN, timestamp: 2 },
    ], 1)).toThrow(RangeError)
    expect(() => validateForecastInput([
      { value: 1, timestamp: 1 },
      null as never,
    ], 1)).toThrow(RangeError)
    expect(() => validateForecastInput([{ value: 1, timestamp: 1 }], 1)).toThrow(RangeError)
  })

  it('normalizes missing timestamps to zero', () => {
    const out = validateForecastInput([
      { value: 1, timestamp: 10 },
      { value: 2, timestamp: Number.NaN },
    ], 2)
    expect(Array.from(out.values)).toEqual([1, 2])
    expect(out.timestamps).toEqual([10, 0])
  })
})

describe('normalizeForecastArray', () => {
  it('handles null and non-finite arrays', () => {
    expect(normalizeForecastArray(null, 3)).toEqual([])
    expect(normalizeForecastArray(undefined, 3)).toEqual([])
    expect(normalizeForecastArray([1, Number.NaN], 2)).toEqual([])
  })

  it('truncates to horizon and preserves finite values', () => {
    expect(normalizeForecastArray(new Float64Array([1, 2, 3, 4]), 2)).toEqual([1, 2])
    expect(normalizeForecastArray([5], 5)).toEqual([5])
    expect(normalizeForecastArray([1, 2], 0)).toEqual([])
  })
})

describe('predictWithFallback', () => {
  const normalize = normalizeForecastArray

  it('returns the requested model output when valid', () => {
    const model = makeCtor((self) => {
      self.fit = () => {}
      self.predictWithIntervals = () => ({ values: [1, 2], lower: [0.5, 1.5], upper: [1.5, 2.5] })
    })
    let createdSeries = 0
    const out = predictWithFallback(new Float64Array([1, 2, 3]), 'Good', {
      models: { Good: model },
      horizon: 2,
      normalize,
      createTimeSeries: (v) => {
        createdSeries++
        return v
      },
    })
    expect(out).toEqual({ predicted: [1, 2], lower: [0.5, 1.5], upper: [1.5, 2.5], modelName: 'Good' })
    expect(createdSeries).toBe(1)
  })

  it('falls back through failing, empty and incomplete models', () => {
    const noFit = makeCtor(() => {})
    const empty = makeCtor((self) => {
      self.fit = () => {}
      self.predict = () => []
    })
    const throws = makeCtor((self) => {
      self.fit = () => { throw new Error('fit failed') }
    })
    const mismatch = makeCtor((self) => {
      self.fit = () => {}
      self.predictWithIntervals = () => ({ values: [4, 5], lower: [1], upper: [2] })
    })
    const out = predictWithFallback(new Float64Array([1, 2, 3]), 'Requested', {
      models: { Requested: noFit, Empty: empty, Throws: throws, Mismatch: mismatch },
      horizon: 2,
      normalize,
      fallbackOrder: ['Empty', 'Throws', 'Mismatch', 'Missing'],
    })
    expect(out.predicted).toEqual([4, 5])
    expect(out.lower).toEqual([])
    expect(out.upper).toEqual([])
    expect(out.modelName).toBe('Mismatch')
  })

  it('uses the autoForecaster constructor and predict-only fallback', () => {
    const auto = makeCtor((self) => {
      self.fit = () => {}
      self.predict = () => new Float64Array([9, 8])
    })
    const out = predictWithFallback(new Float64Array([1, 2, 3]), 'Other', {
      models: {},
      autoForecaster: auto,
      horizon: 2,
      normalize,
      fallbackOrder: ['AutoForecaster'],
    })
    expect(out).toEqual({ predicted: [9, 8], lower: [], upper: [], modelName: 'AutoForecaster' })
  })

  it('throws the last model error when all models fail', () => {
    const failing = makeCtor((self) => {
      self.fit = () => { throw new Error('last failure') }
    })
    expect(() => predictWithFallback(new Float64Array([1, 2]), 'M', {
      models: { M: failing },
      horizon: 1,
      normalize,
      fallbackOrder: [],
    })).toThrow('last failure')

    const throwingNonError = makeCtor((self) => {
      self.fit = () => { throw 'raw string' }
    })
    expect(() => predictWithFallback(new Float64Array([1, 2]), 'M', {
      models: { M: throwingNonError },
      horizon: 1,
      normalize,
      fallbackOrder: [],
    })).toThrow('raw string')
  })

  it('throws a default error when no model exists', () => {
    expect(() => predictWithFallback(new Float64Array([1, 2]), 'None', {
      models: {},
      horizon: 1,
      normalize,
      fallbackOrder: [],
    })).toThrow('No forecasting model produced finite predictions')
  })

  it('reports non-finite predictions as empty and uses default fallback chain', () => {
    const broken = makeCtor((self) => {
      self.fit = () => {}
      self.predict = () => [Number.NaN]
    })
    const good = makeCtor((self) => {
      self.fit = () => {}
      self.predict = () => [3]
    })
    const out = predictWithFallback(new Float64Array([1, 2]), 'Broken', {
      models: { Broken: broken, ThetaForecaster: good },
      horizon: 1,
      normalize,
    })
    expect(out.predicted).toEqual([3])
    expect(out.modelName).toBe('ThetaForecaster')
  })

  it('skips a fitted model that exposes neither prediction method', () => {
    const fitOnly = makeCtor((self) => {
      self.fit = () => {}
    })
    const good = makeCtor((self) => {
      self.fit = () => {}
      self.predict = () => [7, 8]
    })
    const out = predictWithFallback(new Float64Array([1, 2]), 'FitOnly', {
      models: { FitOnly: fitOnly, ThetaForecaster: good },
      horizon: 2,
      normalize,
    })
    expect(out).toEqual({
      predicted: [7, 8],
      lower: [],
      upper: [],
      modelName: 'ThetaForecaster',
    })
  })
})
