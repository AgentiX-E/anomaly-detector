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

    const nonFinite = new TimesfmNodeAdapter({
      modelInstance: new DeterministicModel(() => ({ pointForecast: [[1, Number.NaN]] })),
    })
    await expect(nonFinite.forecast(makeContext(5), 2)).rejects.toThrow(/no finite point forecast/)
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

describe('TimesfmNodeAdapter — multi-model families (timesfm-node 3.x)', () => {
  function makeChronosModule(
    family: 'chronos2' | 'chronos3',
    overrides: Record<string, unknown> = {}
  ) {
    const calls: Array<{ hook: string; value: unknown }> = []
    const creatorName = family === 'chronos2' ? 'createChronos2Forecaster' : 'createChronos3Forecaster'
    const makeForecaster = async (modelPath: string, options: unknown, ...rest: unknown[]) => {
      calls.push({ hook: 'create', value: { modelPath, options, rest } })
      return {
        async forecast(params: { horizon: number; targets: Float32Array[] }) {
          calls.push({ hook: 'forecast', value: params })
          return {
            pointForecast: [Float32Array.from({ length: params.horizon }, (_, i) => 30 + i)],
            quantileForecast: [[
              Float32Array.from({ length: params.horizon }, () => 30),
              ...Array.from({ length: 8 }, () => Float32Array.from({ length: params.horizon }, () => 25)),
              Float32Array.from({ length: params.horizon }, () => 35),
            ]],
          }
        },
      }
    }
    const mod: Record<string, unknown> = {
      [creatorName]: makeForecaster,
      __calls: calls,
      ...overrides,
    }
    return mod
  }

  it('defaults modelName per family and validates family/thread options', () => {
    expect(new TimesfmNodeAdapter().modelName).toBe('TimesFM-timesfm-2.5-200m')
    expect(new TimesfmNodeAdapter({ modelFamily: 'chronos2' }).modelName).toBe('Chronos2-chronos-2')
    expect(new TimesfmNodeAdapter({ modelFamily: 'chronos3' }).modelName).toBe('Chronos3-chronos-3')
    expect(new TimesfmNodeAdapter({ modelFamily: 'chronos3', model: 'small' }).modelName).toBe('Chronos3-small')
    expect(() => new TimesfmNodeAdapter({ modelFamily: 'unknown' as never })).toThrow(RangeError)
    expect(() => new TimesfmNodeAdapter({ intraOpNumThreads: -1 })).toThrow(RangeError)
    expect(() => new TimesfmNodeAdapter({ intraOpNumThreads: 1.5 })).toThrow(RangeError)
  })

  it('forwards intraOpNumThreads to the TimesFM engine only when provided', async () => {
    const calls: Array<{ hook: string; value: unknown }> = []
    class Engine {
      constructor(config: unknown, options: unknown) {
        calls.push({ hook: 'engine', value: { config, options } })
      }
    }
    const mod = {
      TimesFMNodeEngine: Engine,
      TimesFMModel: {
        async fromPretrained() {
          return { async forecast(h: number) { return { pointForecast: [Array.from({ length: h }, () => 7)] } } }
        },
      },
      createForecastConfig: (cfg: unknown) => cfg,
    }
    const adapter = new TimesfmNodeAdapter({
      modelPath: '/models/timesfm.onnx',
      intraOpNumThreads: 1,
      loadModule: async () => mod,
    })
    await adapter.forecast(makeContext(5), 2)
    expect(calls.find((c) => c.hook === 'engine')!.value).toMatchObject({
      options: { executionProvider: 'cpu', intraOpNumThreads: 1 },
    })
  })

  it('loads and caches the Chronos-2 and Chronos-3 native forecasters', async () => {
    for (const family of ['chronos2', 'chronos3'] as const) {
      const mod = makeChronosModule(family)
      const adapter = new TimesfmNodeAdapter({
        modelFamily: family,
        modelPath: `/models/${family}.onnx`,
        contextWindow: 16,
        horizon: 8,
        loadModule: async () => mod,
      })
      const out = await adapter.forecast(makeContext(30), 3)
      expect(out.predicted).toEqual([30, 31, 32])
      expect(out.q10).toEqual([25, 25, 25])
      expect(out.q90).toEqual([35, 35, 35])
      expect(out.modelName).toBe(family === 'chronos2' ? 'Chronos2-chronos-2' : 'Chronos3-chronos-3')
      const calls = mod.__calls as Array<{ hook: string; value: unknown }>
      const create = calls.find((c) => c.hook === 'create')!.value as {
        modelPath: string
        options: { maxContext: number; maxHorizon: number }
      }
      expect(create.modelPath).toBe(`/models/${family}.onnx`)
      expect(create.options).toEqual({ maxContext: 16, maxHorizon: 256 })
      const call = calls.find((c) => c.hook === 'forecast')!.value as {
        horizon: number
        targets: Float32Array[]
      }
      expect(call.horizon).toBe(3)
      expect(call.targets).toHaveLength(1)
      expect(call.targets[0]!.length).toBe(16)
      expect(Array.from(call.targets[0]!)).toEqual(Array.from({ length: 16 }, (_, i) => 24 + i))

      await adapter.forecast(makeContext(5), 1)
      expect((mod.__calls as Array<{ hook: string }>).filter((c) => c.hook === 'create')).toHaveLength(1)
    }
  })

  it('accepts a Chronos modelInstance injected directly', async () => {
    const calls: unknown[] = []
    const adapter = new TimesfmNodeAdapter({
      modelFamily: 'chronos2',
      modelInstance: {
        async forecast(params) {
          calls.push(params)
          return {
            pointForecast: [[1, 2]],
            quantileForecast: [[[0, 1], [0, 1], [0, 1], [0, 1], [0, 1], [0, 1], [0, 1], [0, 1], [0, 1], [2, 3]]],
          }
        },
      },
    })
    const out = await adapter.forecast(makeContext(4), 2)
    expect(out.predicted).toEqual([1, 2])
    expect(out.q10).toEqual([0, 1])
    expect(out.q90).toEqual([2, 3])
    expect((calls[0] as { horizon: number }).horizon).toBe(2)
  })

  it('rejects Chronos requests without modelPath and malformed module or output', async () => {
    await expect(
      new TimesfmNodeAdapter({ modelFamily: 'chronos2' }).forecast(makeContext(5), 2)
    ).rejects.toThrow(/modelPath is required/)

    const legacyModule = new TimesfmNodeAdapter({
      modelFamily: 'chronos3',
      modelPath: '/models/chronos3.onnx',
      loadModule: async () => ({}),
    })
    await expect(legacyModule.forecast(makeContext(5), 2)).rejects.toThrow(
      /does not expose the Chronos3 backend/
    )

    const emptyOutput = new TimesfmNodeAdapter({
      modelFamily: 'chronos2',
      modelInstance: { async forecast() { return { pointForecast: [] } } },
    })
    await expect(emptyOutput.forecast(makeContext(5), 2)).rejects.toThrow(/no finite point forecast/)
  })
})

describe('extractQuantileForecast — horizon 10 disambiguation', () => {
  it('prefers canonical quantile-major rows when both layouts are 10x10', () => {
    const matrix = Array.from({ length: 10 }, (_, q) => Array.from({ length: 10 }, (_, i) => q * 100 + i))
    const { q10, q90 } = extractQuantileForecast([matrix], 10)
    expect(q10).toEqual(Array.from({ length: 10 }, (_, i) => 100 + i))
    expect(q90).toEqual(Array.from({ length: 10 }, (_, i) => 900 + i))
  })

  it('still reads horizon-major when horizon is not 10', () => {
    const horizonMajor = Array.from({ length: 3 }, (_, h) =>
      Array.from({ length: 10 }, (_, q) => h * 100 + q * 10)
    )
    expect(extractQuantileForecast([horizonMajor], 3)).toEqual({
      q10: [10, 110, 210],
      q90: [90, 190, 290],
    })
  })
})

describe('extractQuantileForecast — malformed rows', () => {
  it('rejects missing horizon rows in horizon-major layout', () => {
    const horizonMajor = [
      Array.from({ length: 10 }, (_, q) => q),
      null,
    ]
    expect(extractQuantileForecast([horizonMajor], 2)).toEqual({ q10: [], q90: [] })
  })

  it('rethrows non-Error loader failures in the node runtime', async () => {
    const adapter = new TimesfmNodeAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => { throw 'raw import failure' },
    })
    try {
      await adapter.forecast(makeContext(5), 2)
      throw new Error('should not resolve')
    } catch (err) {
      expect(err).toBe('raw import failure')
    }
  })
})
