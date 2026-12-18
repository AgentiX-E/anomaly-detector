/**
 * TimesfmWebAdapter — real model contract tests (no mocks).
 */
import { describe, it, expect } from 'vitest'
import {
  TimesfmWebAdapter,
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

describe('TimesfmWebAdapter — configuration and forecast', () => {
  it('exposes type and model name defaults', () => {
    const adapter = new TimesfmWebAdapter()
    expect(adapter.type).toBe('timesfm')
    expect(adapter.modelName).toBe('TimesFM-timesfm-2.5-200m')
    const custom = new TimesfmWebAdapter({ model: 'web-2.5' })
    expect(custom.modelName).toBe('TimesFM-web-2.5')
  })

  it('validates options', () => {
    expect(() => new TimesfmWebAdapter({ contextWindow: 4 })).toThrow(RangeError)
    expect(() => new TimesfmWebAdapter({ horizon: 0 })).toThrow(RangeError)
    expect(() => new TimesfmWebAdapter({ executionProvider: 'cuda' as never })).toThrow(RangeError)
  })

  it('forecasts with injected model and slices the context window', async () => {
    const model = new DeterministicModel((h) => ({
      pointForecast: [Array.from({ length: h }, (_, i) => 20 + i)],
      quantileForecast: [
        Array.from({ length: h }, (_, i) => Array.from({ length: 10 }, (_, q) => 20 + i + q - 5)),
      ],
    }))
    const adapter = new TimesfmWebAdapter({ modelInstance: model, contextWindow: 8 })
    const out = await adapter.forecast(makeContext(12), 3)
    expect(model.lastInputs[0]!.length).toBe(8)
    expect(Array.from(model.lastInputs[0]!)).toEqual([14, 15, 16, 17, 18, 19, 20, 21])
    expect(out.predicted).toEqual([20, 21, 22])
    expect(out.q10).toEqual([16, 17, 18])
    expect(out.q90).toEqual([24, 25, 26])
    expect(out.horizon).toBe(3)
    await adapter.forecast(makeContext(5), 1)
    expect(model.calls).toBe(2)
  })

  it('supports flat point forecasts and quantile-major intervals', async () => {
    const model = new DeterministicModel((h) => ({
      pointForecast: Array.from({ length: h }, (_, i) => 10 + i),
      quantileForecast: Array.from({ length: 10 }, (_, q) =>
        Array.from({ length: h }, (_, i) => 10 + i + q - 4)
      ),
    }))
    const adapter = new TimesfmWebAdapter({ modelInstance: model })
    const out = await adapter.forecast(makeContext(8), 2)
    expect(out.predicted).toEqual([10, 11])
    expect(out.q10).toEqual([7, 8])
    expect(out.q90).toEqual([15, 16])
  })

  it('validates forecast inputs and empty outputs', async () => {
    const adapter = new TimesfmWebAdapter({
      modelInstance: new DeterministicModel((h) => ({ pointForecast: [h] })),
      horizon: 4,
    })
    await expect(adapter.forecast(makeContext(5), 0)).rejects.toThrow(RangeError)
    await expect(adapter.forecast(makeContext(5), 2.5)).rejects.toThrow(RangeError)
    await expect(adapter.forecast([] as never, 2)).rejects.toThrow(RangeError)
    await expect(adapter.forecast(makeContext(1), 2)).rejects.toThrow(RangeError)
    await expect(adapter.forecast(makeContext(5), 300)).rejects.toThrow(/exceeds compiled maximum/)
    await expect(adapter.forecast([
      { value: 1, timestamp: 1 },
      { value: Number.NaN, timestamp: 2 },
    ], 1)).rejects.toThrow(RangeError)

    const empty = new TimesfmWebAdapter({
      modelInstance: new DeterministicModel(() => ({ pointForecast: [] })),
    })
    await expect(empty.forecast(makeContext(5), 2)).rejects.toThrow(/no finite point forecast/)

    const nonFinite = new TimesfmWebAdapter({
      modelInstance: new DeterministicModel(() => ({ pointForecast: [Number.NaN] })),
    })
    await expect(nonFinite.forecast(makeContext(5), 2)).rejects.toThrow(/no finite point forecast/)
  })

  it('requires modelPath or modelUrl when no model instance is provided', async () => {
    await expect(new TimesfmWebAdapter().forecast(makeContext(5), 2)).rejects.toThrow(/modelPath is required/)
  })
})

describe('extractQuantileForecast (web)', () => {
  it('handles malformed inputs and both layouts', () => {
    expect(extractQuantileForecast(null, 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([], 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([[]], 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([{}], 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([[1, 2]], 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast([[1], null], 2)).toEqual({ q10: [], q90: [] })

    const hm = Array.from({ length: 2 }, (_, h) => Array.from({ length: 10 }, (_, q) => h + q))
    expect(extractQuantileForecast([hm], 2)).toEqual({ q10: [1, 2], q90: [9, 10] })
    hm[0]![1] = Number.NaN
    expect(extractQuantileForecast([hm], 2)).toEqual({ q10: [], q90: [] })
    hm[0] = null as never
    expect(extractQuantileForecast([hm], 2)).toEqual({ q10: [], q90: [] })

    const row0 = Array.from({ length: 10 }, () => 1)
    expect(extractQuantileForecast([[row0, null]], 2)).toEqual({ q10: [], q90: [] })

    const qm = Array.from({ length: 10 }, (_, q) => [q, q + 1])
    expect(extractQuantileForecast([qm], 2)).toEqual({ q10: [1, 2], q90: [9, 10] })
    qm[9] = [9]
    expect(extractQuantileForecast([qm], 2)).toEqual({ q10: [1], q90: [9] })
    qm[9] = [9, 10]
    qm[1] = [1, Number.NaN]
    expect(extractQuantileForecast([qm], 2)).toEqual({ q10: [], q90: [] })
    qm[1] = null as never
    expect(extractQuantileForecast([qm], 2)).toEqual({ q10: [], q90: [] })
    qm[1] = [1, 2]
    qm[9] = null as never
    expect(extractQuantileForecast([qm], 2)).toEqual({ q10: [], q90: [] })
    expect(extractQuantileForecast(Array.from({ length: 3 }, () => [1]), 2)).toEqual({ q10: [], q90: [] })
  })
})

describe('TimesfmWebAdapter — TimesFM Web 2.x loading', () => {
  function makeModule(overrides: Record<string, unknown> = {}) {
    const calls: Array<{ hook: string; value: unknown }> = []
    const model = {
      async forecast(horizon: number) {
        return { pointForecast: [Array.from({ length: horizon }, () => 9)] }
      },
      compile(cfg: unknown) {
        calls.push({ hook: 'compile', value: cfg })
      },
    }
    class Engine {
      constructor(config: unknown, providers?: string[]) {
        calls.push({ hook: 'engine', value: { config, providers } })
      }
    }
    return {
      TIMESFM_25_CONFIG: { layers: 1 },
      TimesFMWebInferenceEngine: Engine,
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
  }

  it('maps execution providers and compiles the model', async () => {
    for (const [provider, expected] of [
      [undefined, ['webgpu', 'wasm']],
      ['wasm', ['wasm']],
      ['webgl', ['webgl', 'wasm']],
      ['webgpu', ['webgpu', 'wasm']],
    ] as const) {
      const mod = makeModule()
      const adapter = new TimesfmWebAdapter({
        modelUrl: '/models/timesfm.onnx',
        contextWindow: 256,
        horizon: 16,
        executionProvider: provider,
        loadModule: async () => mod,
      })
      const out = await adapter.forecast(makeContext(10), 2)
      expect(out.predicted).toEqual([9, 9])
      const calls = mod.__calls as Array<{ hook: string; value: unknown }>
      expect(calls.find((c) => c.hook === 'engine')!.value).toMatchObject({ providers: expected })
      expect(calls.find((c) => c.hook === 'fromPretrained')!.value).toMatchObject({ modelPath: '/models/timesfm.onnx' })
      expect(calls.find((c) => c.hook === 'compile')!.value).toEqual({ maxContext: 256, maxHorizon: 256 })
    }
  })

  it('handles module without compile helpers and missing config', async () => {
    const mod = makeModule({ TIMESFM_25_CONFIG: undefined, createForecastConfig: undefined })
    const adapter = new TimesfmWebAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => mod,
    })
    expect((await adapter.forecast(makeContext(5), 2)).predicted).toHaveLength(2)
  })

  it('reports missing package, missing 2.x API and rethrows import errors', async () => {
    const missing = new TimesfmWebAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => { throw new Error('Failed to resolve import @agentix-e/timesfm-web') },
    })
    await expect(missing.forecast(makeContext(5), 2)).rejects.toThrow(/is not installed/)

    const missingApi = new TimesfmWebAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => ({}),
    })
    await expect(missingApi.forecast(makeContext(5), 2)).rejects.toThrow(/does not expose the TimesFM 2.x API/)

    const boom = new TimesfmWebAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => { throw new Error('network down') },
    })
    await expect(boom.forecast(makeContext(5), 2)).rejects.toThrow('network down')

    const rawThrow = new TimesfmWebAdapter({
      modelPath: '/models/timesfm.onnx',
      loadModule: async () => { throw 'raw import failure' },
    })
    try {
      await rawThrow.forecast(makeContext(5), 2)
      throw new Error('should not resolve')
    } catch (err) {
      expect(err).toBe('raw import failure')
    }
  })

  it('uses the default dynamic import loader when no loader is injected', async () => {
    const adapter = new TimesfmWebAdapter({ modelPath: '/tmp/missing-web-timesfm.onnx' })
    await expect(adapter.forecast(makeContext(10), 2)).rejects.toThrow()
  })
})
