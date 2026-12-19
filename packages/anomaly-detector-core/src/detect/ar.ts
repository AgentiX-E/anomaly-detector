/**
 * Causal differenced autoregressive (AR) residual channel.
 *
 * The channel predicts each first difference from the previous `order`
 * differences with a recursive least-squares (RLS) linear predictor. RLS is
 * updated with the current observation only after its residual has been
 * scored, so every emitted score depends on strictly past data. Residuals are
 * standardised against the causal rolling median and robust scale of earlier
 * residuals, and a parallel causal predictability ratio
 * `max(0, 1 - var(residual) / var(target))` measures how much of the target's
 * variation the predictor explains.
 *
 * The predictability ratio lets downstream views trust the AR residual only
 * when the series actually has predictable local dynamics, mitigating the
 * noise amplification of residual tests on irregular or seasonal signals.
 * All state is bounded (at most `order` lags and `scaleWindow` residuals and
 * targets) and fully serialisable so checkpoints reproduce future scores.
 *
 * @module detect/ar
 */

import { RollingWindow } from './rolling-window.js'

export interface ArResidualConfig {
  /** Number of past first differences used as predictor lags (integer >= 1). */
  order: number
  /** RLS forgetting factor in (0, 1]; smaller values adapt faster. */
  forgettingFactor: number
  /** Capacity of the causal residual and predictability windows (integer >= 8). */
  scaleWindow: number
  /** Minimum past residuals before the residual z-score is trusted (integer >= 1). */
  minHistory: number
  /** Initial diagonal regularisation of the RLS covariance matrix (> 0). */
  ridge: number
}

export type ArResidualConfigInput = Partial<ArResidualConfig>

/** Default causal AR configuration: eight lags with slow forgetting. */
export const DEFAULT_AR_CONFIG: ArResidualConfig = {
  order: 8,
  forgettingFactor: 0.999,
  scaleWindow: 512,
  minHistory: 32,
  ridge: 0.01,
}

/** Emission of one observation: robust residual z-score and predictability ratio. */
export interface ArResidualSignal {
  /** Robust z-score of the AR residual against earlier residuals in [0, 1e6]. */
  z: number
  /** Causal predictability ratio in [0, 1] from the prior target/residual window. */
  quality: number
}

/** Serializable state of the causal AR residual channel. */
export interface ArResidualState {
  config: ArResidualConfig
  count: number
  /** Most recent raw observation, or null before the first update. */
  lastValue: number | null
  /** Chronological past first differences used as predictor lags (<= order). */
  lags: number[]
  /** RLS coefficient vector of length `order + 1` (intercept plus lags). */
  theta: number[]
  /** Row-major `(order + 1) x (order + 1)` RLS covariance matrix. */
  covariance: number[]
  /** Chronological past residuals used for robust scaling and predictability. */
  residuals: number[]
  /** Chronological past targets aligned with `residuals`. */
  targets: number[]
  /** Held residual z-score in [0, 1e6]. */
  lastZ: number
  /** Held predictability ratio in [0, 1]. */
  lastQuality: number
}

function cloneConfig(config: ArResidualConfig): ArResidualConfig {
  return {
    order: config.order,
    forgettingFactor: config.forgettingFactor,
    scaleWindow: config.scaleWindow,
    minHistory: config.minHistory,
    ridge: config.ridge,
  }
}

/** Validate and merge a partial causal AR residual configuration. */
export function normalizeArConfig(input?: ArResidualConfigInput | null): ArResidualConfig {
  const merged: ArResidualConfig = {
    order: input?.order ?? DEFAULT_AR_CONFIG.order,
    forgettingFactor: input?.forgettingFactor ?? DEFAULT_AR_CONFIG.forgettingFactor,
    scaleWindow: input?.scaleWindow ?? DEFAULT_AR_CONFIG.scaleWindow,
    minHistory: input?.minHistory ?? DEFAULT_AR_CONFIG.minHistory,
    ridge: input?.ridge ?? DEFAULT_AR_CONFIG.ridge,
  }
  if (!Number.isInteger(merged.order) || merged.order < 1 || merged.order > 64) {
    throw new RangeError('robust.ar.order must be an integer in [1, 64]')
  }
  if (
    typeof merged.forgettingFactor !== 'number' ||
    !Number.isFinite(merged.forgettingFactor) ||
    merged.forgettingFactor <= 0 ||
    merged.forgettingFactor > 1
  ) {
    throw new RangeError('robust.ar.forgettingFactor must be a finite number in (0, 1]')
  }
  if (!Number.isInteger(merged.scaleWindow) || merged.scaleWindow < 8) {
    throw new RangeError('robust.ar.scaleWindow must be an integer >= 8')
  }
  if (!Number.isInteger(merged.minHistory) || merged.minHistory < 1) {
    throw new RangeError('robust.ar.minHistory must be a positive integer')
  }
  if (typeof merged.ridge !== 'number' || !Number.isFinite(merged.ridge) || merged.ridge <= 0) {
    throw new RangeError('robust.ar.ridge must be a positive finite number')
  }
  return merged
}

/** Config of the predictability-gated AR residual view. */
export interface ArViewConfig {
  /** Relative margin relaxed by the predictability ratio before the view takes over. */
  margin: number
  /** Multiplier applied to the clipped, quality-weighted AR log residual. */
  scale: number
  /** Upper bound applied to `log1p(arZ)` before quality weighting (> 0). */
  clip: number
}

export type ArViewConfigInput = Partial<ArViewConfig>

/**
 * Default predictability-gated AR residual view.
 *
 * The view takes the larger of the current score and
 * `(1 - margin * quality) * score + scale * quality * min(log1p(arZ), clip)`.
 * When predictability is zero the score is untouched; when it is one the gate
 * behaves like the other relative-margin views. Calibrated on the full NAB
 * corpus and a fixed TSB-AD-U screening subset, with a broad parameter
 * plateau documented in `docs/BENCHMARK.md`.
 */
export const DEFAULT_AR_VIEW_CONFIG: ArViewConfig = {
  margin: 0.4,
  scale: 0.5,
  clip: 4,
}

/** Validate and merge a partial predictability-gated AR view configuration. */
export function normalizeArViewConfig(input?: ArViewConfigInput | null): ArViewConfig {
  const merged: ArViewConfig = {
    margin: input?.margin ?? DEFAULT_AR_VIEW_CONFIG.margin,
    scale: input?.scale ?? DEFAULT_AR_VIEW_CONFIG.scale,
    clip: input?.clip ?? DEFAULT_AR_VIEW_CONFIG.clip,
  }
  if (
    typeof merged.margin !== 'number' ||
    !Number.isFinite(merged.margin) ||
    merged.margin < 0
  ) {
    throw new RangeError('robust.arView.margin must be a non-negative finite number')
  }
  if (
    typeof merged.scale !== 'number' ||
    !Number.isFinite(merged.scale) ||
    merged.scale < 0
  ) {
    throw new RangeError('robust.arView.scale must be a non-negative finite number')
  }
  if (typeof merged.clip !== 'number' || !Number.isFinite(merged.clip) || merged.clip <= 0) {
    throw new RangeError('robust.arView.clip must be a positive finite number')
  }
  return merged
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function clampQuality(value: number): number {
  if (!isFiniteNumber(value)) return 0
  if (value <= 0) return 0
  if (value >= 1) return 1
  return value
}

function clampZ(value: number): number {
  if (!isFiniteNumber(value) || value <= 0) return 0
  return Math.min(value, 1e6)
}

/**
 * Streaming causal differenced AR residual channel with RLS adaptation.
 */
export class ArResidualChannel {
  private config: ArResidualConfig
  private theta: Float64Array
  private covariance: Float64Array
  private phi: Float64Array
  private pPhi: Float64Array
  private lagRing: Float64Array
  private lagHead = 0
  private lagFilled = 0
  private residualWindow: RollingWindow
  private residualRing: Float64Array
  private targetRing: Float64Array
  private windowHead = 0
  private windowCount = 0
  private residualSum = 0
  private residualSqSum = 0
  private targetSum = 0
  private targetSqSum = 0
  private count = 0
  private lastValue: number | null = null
  private lastZ = 0
  private lastQuality = 0

  constructor(input?: ArResidualConfigInput) {
    this.config = normalizeArConfig(input)
    const dim = this.config.order + 1
    this.theta = new Float64Array(dim)
    this.covariance = new Float64Array(dim * dim)
    this.phi = new Float64Array(dim)
    this.pPhi = new Float64Array(dim)
    this.lagRing = new Float64Array(this.config.order)
    this.residualWindow = new RollingWindow(this.config.scaleWindow)
    this.residualRing = new Float64Array(this.config.scaleWindow)
    this.targetRing = new Float64Array(this.config.scaleWindow)
    this.initCovariance()
  }

  /** Current resolved configuration (deep copy). */
  getConfig(): ArResidualConfig {
    return cloneConfig(this.config)
  }

  /** Predictability ratio emitted by the last finite update, in [0, 1]. */
  get quality(): number {
    return this.lastQuality
  }

  private initCovariance(): void {
    const dim = this.config.order + 1
    this.covariance.fill(0)
    for (let i = 0; i < dim; i++) this.covariance[i * dim + i] = this.config.ridge
  }

  private resetModel(): void {
    this.theta.fill(0)
    this.initCovariance()
  }

  private allocate(config: ArResidualConfig): void {
    this.config = config
    const dim = config.order + 1
    this.theta = new Float64Array(dim)
    this.covariance = new Float64Array(dim * dim)
    this.phi = new Float64Array(dim)
    this.pPhi = new Float64Array(dim)
    this.lagRing = new Float64Array(config.order)
    this.lagHead = 0
    this.lagFilled = 0
    this.residualWindow = new RollingWindow(config.scaleWindow)
    this.residualRing = new Float64Array(config.scaleWindow)
    this.targetRing = new Float64Array(config.scaleWindow)
    this.windowHead = 0
    this.windowCount = 0
    this.residualSum = 0
    this.residualSqSum = 0
    this.targetSum = 0
    this.targetSqSum = 0
    this.count = 0
    this.lastValue = null
    this.lastZ = 0
    this.lastQuality = 0
    this.initCovariance()
  }

  /**
   * Feed one finite observation and emit its causal AR residual z-score and
   * predictability ratio. Non-finite inputs return the held emission without
   * mutating state.
   */
  update(value: number): ArResidualSignal {
    if (!Number.isFinite(value)) {
      return { z: this.lastZ, quality: this.lastQuality }
    }
    const target = this.lastValue === null ? 0 : value - this.lastValue
    if (!Number.isFinite(target)) {
      this.lastValue = value
      this.count += 1
      return { z: this.lastZ, quality: this.lastQuality }
    }
    const order = this.config.order
    let z = 0
    let quality = 0
    if (this.count >= order) {
      this.phi[0] = 1
      for (let j = 0; j < order; j++) {
        this.phi[j + 1] = this.lagRing[(this.lagHead + j) % order]!
      }
      let prediction = 0
      for (let j = 0; j <= order; j++) prediction += this.theta[j]! * this.phi[j]!
      if (!Number.isFinite(prediction)) {
        this.resetModel()
        prediction = 0
      }
      const residual = target - prediction
      if (this.residualWindow.size >= this.config.minHistory) {
        const center = this.residualWindow.median()
        const scale = this.residualWindow.robustScale()
        if (scale > 0) {
          const deviation = Math.abs(residual - center) / scale
          if (Number.isFinite(deviation) && deviation > 0) {
            z = Math.min(deviation, 1e6)
          }
        }
      }
      if (this.windowCount >= this.config.minHistory) {
        const n = this.windowCount
        const meanTarget = this.targetSum / n
        const meanResidual = this.residualSum / n
        const varTarget = Math.max(0, this.targetSqSum / n - meanTarget * meanTarget)
        const varResidual = Math.max(0, this.residualSqSum / n - meanResidual * meanResidual)
        if (varTarget > 1e-12) {
          quality = clampQuality(1 - varResidual / varTarget)
        }
      }
      this.pushWindow(residual, target)
      this.updateModel(residual)
    }
    // Shift the current target into the lag ring after scoring.
    if (this.lagFilled < order) {
      this.lagRing[(this.lagHead + this.lagFilled) % order] = target
      this.lagFilled += 1
    } else {
      this.lagRing[this.lagHead] = target
      this.lagHead = (this.lagHead + 1) % order
    }
    this.lastValue = value
    this.count += 1
    this.lastZ = z
    this.lastQuality = quality
    return { z, quality }
  }

  private pushWindow(residual: number, target: number): void {
    const capacity = this.config.scaleWindow
    if (this.windowCount === capacity) {
      const oldResidual = this.residualRing[this.windowHead]!
      const oldTarget = this.targetRing[this.windowHead]!
      this.residualSum += residual - oldResidual
      this.residualSqSum += residual * residual - oldResidual * oldResidual
      this.targetSum += target - oldTarget
      this.targetSqSum += target * target - oldTarget * oldTarget
    } else {
      this.windowCount += 1
      this.residualSum += residual
      this.residualSqSum += residual * residual
      this.targetSum += target
      this.targetSqSum += target * target
    }
    this.residualRing[this.windowHead] = residual
    this.targetRing[this.windowHead] = target
    this.windowHead = (this.windowHead + 1) % capacity
    this.residualWindow.push(residual)
  }

  private updateModel(residual: number): void {
    const dim = this.config.order + 1
    for (let i = 0; i < dim; i++) {
      const row = i * dim
      let sum = 0
      for (let j = 0; j < dim; j++) sum += this.covariance[row + j]! * this.phi[j]!
      this.pPhi[i] = sum
    }
    let denominator = this.config.forgettingFactor
    for (let j = 0; j < dim; j++) denominator += this.phi[j]! * this.pPhi[j]!
    if (!Number.isFinite(denominator) || denominator <= 1e-12) {
      this.resetModel()
      return
    }
    const gain = new Float64Array(dim)
    for (let i = 0; i < dim; i++) gain[i] = this.pPhi[i]! / denominator
    let valid = true
    for (let i = 0; i < dim; i++) {
      this.theta[i] = this.theta[i]! + gain[i]! * residual
      if (!Number.isFinite(this.theta[i]!)) valid = false
    }
    const inverseForgetting = 1 / this.config.forgettingFactor
    for (let i = 0; i < dim; i++) {
      const row = i * dim
      for (let j = 0; j < dim; j++) {
        const next =
          (this.covariance[row + j]! - gain[i]! * this.pPhi[j]!) * inverseForgetting
        this.covariance[row + j] = next
        if (!Number.isFinite(next)) valid = false
      }
    }
    if (!valid) this.resetModel()
  }

  /** Clear all state and re-initialise the model. */
  reset(): void {
    this.allocate(this.config)
  }

  /** Serializable snapshot (deep copy) of bounded channel state. */
  getState(): ArResidualState {
    const lags: number[] = []
    for (let i = 0; i < this.lagFilled; i++) {
      lags.push(this.lagRing[(this.lagHead + i) % this.config.order]!)
    }
    const residuals = this.residualWindow.toJSON().values
    const targets: number[] = []
    const n = Math.min(residuals.length, this.windowCount)
    for (let i = 0; i < n; i++) {
      const chronological = (this.windowHead - n + i + this.config.scaleWindow) % this.config.scaleWindow
      targets.push(this.targetRing[chronological]!)
    }
    return {
      config: cloneConfig(this.config),
      count: this.count,
      lastValue: this.lastValue,
      lags,
      theta: Array.from(this.theta),
      covariance: Array.from(this.covariance),
      residuals,
      targets,
      lastZ: this.lastZ,
      lastQuality: this.lastQuality,
    }
  }

  /** Restore a snapshot, tolerating partial, legacy or malformed fields. */
  setState(state?: Partial<ArResidualState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: ArResidualConfig
    try {
      config = normalizeArConfig(state.config ?? this.config)
    } catch {
      this.reset()
      return
    }
    this.allocate(config)
    const rawCount = state.count
    if (typeof rawCount === 'number' && Number.isInteger(rawCount) && rawCount >= 0) {
      this.count = rawCount
    }
    if (isFiniteNumber(state.lastValue)) this.lastValue = state.lastValue
    if (Array.isArray(state.lags)) {
      const clean: number[] = []
      for (const value of state.lags) if (isFiniteNumber(value)) clean.push(value)
      const tail = clean.slice(-config.order)
      for (let i = 0; i < tail.length; i++) this.lagRing[i] = tail[i]!
      this.lagFilled = tail.length
      this.lagHead = 0
    }
    const dim = config.order + 1
    let modelValid = Array.isArray(state.theta) && state.theta.length === dim
    if (modelValid) {
      for (const value of state.theta as number[]) if (!isFiniteNumber(value)) modelValid = false
    }
    let covarianceValid =
      Array.isArray(state.covariance) && state.covariance.length === dim * dim
    if (covarianceValid) {
      for (const value of state.covariance as number[]) {
        if (!isFiniteNumber(value)) covarianceValid = false
      }
    }
    if (modelValid && covarianceValid) {
      for (let i = 0; i < dim; i++) this.theta[i] = (state.theta as number[])[i]!
      for (let i = 0; i < dim * dim; i++) {
        this.covariance[i] = (state.covariance as number[])[i]!
      }
    }
    const rawResiduals = Array.isArray(state.residuals) ? state.residuals : []
    const rawTargets = Array.isArray(state.targets) ? state.targets : []
    const residuals: number[] = []
    const targets: number[] = []
    for (const value of rawResiduals) if (isFiniteNumber(value)) residuals.push(value)
    for (const value of rawTargets) if (isFiniteNumber(value)) targets.push(value)
    const aligned = Math.min(residuals.length, targets.length, config.scaleWindow)
    const residualTail = residuals.slice(residuals.length - aligned)
    const targetTail = targets.slice(targets.length - aligned)
    for (let i = 0; i < aligned; i++) {
      const residual = residualTail[i]!
      const target = targetTail[i]!
      this.residualRing[i] = residual
      this.targetRing[i] = target
      this.residualSum += residual
      this.residualSqSum += residual * residual
      this.targetSum += target
      this.targetSqSum += target * target
      this.residualWindow.push(residual)
    }
    this.windowCount = aligned
    this.windowHead = aligned % config.scaleWindow
    this.lastZ = typeof state.lastZ === 'number' ? clampZ(state.lastZ) : 0
    this.lastQuality =
      typeof state.lastQuality === 'number' ? clampQuality(state.lastQuality) : 0
  }
}
