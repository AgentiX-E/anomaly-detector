/**
 * AnofoxForecaster — Node.js IForecaster backed by @sipemu/anofox-forecast WASM.
 *
 * Loads the WASM binary from the installed package once (singleton init) and
 * delegates model selection to AutoModelSelector. Node built-ins are loaded
 * lazily inside `getWasmModule()` so importing the package from a browser
 * bundle (for example the shared `forecast` subpath entry) never evaluates
 * `node:fs` or `node:module` at module load time.
 *
 * @module forecast/anofox-adapter
 */

import type { IForecaster, DataPoint, ForecastResult, ForecasterType } from '../types.js'
import { AutoModelSelector, type AutoModelSelectorOptions } from './auto-select.js'
import { normalizeForecastArray, validateForecastInput } from './validation.js'
import { predictWithFallback } from './predict.js'

interface NodeRequire {
  (id: string): unknown
  resolve(id: string): string
}

let nodeRequire: NodeRequire | null = null
let wasmModule: Record<string, unknown> | null = null
let wasmInitPromise: Promise<Record<string, unknown>> | null = null

async function getNodeRequire(): Promise<NodeRequire> {
  if (nodeRequire) return nodeRequire
  const moduleId = 'node:' + 'module'
  const mod = (await import(/* @vite-ignore */ moduleId)) as {
    createRequire: (url: string) => NodeRequire
  }
  nodeRequire = mod.createRequire(import.meta.url)
  return nodeRequire
}

async function readNodeFile(path: string): Promise<Uint8Array> {
  const fsId = 'node:' + 'fs/promises'
  const fs = (await import(/* @vite-ignore */ fsId)) as {
    readFile: (file: string) => Promise<Uint8Array>
  }
  return fs.readFile(path)
}

async function getWasmModule(): Promise<Record<string, unknown>> {
  if (wasmModule) return wasmModule
  if (!wasmInitPromise) {
    wasmInitPromise = (async () => {
      try {
        const req = await getNodeRequire()
        const mod = req('@sipemu/anofox-forecast') as Record<string, unknown>
        const jsPath = req.resolve('@sipemu/anofox-forecast')
        const wasmPath = jsPath.replace(/\.js$/, '_bg.wasm')
        const bytes = await readNodeFile(wasmPath)
        await (mod.default as (b: Uint8Array) => Promise<void>)(bytes)
        wasmModule = mod
        return mod
      } catch (error) {
        wasmInitPromise = null
        throw new Error(
          'AnofoxForecaster requires Node.js; use BrowserAnofoxForecaster in browsers. ' +
            'Cause: ' + String(error),
          { cause: error }
        )
      }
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
