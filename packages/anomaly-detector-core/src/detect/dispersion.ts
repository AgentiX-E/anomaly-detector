/**
 * Causal dispersion-collapse channel.
 *
 * Tracks the trailing logarithmic dispersion (standard deviation) of the last
 * `windowLength` observations and standardises its collapse against a frozen
 * warmup anchor of the same statistic. Adaptive rolling scales absorb a long
 * constant plateau or frozen sensor into "normal" behaviour within one window,
 * whereas the frozen anchor keeps the dispersion deficit visible for the whole
 * sustained event. Only downward deviations are emitted, because dispersion
 * expansion is already covered by point, difference, residual and subspace
 * channels, while silent/flatlined segments are not.
 *
 * A provisional anchor frozen at half the warmup (`floor(warmupSize / 2)`)
 * covers early-onset collapses until the full warmup anchor is available; its
 * scale is inflated by `sqrt(warmupSize / earlyWarmup)` to account for the
 * smaller anchor sample. The channel is strictly causal, uses bounded state
 * (`windowLength` ring plus at most `warmupSize - windowLength + 1` warmup
 * values) and is fully serialisable.
 *
 * @module detect/dispersion
 */

export interface DispersionShiftConfig {
  /** Number of initial samples whose trailing log-dispersions form the anchor (>= 8). */
  warmupSize: number
  /** Trailing window length used for the local standard deviation (>= 4). */
  windowLength: number
  /**
   * Minimum robust deviation (in anchor-scale units) before a dispersion
   * collapse is emitted; normal quiet variation below this floor is ignored.
   */
  minDeviation: number
}

export type DispersionShiftConfigInput = Partial<DispersionShiftConfig>

/** Default anchored dispersion-collapse configuration. */
export const DEFAULT_DISPERSION_CONFIG: DispersionShiftConfig = {
  warmupSize: 1024,
  windowLength: 32,
  minDeviation: 1.7,
}

/** Serializable state of the anchored dispersion-collapse channel. */
export interface DispersionShiftState {
  config: DispersionShiftConfig
  count: number
  /** Chronological tail of the most recent raw observations (<= windowLength). */
  window: number[]
  /** Warmup log-dispersions collected before the anchor is frozen. */
  warmupLogStds: number[]
  anchorReady: boolean
  anchorCenter: number
  anchorScale: number
  lastZ: number
}

/** Relative floor for the local standard deviation before taking logarithms. */
const STD_FLOOR = 1e-12

/** Minimum robust scale of the log-dispersion anchor (log-scale units). */
const MIN_ANCHOR_SCALE = 0.05

function cloneConfig(config: DispersionShiftConfig): DispersionShiftConfig {
  return {
    warmupSize: config.warmupSize,
    windowLength: config.windowLength,
    minDeviation: config.minDeviation,
  }
}

/** Validate and merge a partial dispersion-collapse configuration. */
export function normalizeDispersionConfig(
  input?: DispersionShiftConfigInput | null,
): DispersionShiftConfig {
  const merged: DispersionShiftConfig = {
    warmupSize: input?.warmupSize ?? DEFAULT_DISPERSION_CONFIG.warmupSize,
    windowLength: input?.windowLength ?? DEFAULT_DISPERSION_CONFIG.windowLength,
    minDeviation: input?.minDeviation ?? DEFAULT_DISPERSION_CONFIG.minDeviation,
  }
  if (!Number.isInteger(merged.warmupSize) || merged.warmupSize < 8) {
    throw new RangeError('dispersion.warmupSize must be an integer >= 8')
  }
  if (!Number.isInteger(merged.windowLength) || merged.windowLength < 4) {
    throw new RangeError('dispersion.windowLength must be an integer >= 4')
  }
  if (merged.windowLength > merged.warmupSize) {
    throw new RangeError('dispersion.windowLength must be <= warmupSize')
  }
  if (
    typeof merged.minDeviation !== 'number' ||
    !Number.isFinite(merged.minDeviation) ||
    merged.minDeviation < 0
  ) {
    throw new RangeError('dispersion.minDeviation must be a non-negative finite number')
  }
  return merged
}

/** Midpoint median of a finite numeric array. */
function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >>> 1
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2
}

/** Linearly interpolated percentile matching the numerical reference. */
function percentileOf(sorted: number[], q: number): number {
  const position = q * (sorted.length - 1)
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]!
  const fraction = position - lower
  return sorted[lower]! + fraction * (sorted[upper]! - sorted[lower]!)
}

/**
 * Robust location and scale of the warmup log-dispersions: median plus
 * MAD-based scale with IQR and standard-deviation fallbacks. The scale is
 * floored at `MIN_ANCHOR_SCALE` so near-constant log-dispersions do not turn
 * numerical noise into saturation.
 */
export function robustAnchor(values: number[]): { center: number; scale: number } {
  const center = medianOf(values)
  const sorted = [...values].sort((a, b) => a - b)
  const deviations = new Array<number>(values.length)
  for (let i = 0; i < values.length; i++) {
    deviations[i] = Math.abs(values[i]! - center)
  }
  let scale = medianOf(deviations) * 1.4826
  if (!Number.isFinite(scale) || scale < STD_FLOOR) {
    scale = (percentileOf(sorted, 0.75) - percentileOf(sorted, 0.25)) / 1.349
  }
  if (!Number.isFinite(scale) || scale < STD_FLOOR) {
    let mean = 0
    for (const value of values) mean += value
    mean /= values.length
    let variance = 0
    for (const value of values) {
      const d = value - mean
      variance += d * d
    }
    scale = Math.sqrt(variance / values.length)
    if (!Number.isFinite(scale) || scale < STD_FLOOR) scale = 1.0
  }
  return { center, scale: Math.max(scale, MIN_ANCHOR_SCALE) }
}

interface EarlyAnchorPlan {
  enabled: boolean
  /** Sample count at which the provisional anchor freezes. */
  warmupSize: number
  /** Number of warmup log-dispersions available at that point. */
  valuesCount: number
  /** Sample-size correction applied to the provisional scale (>= 1). */
  inflation: number
}

/** Derive the provisional half-warmup anchor plan (needs at least 8 values). */
function earlyAnchorPlan(config: DispersionShiftConfig): EarlyAnchorPlan {
  const warmupSize = Math.floor(config.warmupSize / 2)
  const valuesCount = warmupSize - config.windowLength + 1
  const enabled = warmupSize >= config.windowLength && valuesCount >= 8
  return {
    enabled,
    warmupSize,
    valuesCount,
    inflation: enabled ? Math.sqrt(config.warmupSize / warmupSize) : 1,
  }
}

/** Causal anchored dispersion-collapse channel. */
export class DispersionShiftChannel {
  private config: DispersionShiftConfig
  private ring: number[]
  private head = 0
  private filled = 0
  private warmupLogStds: number[] = []
  private anchorReady = false
  private anchorCenter = 0
  private anchorScale = 0
  private earlyAnchorReady = false
  private earlyAnchorCenter = 0
  private earlyAnchorScale = 0
  private count = 0
  private lastZ = 0
  private lastStd = 0

  constructor(input?: DispersionShiftConfigInput) {
    this.config = normalizeDispersionConfig(input)
    this.ring = new Array<number>(this.config.windowLength).fill(0)
  }

  /** Current configuration (read-only copy). */
  getConfig(): DispersionShiftConfig {
    return cloneConfig(this.config)
  }

  /**
   * Feed one observation and return the anchored dispersion-collapse z-score.
   * Non-finite inputs hold the last emitted value without mutating state.
   */
  update(value: number): number {
    if (!Number.isFinite(value)) return this.lastZ
    this.count++
    const length = this.config.windowLength
    if (this.filled < length) {
      this.ring[(this.head + this.filled) % length] = value
      this.filled++
    } else {
      this.ring[this.head] = value
      this.head = (this.head + 1) % length
    }
    let z = 0
    if (this.filled === length) {
      let sum = 0
      let sumSq = 0
      for (let i = 0; i < length; i++) {
        const v = this.ring[(this.head + i) % length]!
        sum += v
        sumSq += v * v
      }
      const mean = sum / length
      const variance = Math.max(0, sumSq / length - mean * mean)
      this.lastStd = Math.sqrt(variance)
      const logStd = Math.log(this.lastStd + STD_FLOOR)
      if (this.count <= this.config.warmupSize) {
        this.warmupLogStds.push(logStd)
        const early = earlyAnchorPlan(this.config)
        if (early.enabled && this.count === early.warmupSize) {
          if (this.warmupLogStds.length >= early.valuesCount) {
            const anchor = robustAnchor(this.warmupLogStds.slice(0, early.valuesCount))
            this.earlyAnchorReady = true
            this.earlyAnchorCenter = anchor.center
            this.earlyAnchorScale = anchor.scale
          } else {
            this.earlyAnchorReady = false
            this.earlyAnchorCenter = 0
            this.earlyAnchorScale = 0
          }
        }
        if (this.count === this.config.warmupSize) {
          this.anchorReady = true
          if (this.warmupLogStds.length >= 8) {
            const anchor = robustAnchor(this.warmupLogStds)
            this.anchorCenter = anchor.center
            this.anchorScale = anchor.scale
          } else {
            this.anchorCenter = 0
            this.anchorScale = 0
          }
        }
        if (early.enabled && this.earlyAnchorReady && this.count > early.warmupSize) {
          const drop = this.earlyAnchorCenter - logStd
          const deviation = drop / (this.earlyAnchorScale * early.inflation)
          const evidence = deviation - this.config.minDeviation
          if (Number.isFinite(evidence) && evidence > 0) {
            z = Math.min(evidence, 1e6)
          }
        }
      } else {
        if (!this.anchorReady) {
          this.anchorReady = true
          if (this.warmupLogStds.length >= 8) {
            const anchor = robustAnchor(this.warmupLogStds)
            this.anchorCenter = anchor.center
            this.anchorScale = anchor.scale
          } else {
            this.anchorCenter = 0
            this.anchorScale = 0
          }
        }
        if (this.anchorScale > 0) {
          const drop = this.anchorCenter - logStd
          const deviation = drop / this.anchorScale
          const evidence = deviation - this.config.minDeviation
          if (Number.isFinite(evidence) && evidence > 0) {
            z = Math.min(evidence, 1e6)
          }
        }
      }
    }
    this.lastZ = z
    return z
  }

  /**
   * Population standard deviation of the most recent raw window (0 until the
   * ring is full). Used by attribution to measure short-window dispersion
   * expansion against the long robust scale.
   */
  recentStdDev(): number {
    return this.lastStd
  }

  /** Clear anchor, raw ring and held score. */
  reset(): void {
    this.ring = new Array<number>(this.config.windowLength).fill(0)
    this.head = 0
    this.filled = 0
    this.warmupLogStds = []
    this.anchorReady = false
    this.anchorCenter = 0
    this.anchorScale = 0
    this.earlyAnchorReady = false
    this.earlyAnchorCenter = 0
    this.earlyAnchorScale = 0
    this.count = 0
    this.lastZ = 0
    this.lastStd = 0
  }

  /** Serialisable snapshot of the channel state. */
  getState(): DispersionShiftState {
    const window: number[] = []
    for (let i = 0; i < this.filled; i++) {
      window.push(this.ring[(this.head + i) % this.config.windowLength]!)
    }
    return {
      config: cloneConfig(this.config),
      count: this.count,
      window,
      warmupLogStds: this.anchorReady ? [] : [...this.warmupLogStds],
      anchorReady: this.anchorReady,
      anchorCenter: this.anchorCenter,
      anchorScale: this.anchorScale,
      lastZ: this.lastZ,
    }
  }

  /** Restore a snapshot, tolerating missing or malformed fields. */
  setState(state?: Partial<DispersionShiftState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: DispersionShiftConfig
    try {
      config = normalizeDispersionConfig(state.config ?? this.config)
    } catch {
      this.reset()
      return
    }
    this.config = config
    this.ring = new Array<number>(config.windowLength).fill(0)
    this.head = 0
    this.filled = 0
    this.warmupLogStds = []
    this.anchorReady = false
    this.anchorCenter = 0
    this.anchorScale = 0
    this.earlyAnchorReady = false
    this.earlyAnchorCenter = 0
    this.earlyAnchorScale = 0
    this.count = 0
    this.lastZ = 0
    this.lastStd = 0
    if (typeof state.count === 'number' && Number.isFinite(state.count) && state.count >= 0) {
      this.count = Math.trunc(state.count)
    }
    let window: number[] = []
    if (Array.isArray(state.window)) {
      let valid = true
      for (const value of state.window) {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          valid = false
          break
        }
        window.push(value)
      }
      if (!valid) window = []
    }
    if (window.length > config.windowLength) {
      window = window.slice(window.length - config.windowLength)
    }
    if (this.count < window.length) this.count = window.length
    for (let i = 0; i < window.length; i++) this.ring[i] = window[i]!
    this.filled = window.length
    if (this.filled === config.windowLength) {
      let sum = 0
      let sumSq = 0
      for (let i = 0; i < this.filled; i++) {
        const value = this.ring[i]!
        sum += value
        sumSq += value * value
      }
      const mean = sum / this.filled
      this.lastStd = Math.sqrt(Math.max(0, sumSq / this.filled - mean * mean))
    }
    const capacity = Math.max(0, config.warmupSize - config.windowLength + 1)
    if (Array.isArray(state.warmupLogStds)) {
      const values: number[] = []
      for (const value of state.warmupLogStds) {
        if (typeof value === 'number' && Number.isFinite(value)) values.push(value)
      }
      this.warmupLogStds = values.slice(Math.max(0, values.length - capacity))
    }
    this.anchorReady = state.anchorReady === true
    if (
      this.anchorReady &&
      typeof state.anchorCenter === 'number' &&
      Number.isFinite(state.anchorCenter)
    ) {
      this.anchorCenter = state.anchorCenter
    }
    if (
      this.anchorReady &&
      typeof state.anchorScale === 'number' &&
      Number.isFinite(state.anchorScale) &&
      state.anchorScale >= 0
    ) {
      this.anchorScale = Math.min(state.anchorScale, 1e12)
    }
    if (typeof state.lastZ === 'number' && Number.isFinite(state.lastZ) && state.lastZ > 0) {
      this.lastZ = Math.min(state.lastZ, 1e6)
    }
    const early = earlyAnchorPlan(config)
    if (
      early.enabled &&
      !this.anchorReady &&
      this.count >= early.warmupSize &&
      this.warmupLogStds.length >= early.valuesCount
    ) {
      const anchor = robustAnchor(this.warmupLogStds.slice(0, early.valuesCount))
      this.earlyAnchorReady = true
      this.earlyAnchorCenter = anchor.center
      this.earlyAnchorScale = anchor.scale
    }
  }
}
