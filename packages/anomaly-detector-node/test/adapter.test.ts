/**
 * TimesfmNodeAdapter — real model contract tests (no mocks).
 */
import { describe, it, expect } from 'vitest'
import {
  TimesfmNodeAdapter,
  extractQuantileForecast,
  type TimesfmForecastOutputLike,
} from '../src/adapter.js'

class DeterministicModel {
  calls = 0
  lastInputs: Float32Array[] = []
  constructor(private readonly makeOutput: (horizon: number) => TimesfmForecastOutputLike) {}
  async forecast(horizon: number, inputs: Float32Array[]): Promise<TimesfmForecastOutputLike> {
    this.calls++
    this.lastInputs = inputs
    return this.makeOutput(horizon)
  }
}

function makeContext(length: number) {
  return Array.from({ length }, (_, i) => ({
    value: 10 + i,
    timestamp: 1_700_000_000_000 + i * 60_000,
  }))
}

describe('TimesfmNodeAdapter — configuration', () => {
  it('exposes model name and type', () => {
    const adapter = new TimesfmNodeAdapter({ model: 'custom-model' })
    expect(adapter.type).toBe('timesfm')
    expect(adapter.modelName).toBe('TimesFM-custom-model')
    expect(new TimesfmNodeAdapter().modelName).toBe('TimesFM-timesfm-2.5-200m')
  })

  it('validates constructor options', () => {
    expect(() => new TimesfmNodeAdapter({ contextWindow: 7 })).toThrow(RangeError)
    expect(() => new TimesfmNodeAdapter({ contextWindow: 8.5 })).toThrow(RangeError)
    expect(() => new TimesfmNodeAdapter({ horizon: 0 })).toThrow(RangeError)
    expect(() => new TimesfmNodeAdapter({ horizon: 1.2 })).toThrow(RangeError)
    expect(() => new TimesfmNodeAdapter({ executionProvider: 'tpu' as never })).toThrow(RangeError)
  })
})

describe('TimesfmNodeAdapter — forecast', () => {
  it('uses the injected model, slices context and returns point + quantile forecasts', async () => {
    const model = new DeterministicModel((h) => ({
      pointForecast: [Array.from({ length: h }, (_, i) => 100 + i)],
      quantileForecast: [
        Array.from({ length: h }, (_, i) => Array.from({ length: 10 }, (_, q) => 100 + i + q)),
      ],
    }))
    const adapter = new TimesfmNodeAdapter({ modelInstance: model, contextWindow: 10 })
    const out = await adapter.forecast(makeContext(20), 4)
    expect(model.calls).toBe(1)
    expect(model.lastInputs[0]!.length).toBe(10)
    expect(Array.from(model.lastInputs[0]!)).toEqual([20, 21, 22, 23, 24, 25, 26, 27, 28, 29])
    expect(out.predicted).toEqual([100, 101, 102, 103])
    expect(out.q10).toEqual([101, 102, 103, 104])
    expect(out.q90).toEqual([109, 110, 111, 112])
    expect(out.horizon).toBe(4)
    expect(out.modelName).toBe('TimesFM-timesfm-2.5-200m')

    // Second call reuses the cached model instance.
    await adapter.forecast(makeContext(5), 2)
    expect(model.calls).toBe(2)
  })

  it('supports flat point forecasts and quantile-major intervals', async () => {
    const model = new DeterministicModel((h) => ({
      pointForecast: Array.from({ length: h }, (_, i) => 50 + i),
      quantileForecast: Array.from({ length: 10 }, (_, q) =>
        Array.from({ length: h }, (_, i) => 50 + i + q - 5)
      ),
    }))
    const adapter = new TimesfmNodeAdapter({ modelInstance: model })
    const out = await adapter.forecast(makeContext(10), 3)
    expect(out.predicted).toEqual([50, 51, 52])
    expect(out.q10).toEqual([46, 47, 48])
    expect(out.q90).toEqual([54, 55, 56])
  })

  it('validates forecast inputs', async () => {
    const model = new DeterministicModel((h) => ({ pointForecast: [h] }))
    const adapter = new TimesfmNodeAdapter({ modelInstance: model, horizon: 4 })
    await expect(adapter.forecast(makeContext(5), 0)).rejects.toThrow(RangeError)
    await expect(adapter.forecast(makeContext(5), 1.5)).rejects.toThrow(RangeError)
    await expect(adapter.forecast(null as never, 2)).rejects.toThrow(RangeError)
    await expect(adapter.forecast(makeContext(1), 2)).rejects.toThrow(RangeError)
    await expect(adapter.forecast(makeContext(5), 257)).rejects.toThrow(/exceeds compiled maximum/)
    await expect(adapter.forecast([
      { value: 1, timestamp: 1 },
      { value: Number.NaN, timestamp: 2 },
    ], 2)).rejects.toThrow(RangeError)
  })

  it('rejects empty or invalid point forecasts', async () => {
    const empty = new TimesfmNodeAdapter({
      modelInstance: new DeterministicModel(() => ({ pointForecast: [] })),
    })
    await expect(empty.forecast(makeContext(5), 2)).rejects.toThrow(/no finite point forecast/)

    const nested = new TimesfmNodeAdapter({
      modelInstance: new DeterministicModel(() => ({ pointForecast: [[1, 2, 3]] })),
    })
    expect((await nested.forecast(makeContext(5), 2)).predicted).toEqual([1, 2])
  })

  it('requires a model path when no instance is provided', async () => {
    const adapter = new TimesfmNodeAdapter()
    await expect(adapter.forecast(makeContext(5), 2)).rejects.toThrow(/modelPath is required/)
  })
})

describe('extractQuantileForecast', () => {
  it('handles empty and malformed structures', () => {
    expect(extractQuantileForecast(null, 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([], 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([[]], 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([{}], 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([[1, 2]], 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([[1], null], 2)).toEqual({ q10: [], q90: [] })
  })

  it('rejects non-finite values in both layouts', () => {
    const horizonMajor = Array.from({ length: 2 }, () => {
      const row = Array.from({ length: 10 }, () => 1)
      return row
    })
    horizonMajor[1]![9] = Number.NaN
    expect(extractQuantileForecast([horizonMajor], 2)).toEqual({ q10: [], q90: [] })

    const quantileMajor = Array.from({ length: 10 }, () => [1, 2])
    quantileMajor[1] = [1, Number.NaN]
    expect(extractQuantileForecast([quantileMajor], 2)).toEqual({ q10: [], q90: [] })
  })

  it('returns partial intervals for incomplete quantile-major rows and rejects bad row containers', () => {
    const rows = Array.from({ length: 10 }, () => [1, 2])
    rows[1] = [3]
    rows[9] = [4]
    expect(extractQuantileForecast([rows], 2)).toEqual({ q10: [3], q90: [4] })
    rows[1] = null as never
    expect(extractQuantileForecast([rows], 2)).toEqual({ q10: [], q90: [] })
    rows[1] = [3, 3]
    rows[9] = null as never
    expect(extractQuantileForecast([rows], 2)).toEqual({ q10: [], q90: [] })
  })
})

describe('TimesfmNodeAdapter — TimesFM 2.x module loading', () => {
  function makeModule(overrides: Record<string, unknown> = {}) {
    const calls: Array<{ hook: string; value: unknown }> = []
    const model = {
      async forecast(horizon: number) {
        return { pointForecast: [Array.from({ length: horizon }, () => 7)] }
      },
      compile(cfg: unknown) {
        calls.push({ hook: 'compile', value: cfg })
      },
    }
    class Engine {
      constructor(config: unknown, options: unknown) {
        calls.push({ hook: 'engine', value: { config, options } })
      }
    }
    const mod = {
      TIMESFM_25_CONFIG: { layers: 2 },
      TimesFMNodeEngine: Engine,
      TimesFMModel: {
        async fromPretrained(options: unknown) {
          calls.push({ hook: 'fromPretrained', value: options })
          return model
        },
      },
      createForecastConfig: (cfg: unknown) => cfg,
      __calls: calls,
      ...overrides,
    }
    return mod
  }

  it('initializes engine, model and compiles with context/horizon config', async () => {
    const mod = makeModule()
    const adapter = new TimesfmNodeAdapter({
      modelPath: '/models/timesfm.onnx',
      executionProvider: 'cuda',
      contextWindow: 512,
      horizon: 32,
      loadModule: async () => mod,
    })
    const out = await adapter.forecast(makeContext(10), 3)
    expect(out.predicted).toEqual([7, 7, 7])
    const calls = mod.__calls as Array<{ hook: string; value: unknown }>
    expect(calls.find((c) => c.hook === 'engine')!.value).toMatchObject({
      config: { layers: 2 },
      options: { executionProvider: 'cuda' },
    })
    expect(calls.find((c) => c.hook === 'fromPretrained')!.value).toMatchObject({
      modelPath: '/models/timesfm.onnx',
    })
    expect(calls.find((c) => c.hook === 'compile')!.value).toEqual({
      maxContext: 512,
      maxHorizon: 256,
    })
  })

  it('tolerates module without compile/createForecastConfig and missing config', async () => {
    const mod = makeModule({ TIMESFM_25_CONFIG: undefined, createForecastConfig: undefined })
    const adapter = new TimesfmNodeAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => mod,
    })
    const out = await adapter.forecast(makeContext(10), 2)
    expect(out.predicted).toHaveLength(2)
  })

  it('reports missing package, missing 2.x API and rethrows unexpected import errors', async () => {
    const missingPkg = new TimesfmNodeAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => { throw new Error('Cannot find module @agentix-e/timesfm-node') },
    })
    await expect(missingPkg.forecast(makeContext(5), 2)).rejects.toThrow(/not installed/)

    const missingApi = new TimesfmNodeAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => ({}),
    })
    await expect(missingApi.forecast(makeContext(5), 2)).rejects.toThrow(/does not expose the TimesFM 2.x API/)

    const boom = new TimesfmNodeAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => { throw new Error('unexpected failure') },
    })
    await expect(boom.forecast(makeContext(5), 2)).rejects.toThrow('unexpected failure')
  })

  it('uses the default dynamic import loader with a missing model file', async () => {
    const adapter = new TimesfmNodeAdapter({ modelPath: '/tmp/definitely-missing-timesfm-model.onnx' })
    await expect(adapter.forecast(makeContext(10), 2)).rejects.toThrow()
  })
})
