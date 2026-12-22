/**
 * BrowserAnofoxForecaster — browser-native IForecaster.
 *
 * Uses a native ES module import of @sipemu/anofox-forecast which loads the
 * WASM binary via fetch(). No Node.js APIs are referenced.
 *
 * @module forecast/browser-adapter
 */

import type { DataPoint, ForecastResult, ForecasterType, IForecaster } from '../types.js'
import { AutoModelSelector, type AutoModelSelectorOptions } from './auto-select.js'
import { normalizeForecastArray, validateForecastInput } from './validation.js'
import { predictWithFallback } from './predict.js'

/** Loader that resolves an initialized anofox WASM module. */
export type WasmModuleLoader = () => Promise<Record<string, unknown>>

async function defaultWasmLoader(): Promise<Record<string, unknown>> {
  const mod = await import('@sipemu/anofox-forecast') as unknown as Record<string, unknown>
  try {
    await (mod.default as () => Promise<void>)()
  } catch (error) {
    const cause = String(error)
    throw new Error(
      'Failed to initialize the browser anofox-forecast WASM module. ' +
      'If you use Vite, add optimizeDeps.exclude: ["@sipemu/anofox-forecast"] so the ' +
      'WASM binary is served from node_modules instead of a pre-bundled chunk, ' +
      'or inject a custom loader into BrowserAnofoxForecaster. Cause: ' + cause,
      { cause: error }
    )
  }
  return mod
}

export class BrowserAnofoxForecaster implements IForecaster {
  private selector: AutoModelSelector
  private _modelName = 'AutoForecaster'
  private wasmModule: Promise<Record<string, unknown>> | null = null
  private readonly loadModule: WasmModuleLoader
  readonly type: ForecasterType = 'anofox'

  constructor(enableAutoSelect = true, selectorOptions?: AutoModelSelectorOptions, loadModule: WasmModuleLoader = defaultWasmLoader) {
    this.selector = new AutoModelSelector(enableAutoSelect, selectorOptions)
    this.loadModule = loadModule
  }

  private getWasmModule(): Promise<Record<string, unknown>> {
    if (!this.wasmModule) this.wasmModule = this.loadModule()
    return this.wasmModule
  }

  get modelName(): string { return this._modelName }

  async forecast(context: DataPoint[], horizon: number): Promise<ForecastResult> {
    const { values } = validateForecastInput(context, horizon)
    const mod = await this.getWasmModule()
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
