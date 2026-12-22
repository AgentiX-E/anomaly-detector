/**
 * Shared model execution with graceful fallback for broken WASM models.
 *
 * Some anofox models (notably AutoETSForecaster in current WASM builds) can
 * return empty or non-finite predictions for valid input. Trying the selected
 * model first and then a deterministic fallback chain keeps the pipeline
 * operational without silently returning corrupt forecasts.
 *
 * @module forecast/predict
 */

import { capForecastIntervals } from './intervals.js'

export type ModelCtor = new () => Record<string, unknown>

export interface ModelOutput {
  predicted: number[]
  lower: number[]
  upper: number[]
  modelName: string
}

export interface PredictDeps {
  models: Record<string, ModelCtor>
  autoForecaster?: ModelCtor
  horizon: number
  normalize: (raw: ArrayLike<number> | null | undefined, horizon: number) => number[]
  createTimeSeries?: (values: Float64Array) => unknown
  fallbackOrder?: string[]
}

const DEFAULT_FALLBACK = [
  'AutoForecaster',
  'AutoARIMAForecaster',
  'ThetaForecaster',
  'NaiveForecaster',
]

export function predictWithFallback(
  values: Float64Array,
  requestedModel: string,
  deps: PredictDeps
): ModelOutput {
  const { models, autoForecaster, horizon, normalize } = deps
  const order: string[] = []
  const push = (name: string) => {
    if (name && !order.includes(name)) order.push(name)
  }
  push(requestedModel)
  for (const name of deps.fallbackOrder ?? DEFAULT_FALLBACK) push(name)

  let lastError: Error | null = null
  for (const modelName of order) {
    const ModelCtor = models[modelName] ?? (modelName === 'AutoForecaster' ? autoForecaster : undefined)
    if (!ModelCtor) continue
    try {
      const model = new ModelCtor()
      if (typeof model.fit !== 'function') continue
      const timeSeries = deps.createTimeSeries ? deps.createTimeSeries(values) : undefined
      if (timeSeries !== undefined) (model.fit as (t: unknown) => void)(timeSeries)
      else (model.fit as (t: unknown) => void)(values)
      let predicted: number[] = []
      let lower: number[] = []
      let upper: number[] = []
      if (typeof model.predictWithIntervals === 'function') {
        const raw = (model.predictWithIntervals as (h: number, c: number) => {
          values?: ArrayLike<number>
          lower?: ArrayLike<number>
          upper?: ArrayLike<number>
        })(horizon, 0.90)
        predicted = normalize(raw?.values, horizon)
        lower = normalize(raw?.lower, horizon)
        upper = normalize(raw?.upper, horizon)
        if (lower.length !== predicted.length || upper.length !== predicted.length) {
          lower = []
          upper = []
        }
      } else if (typeof model.predict === 'function') {
        const raw = (model.predict as (h: number) => ArrayLike<number>)(horizon)
        predicted = normalize(raw, horizon)
      }
      if (predicted.length === 0) {
        lastError = new Error(`Forecast model ${modelName} returned no finite predictions`)
        continue
      }
      if (lower.length === predicted.length && upper.length === predicted.length) {
        const capped = capForecastIntervals(values, predicted, lower, upper)
        lower = capped.lower
        upper = capped.upper
      }
      return { predicted, lower, upper, modelName }
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err))
    }
  }
  throw lastError ?? new Error('No forecasting model produced finite predictions')
}
