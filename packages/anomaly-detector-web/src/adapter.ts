/**
 * TimesfmWebAdapter — browser-native IForecaster for `@agentix-e/timesfm-web`.
 *
 * Standalone module: only type imports from the core package are required, so
 * no Node.js built-ins reach the browser bundle. The optional TimesFM Web
 * dependency is loaded lazily through dynamic import() and a descriptive error
 * is thrown when the model path or package is missing.
 *
 * Model families (v3 API):
 *   - `timesfm`  (default): TimesFM 2.5 via `TimesFMModel` + `TimesFMWebInferenceEngine`
 *   - `chronos2`: Chronos-2 native ONNX forecaster (`createChronos2Forecaster`)
 *   - `chronos3`: Chronos-3 native ONNX forecaster (`createChronos3Forecaster`)
 *
 * @module adapter
 */

// ── Inline structural types (subset of core) ──

/** A single data point. */
export interface DataPoint {
  value: number
  timestamp: number
  dimensions?: Record<string, number>
  metadata?: Record<string, unknown>
}

/** Forecast result. */
export interface ForecastResult {
  predicted: number[]
  q10: number[]
  q90: number[]
  horizon: number
  modelName: string
  predictedAt: number
  metadata?: Record<string, unknown>
}

/** Forecaster backend type. */
export type ForecasterType = 'anofox' | 'timesfm' | 'custom'

/** Forecaster interface. */
export interface IForecaster {
  forecast(context: DataPoint[], horizon: number): Promise<ForecastResult>
  readonly modelName: string
  readonly type: ForecasterType
}

export type TimesfmWebExecutionProvider = 'webgpu' | 'wasm' | 'webgl'

/** Forecast model family shipped by `@agentix-e/timesfm-web` 3.x. */
export type TimesfmModelFamily = 'timesfm' | 'chronos2' | 'chronos3'

export interface TimesfmForecastOutputLike {
  pointForecast?: ArrayLike<number> | ArrayLike<ArrayLike<number>>
  quantileForecast?: ArrayLike<unknown>
}

/** Minimal model contract used by the adapter (matches TimesFMModel). */
export interface TimesfmModelLike {
  forecast(horizon: number, inputs: Float32Array[]): Promise<TimesfmForecastOutputLike>
}

/** Minimal model contract for the native Chronos-2/Chronos-3 forecasters. */
export interface ChronosModelLike {
  forecast(params: { horizon: number; targets: Float32Array[] }): Promise<TimesfmForecastOutputLike>
}

export interface TimesfmWebConfig {
  /** Model family (default 'timesfm'). */
  modelFamily?: TimesfmModelFamily
  /** Model URL or path to the ONNX model (required unless modelInstance is provided). */
  modelPath?: string
  /** Alias for modelPath kept for backward compatibility. */
  modelUrl?: string
  /** Display name used in modelName (default depends on modelFamily). */
  model?: string
  /** Maximum context length in samples (default 1024). */
  contextWindow?: number
  /** Default forecast horizon (default 64). */
  horizon?: number
  /** Preferred inference backend (default webgpu -> wasm fallback). */
  executionProvider?: TimesfmWebExecutionProvider
  /** Pre-built model (dependency injection for tests / custom hosts). */
  modelInstance?: TimesfmModelLike | ChronosModelLike
  /** Optional module loader override for custom hosts (defaults to dynamic import). */
  loadModule?: (pkg: string) => Promise<Record<string, unknown>>
}

const FAMILY_PREFIX: Record<TimesfmModelFamily, string> = {
  timesfm: 'TimesFM',
  chronos2: 'Chronos2',
  chronos3: 'Chronos3',
}

const FAMILY_DEFAULT_MODEL: Record<TimesfmModelFamily, string> = {
  timesfm: 'timesfm-2.5-200m',
  chronos2: 'chronos-2',
  chronos3: 'chronos-3',
}

const CHRONOS_CREATOR: Record<'chronos2' | 'chronos3', string> = {
  chronos2: 'createChronos2Forecaster',
  chronos3: 'createChronos3Forecaster',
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
 *   - quantile-major: [series][10][horizon]  (TimesFM 2.5 v3 and Chronos-2/3)
 *   - horizon-major:  [series][horizon][10]  (legacy TimesFM 2.x exports)
 *
 * When `horizon === 10` both layouts are 10×10; the canonical v3
 * quantile-major layout wins.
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
  const row0 = rows[0]
  if (!isArrayLike(row0)) return { q10: [], q90: [] }

  const rowsLen = rows.length
  const colsLen = row0.length
  const ambiguousSquare = horizon === 10 && rowsLen === 10 && colsLen === 10
  // Horizon-major: rows are horizons, each row carries 10 quantile values.
  if (!ambiguousSquare && rowsLen === horizon && colsLen > 1) {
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

export class TimesfmWebAdapter implements IForecaster {
  readonly type: ForecasterType = 'timesfm'
  private config: Required<Pick<TimesfmWebConfig, 'modelFamily' | 'model' | 'contextWindow' | 'horizon'>> & TimesfmWebConfig
  private model: TimesfmModelLike | ChronosModelLike | null = null

  constructor(config?: TimesfmWebConfig) {
    const family = config?.modelFamily ?? 'timesfm'
    if (!(family in FAMILY_PREFIX)) {
      throw new RangeError(`Unsupported TimesFM modelFamily: ${String(family)}`)
    }
    this.config = {
      contextWindow: 1024,
      horizon: 64,
      ...config,
      modelFamily: family,
      model: config?.model ?? FAMILY_DEFAULT_MODEL[family],
    }
    if (!Number.isInteger(this.config.contextWindow) || this.config.contextWindow < 8) {
      throw new RangeError('TimesFM contextWindow must be an integer >= 8')
    }
    if (!Number.isInteger(this.config.horizon) || this.config.horizon < 1) {
      throw new RangeError('TimesFM horizon must be a positive integer')
    }
    if (this.config.executionProvider !== undefined &&
      !['webgpu', 'wasm', 'webgl'].includes(this.config.executionProvider)) {
      throw new RangeError(`Unsupported TimesFM executionProvider: ${this.config.executionProvider}`)
    }
  }

  get modelName(): string {
    return `${FAMILY_PREFIX[this.config.modelFamily]}-${this.config.model}`
  }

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
    const input = new Float32Array(values)
    const raw: TimesfmForecastOutputLike = this.config.modelFamily === 'timesfm'
      ? await (model as TimesfmModelLike).forecast(horizon, [input])
      : await (model as ChronosModelLike).forecast({ horizon, targets: [input] })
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

  private async ensureModel(): Promise<TimesfmModelLike | ChronosModelLike> {
    if (this.model) return this.model
    if (this.config.modelInstance) {
      this.model = this.config.modelInstance
      return this.model
    }
    const modelPath = this.config.modelPath ?? this.config.modelUrl
    if (!modelPath) {
      throw new Error(
        'TimesFM Web modelPath is required. Provide forecaster.timesfm.modelPath or modelUrl.\n' +
        '  createWebDetector({ forecaster: { type: "timesfm", timesfm: { modelPath: "/models/timesfm-2.5.onnx" } } })'
      )
    }
    const mod = await this.loadRuntimeModule()
    if (this.config.modelFamily === 'timesfm') {
      const model = await this.createTimesfmModel(mod, modelPath)
      this.model = model
      return model
    }
    const model = await this.createChronosModel(mod, modelPath, this.config.modelFamily)
    this.model = model
    return model
  }

  private async loadRuntimeModule(): Promise<Record<string, unknown>> {
    const pkgName = '@agentix-e/timesfm-web'
    try {
      const loader = this.config.loadModule ?? ((name: string) => import(/* @vite-ignore */ name) as Promise<Record<string, unknown>>)
      return await loader(pkgName)
    } catch (err) {
      const message = (err as Error).message ?? ''
      if (message.includes('Cannot find') || message.includes('ERR_MODULE_NOT_FOUND') ||
        message.includes('Failed to resolve')) {
        throw new Error(
          'TimesFM Web is not installed. Install it:\n' +
          '  npm install @agentix-e/timesfm-web onnxruntime-web\n' +
          'Or use anofox-forecast (default): createDetector()'
        )
      }
      throw err
    }
  }

  private resolveProviders(): Array<'webgpu' | 'wasm' | 'webgl'> {
    const provider = this.config.executionProvider
    return provider === 'wasm'
      ? ['wasm']
      : provider === 'webgl'
        ? ['webgl', 'wasm']
        : ['webgpu', 'wasm']
  }

  private async createTimesfmModel(
    mod: Record<string, unknown>,
    modelPath: string
  ): Promise<TimesfmModelLike> {
    const EngineCtor = mod.TimesFMWebInferenceEngine as new (
      config: unknown,
      providers?: string[]
    ) => unknown
    const ModelClass = mod.TimesFMModel as {
      fromPretrained: (options: { modelPath: string; engine: unknown }) => Promise<TimesfmModelLike & { compile?: (cfg: unknown) => unknown }>
    }
    if (!EngineCtor || !ModelClass?.fromPretrained) {
      throw new Error('Installed @agentix-e/timesfm-web does not expose the TimesFM 2.x API')
    }
    const engine = new EngineCtor(mod.TIMESFM_25_CONFIG ?? undefined, this.resolveProviders())
    const model = await ModelClass.fromPretrained({ modelPath, engine })
    if (model.compile && typeof mod.createForecastConfig === 'function') {
      model.compile((mod.createForecastConfig as (cfg: Record<string, unknown>) => unknown)({
        maxContext: this.config.contextWindow,
        maxHorizon: Math.max(this.config.horizon, 256),
      }))
    }
    return model
  }

  private async createChronosModel(
    mod: Record<string, unknown>,
    modelPath: string,
    family: 'chronos2' | 'chronos3'
  ): Promise<ChronosModelLike> {
    const creator = mod[CHRONOS_CREATOR[family]]
    if (typeof creator !== 'function') {
      throw new Error(
        `Installed @agentix-e/timesfm-web does not expose the ${FAMILY_PREFIX[family]} backend. ` +
        'Install @agentix-e/timesfm-web >= 3.0.0'
      )
    }
    return (creator as (
      source: string,
      options: { maxContext: number; maxHorizon: number },
      sessionOptions: { executionProviders: Array<'webgpu' | 'wasm' | 'webgl'> }
    ) => Promise<ChronosModelLike>)(modelPath, {
      maxContext: this.config.contextWindow,
      maxHorizon: Math.max(this.config.horizon, 256),
    }, {
      executionProviders: this.resolveProviders(),
    })
  }
}
