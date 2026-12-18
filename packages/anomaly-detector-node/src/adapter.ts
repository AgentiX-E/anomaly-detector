/**
 * TimesfmNodeAdapter — IForecaster backed by TimesFM 2.x on ONNX Runtime.
 *
 * Uses the dependency-injected engine/model API of @agentix-e/timesfm-node
 * (v2.x). The optional dependency is loaded lazily through dynamic import();
 * a descriptive error with install instructions is thrown when it is missing
 * or when no model path is configured.
 *
 * @module adapter
 */

import type { IForecaster, DataPoint, ForecastResult, ForecasterType } from '@agentix-e/anomaly-detector-core'

export type TimesfmNodeExecutionProvider = 'cpu' | 'cuda' | 'dml'

export interface TimesfmForecastOutputLike {
  pointForecast?: ArrayLike<number> | ArrayLike<ArrayLike<number>>
  quantileForecast?: ArrayLike<unknown>
}

/** Minimal model contract used by the adapter (matches TimesFMModel v2). */
export interface TimesfmModelLike {
  forecast(horizon: number, inputs: Float32Array[]): Promise<TimesfmForecastOutputLike>
}

export interface TimesfmConfig {
  /** Display name used in modelName. */
  model?: string
  /** Path to the TimesFM ONNX model (required unless modelInstance is provided). */
  modelPath?: string
  /** Maximum context length in samples (default 1024). */
  contextWindow?: number
  /** Default forecast horizon (default 64). */
  horizon?: number
  /** ONNX Runtime execution provider (default 'cpu'). */
  executionProvider?: TimesfmNodeExecutionProvider
  /** Pre-built model (dependency injection for tests / custom hosts). */
  modelInstance?: TimesfmModelLike
  /** Optional module loader override for custom hosts (defaults to dynamic import). */
  loadModule?: (pkg: string) => Promise<Record<string, unknown>>
}

function isArrayLike(value: unknown): value is ArrayLike<unknown> {
  return value !== null && typeof value === 'object' &&
    typeof (value as ArrayLike<unknown>).length === 'number'
}

function extractPointForecast(raw: unknown, horizon: number): number[] {
  if (!isArrayLike(raw) || raw.length === 0) return []
  const first = raw[0]
  let series: ArrayLike<unknown> = raw
  if (first !== null && typeof first === 'object') {
    series = first as ArrayLike<unknown>
  }
  const out: number[] = []
  const limit = Math.min(series.length, horizon)
  for (let i = 0; i < limit; i++) {
    const value = series[i]
    if (typeof value !== 'number' || !Number.isFinite(value)) return []
    out.push(value)
  }
  return out
}

/**
 * Extract 10th/90th percentile forecasts from either supported layout:
 *   - horizon-major:  [series][horizon][10]  (TimesFM 2.x)
 *   - quantile-major: [series][10][horizon]  (legacy)
 */
export function extractQuantileForecast(
  raw: unknown,
  horizon: number
): { q10: number[]; q90: number[] } {
  if (!isArrayLike(raw) || raw.length === 0) return { q10: [], q90: [] }
  let rows: ArrayLike<unknown> = raw
  const first = raw[0]
  if (isArrayLike(first)) {
    const second = first[0]
    if (isArrayLike(second)) rows = first
  }
  if (!isArrayLike(rows) || rows.length === 0) return { q10: [], q90: [] }
  const row0 = rows[0]
  if (!isArrayLike(row0)) return { q10: [], q90: [] }

  const rowsLen = rows.length
  const colsLen = row0.length
  // Horizon-major: rows are horizons, each row carries 10 quantile values.
  if (rowsLen === horizon && colsLen > 1) {
    const q10: number[] = []
    const q90: number[] = []
    for (let i = 0; i < horizon; i++) {
      const row = rows[i]
      if (!isArrayLike(row)) return { q10: [], q90: [] }
      const lo = row[1]
      const hi = row[9]
      if (typeof lo !== 'number' || typeof hi !== 'number' || !Number.isFinite(lo) || !Number.isFinite(hi)) {
        return { q10: [], q90: [] }
      }
      q10.push(lo)
      q90.push(hi)
    }
    return { q10, q90 }
  }
  // Quantile-major: rows are quantiles, each row carries horizon values.
  if (rowsLen >= 10) {
    const loRow = rows[1]
    const hiRow = rows[9]
    if (!isArrayLike(loRow) || !isArrayLike(hiRow)) return { q10: [], q90: [] }
    const limit = Math.min(horizon, loRow.length, hiRow.length)
    const q10: number[] = []
    const q90: number[] = []
    for (let i = 0; i < limit; i++) {
      const lo = loRow[i]
      const hi = hiRow[i]
      if (typeof lo !== 'number' || typeof hi !== 'number' || !Number.isFinite(lo) || !Number.isFinite(hi)) {
        return { q10: [], q90: [] }
      }
      q10.push(lo)
      q90.push(hi)
    }
    return { q10, q90 }
  }
  return { q10: [], q90: [] }
}

export class TimesfmNodeAdapter implements IForecaster {
  readonly type: ForecasterType = 'timesfm'
  private config: Required<Pick<TimesfmConfig, 'model' | 'contextWindow' | 'horizon' | 'executionProvider'>> & TimesfmConfig
  private model: TimesfmModelLike | null = null
  private compiledHorizon = 0

  constructor(config?: TimesfmConfig) {
    this.config = {
      model: 'timesfm-2.5-200m',
      contextWindow: 1024,
      horizon: 64,
      executionProvider: 'cpu',
      ...config,
    }
    if (!Number.isInteger(this.config.contextWindow) || this.config.contextWindow < 8) {
      throw new RangeError('TimesFM contextWindow must be an integer >= 8')
    }
    if (!Number.isInteger(this.config.horizon) || this.config.horizon < 1) {
      throw new RangeError('TimesFM horizon must be a positive integer')
    }
    if (!['cpu', 'cuda', 'dml'].includes(this.config.executionProvider)) {
      throw new RangeError(`Unsupported TimesFM executionProvider: ${this.config.executionProvider}`)
    }
  }

  get modelName(): string { return `TimesFM-${this.config.model}` }

  async forecast(context: DataPoint[], horizon: number): Promise<ForecastResult> {
    if (!Number.isInteger(horizon) || horizon < 1) {
      throw new RangeError('Forecast horizon must be an integer >= 1')
    }
    if (!Array.isArray(context) || context.length < 2) {
      throw new RangeError('TimesFM requires at least 2 context points')
    }
    if (horizon > Math.max(this.config.horizon, 256)) {
      throw new RangeError(`TimesFM horizon ${horizon} exceeds compiled maximum ${Math.max(this.config.horizon, 256)}`)
    }
    const model = await this.ensureModel()
    const values = context
      .slice(-this.config.contextWindow)
      .map((p) => p.value)
    if (values.some((v) => !Number.isFinite(v))) {
      throw new RangeError('TimesFM context contains a non-finite value')
    }
    const raw = await model.forecast(horizon, [new Float32Array(values)])
    const predicted = extractPointForecast(raw.pointForecast, horizon)
    if (predicted.length === 0) {
      throw new Error('TimesFM returned no finite point forecast')
    }
    const { q10, q90 } = extractQuantileForecast(raw.quantileForecast, horizon)
    return {
      predicted,
      q10,
      q90,
      horizon,
      modelName: this.modelName,
      predictedAt: Date.now(),
    }
  }

  private async ensureModel(): Promise<TimesfmModelLike> {
    if (this.model) return this.model
    if (this.config.modelInstance) {
      this.model = this.config.modelInstance
      return this.model
    }
    if (!this.config.modelPath) {
      throw new Error(
        'TimesFM modelPath is required. Provide forecaster.timesfm.modelPath or a modelInstance.\n' +
        '  createNodeDetector({ forecaster: { type: "timesfm", timesfm: { modelPath: "./models/timesfm-2.5.onnx" } } })'
      )
    }
    const pkgName = '@agentix-e/timesfm-node'
    let mod: Record<string, unknown>
    try {
      const loader = this.config.loadModule ?? ((name: string) => import(name) as Promise<Record<string, unknown>>)
      mod = await loader(pkgName)
    } catch (err) {
      const message = (err as Error).message ?? ''
      if (message.includes('Cannot find') || message.includes('ERR_MODULE_NOT_FOUND')) {
        throw new Error(
          'TimesFM is not installed. Install the optional dependency:\n' +
          '  npm install @agentix-e/timesfm-node\n' +
          'Or use anofox-forecast (default): createDetector()'
        )
      }
      throw err
    }
    const EngineCtor = mod.TimesFMNodeEngine as new (
      config: unknown,
      options: { executionProvider: string }
    ) => unknown
    const ModelClass = mod.TimesFMModel as {
      fromPretrained: (options: { modelPath: string; engine: unknown }) => Promise<TimesfmModelLike & { compile?: (cfg: unknown) => unknown }>
    }
    if (!EngineCtor || !ModelClass?.fromPretrained) {
      throw new Error('Installed @agentix-e/timesfm-node does not expose the TimesFM 2.x API')
    }
    const engine = new EngineCtor(mod.TIMESFM_25_CONFIG ?? undefined, {
      executionProvider: this.config.executionProvider,
    })
    const model = await ModelClass.fromPretrained({
      modelPath: this.config.modelPath,
      engine,
    })
    this.compiledHorizon = Math.max(this.config.horizon, 256)
    if (model.compile && typeof mod.createForecastConfig === 'function') {
      model.compile((mod.createForecastConfig as (cfg: Record<string, unknown>) => unknown)({
        maxContext: this.config.contextWindow,
        maxHorizon: this.compiledHorizon,
      }))
    }
    this.model = model
    return model
  }
}
