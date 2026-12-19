/**
 * Causal anchored regime-shift channel.
 *
 * Estimates a frozen baseline from the distribution of trailing window means
 * observed during an initial warmup period, then standardises each subsequent
 * trailing window mean against that anchor. Normalising by the empirical
 * dispersion of warmup window means makes the channel robust to periodic and
 * autocorrelated baselines that a point-level scale would over-amplify, while
 * a frozen anchor preserves sensitivity to sustained level shifts that an
 * adaptive rolling baseline would absorb.
 *
 * A provisional anchor frozen at half the warmup (`floor(warmupSize / 2)`)
 * covers early-onset shifts until the full warmup anchor is available. Its
 * scale is inflated by `sqrt(warmupSize / earlyWarmup)` to account for the
 * smaller sample used to estimate it; the provisional anchor is recomputed
 * deterministically from the retained warmup means when restoring state.
 *
 * At sample t the channel emits the robust z-score of the trailing
 * `windowLength` mean against the median of the warmup window means divided by
 * their MAD-based scale (with IQR and standard-deviation fallbacks). The
 * output is zero before an anchor is available and clamped to `[0, 1e6]`.
 * All statistics use past and current observations only and the channel state
 * is fully serialisable.
 *
 * @module detect/regime
 */

export interface RegimeShiftConfig {
  /** Number of initial samples whose trailing window means form the frozen anchor (>= 8). */
  warmupSize: number
  /** Trailing window length for the regime mean (>= 4 and <= warmupSize). */
  windowLength: number
}

export type RegimeShiftConfigInput = Partial<RegimeShiftConfig>

/**
 * Default anchored regime-shift configuration: 1024-sample frozen anchor over
 * 64-sample trailing window means.
 */
export const DEFAULT_REGIME_CONFIG: RegimeShiftConfig = {
  warmupSize: 1024,
  windowLength: 64,
}

/** Serializable state of the anchored regime-shift channel. */
export interface RegimeShiftState {
  config: RegimeShiftConfig
  count: number
  /** Chronological tail of the most recent raw observations (<= windowLength). */
  window: number[]
  /** Warmup window means collected before the anchor is frozen (<= warmupSize - windowLength + 1). */
  warmupMeans: number[]
  /** Whether the warmup anchor has been frozen. */
  anchorReady: boolean
  /** Median of the warmup window means. */
  anchorCenter: number
  /** Robust scale of the warmup window means (0 when the anchor is unusable). */
  anchorScale: number
  lastZ: number
}

function cloneConfig(config: RegimeShiftConfig): RegimeShiftConfig {
  return {
    warmupSize: config.warmupSize,
    windowLength: config.windowLength,
  }
}

/** Validate and merge a partial anchored regime-shift configuration. */
export function normalizeRegimeConfig(
  input?: RegimeShiftConfigInput | null,
): RegimeShiftConfig {
  const merged: RegimeShiftConfig = {
    warmupSize: input?.warmupSize ?? DEFAULT_REGIME_CONFIG.warmupSize,
    windowLength: input?.windowLength ?? DEFAULT_REGIME_CONFIG.windowLength,
  }
  if (!Number.isInteger(merged.warmupSize) || merged.warmupSize < 8) {
    throw new RangeError('regime.warmupSize must be an integer >= 8')
  }
  if (
    !Number.isInteger(merged.windowLength) ||
    merged.windowLength < 4 ||
    merged.windowLength > merged.warmupSize
  ) {
    throw new RangeError('regime.windowLength must be an integer in [4, warmupSize]')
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
 * Robust location and scale of the warmup window means: median plus MAD-based
 * scale with IQR and standard-deviation fallbacks, mirroring the offline
 * reference implementation.
 */
function robustAnchor(values: number[]): { center: number; scale: number } {
  const center = medianOf(values)
  const sorted = [...values].sort((a, b) => a - b)
  const deviations = new Array<number>(values.length)
  for (let i = 0; i < values.length; i++) {
    deviations[i] = Math.abs(values[i]! - center)
  }
  let scale = medianOf(deviations) * 1.4826
  if (!Number.isFinite(scale) || scale < 1e-12) {
    const q75 = percentileOf(sorted, 0.75)
    const q25 = percentileOf(sorted, 0.25)
    scale = (q75 - q25) / 1.349
  }
  if (!Number.isFinite(scale) || scale < 1e-12) {
    let mean = 0
    for (const value of values) mean += value
    mean /= values.length
    let variance = 0
    for (const value of values) {
      const d = value - mean
      variance += d * d
    }
    scale = Math.sqrt(variance / values.length)
    if (!Number.isFinite(scale) || scale < 1e-12) scale = 1.0
  }
  return { center, scale }
}

interface EarlyAnchorPlan {
  enabled: boolean
  /** Sample count at which the provisional anchor freezes. */
  warmupSize: number
  /** Number of warmup window means available at that point. */
  meansCount: number
  /** Sample-size correction applied to the provisional scale (>= 1). */
  inflation: number
}

/**
 * Derive the provisional half-warmup anchor plan. The anchor is enabled only
 * when the early warmup contains at least 8 trailing window means; otherwise
 * the channel stays silent until the main anchor freezes.
 */
function earlyAnchorPlan(config: RegimeShiftConfig): EarlyAnchorPlan {
  const warmupSize = Math.floor(config.warmupSize / 2)
  const meansCount = warmupSize - config.windowLength + 1
  const enabled = warmupSize >= config.windowLength && meansCount >= 8
  return {
    enabled,
    warmupSize,
    meansCount,
    inflation: enabled ? Math.sqrt(config.warmupSize / warmupSize) : 1,
  }
}

/**
 * Causal anchored regime-shift channel.
 */
export class AnchoredRegimeChannel {
  private config: RegimeShiftConfig
  private ring: number[]
  private head = 0
  private filled = 0
  private warmupMeans: number[] = []
  private anchorReady = false
  private anchorCenter = 0
  private anchorScale = 0
  private earlyAnchorReady = false
  private earlyAnchorCenter = 0
  private earlyAnchorScale = 0
  private count = 0
  private lastZ = 0

  constructor(input?: RegimeShiftConfigInput) {
    this.config = normalizeRegimeConfig(input)
    this.ring = new Array<number>(this.config.windowLength).fill(0)
  }

  /** Current configuration (read-only copy). */
  getConfig(): RegimeShiftConfig {
    return cloneConfig(this.config)
  }

  /**
   * Feed one observation and return the anchored z-score of its trailing
   * window mean. Non-finite inputs hold the last emitted value without
   * mutating state.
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
      for (let i = 0; i < length; i++) sum += this.ring[(this.head + i) % length]!
      const mean = sum / length
      if (this.count <= this.config.warmupSize) {
        this.warmupMeans.push(mean)
        const early = earlyAnchorPlan(this.config)
        if (early.enabled && this.count === early.warmupSize) {
          if (this.warmupMeans.length >= early.meansCount) {
            const anchor = robustAnchor(this.warmupMeans.slice(0, early.meansCount))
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
          if (this.warmupMeans.length >= 8) {
            const anchor = robustAnchor(this.warmupMeans)
            this.anchorCenter = anchor.center
            this.anchorScale = anchor.scale
          } else {
            this.anchorCenter = 0
            this.anchorScale = 0
          }
        }
        if (early.enabled && this.earlyAnchorReady && this.count > early.warmupSize) {
          const deviation =
            Math.abs(mean - this.earlyAnchorCenter) / (this.earlyAnchorScale * early.inflation)
          if (Number.isFinite(deviation) && deviation > 0) {
            z = Math.min(deviation, 1e6)
          }
        }
      } else {
        if (!this.anchorReady) {
          this.anchorReady = true
          if (this.warmupMeans.length >= 8) {
            const anchor = robustAnchor(this.warmupMeans)
            this.anchorCenter = anchor.center
            this.anchorScale = anchor.scale
          } else {
            this.anchorCenter = 0
            this.anchorScale = 0
          }
        }
        if (this.anchorScale > 0) {
          const deviation = Math.abs(mean - this.anchorCenter) / this.anchorScale
          if (Number.isFinite(deviation) && deviation > 0) {
            z = Math.min(deviation, 1e6)
          }
        }
      }
    }
    this.lastZ = z
    return z
  }

  /** Clear anchor, raw ring and held score. */
  reset(): void {
    this.ring = new Array<number>(this.config.windowLength).fill(0)
    this.head = 0
    this.filled = 0
    this.warmupMeans = []
    this.anchorReady = false
    this.anchorCenter = 0
    this.anchorScale = 0
    this.earlyAnchorReady = false
    this.earlyAnchorCenter = 0
    this.earlyAnchorScale = 0
    this.count = 0
    this.lastZ = 0
  }

  /** Serialisable snapshot of the channel state. */
  getState(): RegimeShiftState {
    const window: number[] = []
    for (let i = 0; i < this.filled; i++) {
      window.push(this.ring[(this.head + i) % this.config.windowLength]!)
    }
    return {
      config: cloneConfig(this.config),
      count: this.count,
      window,
      warmupMeans: this.anchorReady ? [] : [...this.warmupMeans],
      anchorReady: this.anchorReady,
      anchorCenter: this.anchorCenter,
      anchorScale: this.anchorScale,
      lastZ: this.lastZ,
    }
  }

  /** Restore a snapshot, tolerating missing or malformed fields. */
  setState(state?: Partial<RegimeShiftState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: RegimeShiftConfig
    try {
      config = normalizeRegimeConfig(state.config ?? this.config)
    } catch {
      this.reset()
      return
    }
    this.config = config
    this.ring = new Array<number>(config.windowLength).fill(0)
    this.head = 0
    this.filled = 0
    this.warmupMeans = []
    this.anchorReady = false
    this.anchorCenter = 0
    this.anchorScale = 0
    this.earlyAnchorReady = false
    this.earlyAnchorCenter = 0
    this.earlyAnchorScale = 0
    this.count = 0
    this.lastZ = 0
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
    const capacity = config.warmupSize - config.windowLength + 1
    if (Array.isArray(state.warmupMeans)) {
      const means: number[] = []
      for (const value of state.warmupMeans) {
        if (typeof value === 'number' && Number.isFinite(value)) {
          means.push(value)
        }
      }
      this.warmupMeans = means.slice(Math.max(0, means.length - capacity))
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
      this.warmupMeans.length >= early.meansCount
    ) {
      const anchor = robustAnchor(this.warmupMeans.slice(0, early.meansCount))
      this.earlyAnchorReady = true
      this.earlyAnchorCenter = anchor.center
      this.earlyAnchorScale = anchor.scale
    }
  }
}
