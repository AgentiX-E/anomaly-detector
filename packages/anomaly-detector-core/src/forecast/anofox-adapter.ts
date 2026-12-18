/**
 * AnofoxForecaster — Node.js IForecaster backed by @sipemu/anofox-forecast WASM.
 *
 * Loads the WASM binary from the installed package once (singleton init) and
 * delegates model selection to AutoModelSelector.
 *
 * @module forecast/anofox-adapter
 */

import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import type { IForecaster, DataPoint, ForecastResult, ForecasterType } from '../types.js'
import { AutoModelSelector, type AutoModelSelectorOptions } from './auto-select.js'
import { normalizeForecastArray, validateForecastInput } from './validation.js'
import { predictWithFallback } from './predict.js'

const req = createRequire(import.meta.url)
let wasmModule: Record<string, unknown> | null = null
let wasmInitPromise: Promise<Record<string, unknown>> | null = null

async function getWasmModule(): Promise<Record<string, unknown>> {
  if (wasmModule) return wasmModule
  if (!wasmInitPromise) {
    wasmInitPromise = (async () => {
      const mod = req('@sipemu/anofox-forecast') as Record<string, unknown>
      const jsPath = req.resolve('@sipemu/anofox-forecast')
      const wasmPath = jsPath.replace(/\.js$/, '_bg.wasm')
      const bytes = await readFile(wasmPath)
      await (mod.default as (b: Uint8Array) => Promise<void>)(bytes)
      wasmModule = mod
      return mod
    })()
  }
  return wasmInitPromise
}

export class AnofoxForecaster implements IForecaster {
  private selector: AutoModelSelector
  private _modelName = 'AutoForecaster'
  readonly type: ForecasterType = 'anofox'

  constructor(enableAutoSelect = true, selectorOptions?: AutoModelSelectorOptions) {
    this.selector = new AutoModelSelector(enableAutoSelect, selectorOptions)
  }

  get modelName(): string { return this._modelName }

  async forecast(context: DataPoint[], horizon: number): Promise<ForecastResult> {
    const { values } = validateForecastInput(context, horizon)
    const mod = await getWasmModule()
    const requestedModel = this.selector.select(context)
    const models = mod as Record<string, new () => Record<string, unknown>>
    const TimeSeriesCtor = mod.TimeSeries as new (d: Float64Array) => unknown
    const output = predictWithFallback(values, requestedModel, {
      models,
      autoForecaster: mod.AutoForecaster as (new () => Record<string, unknown>) | undefined,
      horizon,
      normalize: normalizeForecastArray,
      createTimeSeries: (seriesValues) => new TimeSeriesCtor(seriesValues),
    })
    this._modelName = output.modelName
    return {
      predicted: output.predicted,
      q10: output.lower,
      q90: output.upper,
      horizon,
      modelName: this._modelName,
      predictedAt: Date.now(),
    }
  }
}
