/**
 * Causal autocorrelation-based seasonal-period estimator.
 *
 * When timestamps are absent or irregular, the seasonal residual channel needs
 * a period inferred from the observed signal itself. This estimator keeps a
 * bounded ring of recent values and, every `updateInterval` samples, computes
 * the normalised autocorrelation function up to `maxLag` using past values
 * only. The strongest interior peak above `threshold` is reported as the
 * candidate period.
 *
 * The estimator never looks ahead: at sample t only values with index <= t
 * are used, and the recomputed period is applied by the caller from t+1 on
 * (after phase backfill from already-observed history).
 *
 * @module detect/period
 */

export interface AutoPeriodConfig {
  /** Enable automatic period inference when no explicit/timestamp period exists. */
  enabled: boolean
  /** Maximum number of trailing samples used for the autocorrelation. */
  history: number
  /** Number of new samples between autocorrelation evaluations. */
  updateInterval: number
  /** Smallest candidate period in samples. */
  minLag: number
  /** Largest candidate period in samples. */
  maxLag: number
  /** Minimum autocorrelation peak to accept a period. */
  threshold: number
  /** Minimum number of samples required before evaluating. */
  minWindow: number
  /**
   * Trust weight in [0, 1] applied to the seasonal channel evidence when the
   * period was inferred by autocorrelation rather than derived from
   * timestamps or supplied explicitly. Autocorrelation candidates are less
   * reliable than known calendar cycles, so down-weighting their evidence
   * limits false positives from spurious or drifting periods.
   */
  trustWeight: number
}

export const DEFAULT_AUTO_PERIOD_CONFIG: AutoPeriodConfig = {
  enabled: true,
  history: 1024,
  updateInterval: 256,
  minLag: 4,
  maxLag: 128,
  threshold: 0.9,
  minWindow: 128,
  trustWeight: 0.3,
}

export type AutoPeriodConfigInput = Partial<AutoPeriodConfig>

/** Serializable state of the estimator. */
export interface AutoPeriodState {
  count: number
  values: number[]
}

export function normalizeAutoPeriodConfig(input?: AutoPeriodConfigInput): AutoPeriodConfig {
  const merged: AutoPeriodConfig = {
    enabled: input?.enabled ?? DEFAULT_AUTO_PERIOD_CONFIG.enabled,
    history: input?.history ?? DEFAULT_AUTO_PERIOD_CONFIG.history,
    updateInterval: input?.updateInterval ?? DEFAULT_AUTO_PERIOD_CONFIG.updateInterval,
    minLag: input?.minLag ?? DEFAULT_AUTO_PERIOD_CONFIG.minLag,
    maxLag: input?.maxLag ?? DEFAULT_AUTO_PERIOD_CONFIG.maxLag,
    threshold: input?.threshold ?? DEFAULT_AUTO_PERIOD_CONFIG.threshold,
    minWindow: input?.minWindow ?? DEFAULT_AUTO_PERIOD_CONFIG.minWindow,
    trustWeight: input?.trustWeight ?? DEFAULT_AUTO_PERIOD_CONFIG.trustWeight,
  }
  if (typeof merged.enabled !== 'boolean') {
    throw new TypeError('autoPeriod.enabled must be a boolean')
  }
  if (!Number.isInteger(merged.history) || merged.history < 8) {
    throw new RangeError('autoPeriod.history must be an integer >= 8')
  }
  if (!Number.isInteger(merged.updateInterval) || merged.updateInterval < 1) {
    throw new RangeError('autoPeriod.updateInterval must be a positive integer')
  }
  if (!Number.isInteger(merged.minLag) || merged.minLag < 2) {
    throw new RangeError('autoPeriod.minLag must be an integer >= 2')
  }
  if (!Number.isInteger(merged.maxLag) || merged.maxLag < merged.minLag) {
    throw new RangeError('autoPeriod.maxLag must be an integer >= minLag')
  }
  if (!Number.isFinite(merged.threshold) || merged.threshold <= 0 || merged.threshold > 1) {
    throw new RangeError('autoPeriod.threshold must be in (0, 1]')
  }
  if (!Number.isInteger(merged.minWindow) || merged.minWindow < 4) {
    throw new RangeError('autoPeriod.minWindow must be an integer >= 4')
  }
  if (typeof merged.trustWeight !== 'number' || !Number.isFinite(merged.trustWeight) || merged.trustWeight < 0 || merged.trustWeight > 1) {
    throw new RangeError('autoPeriod.trustWeight must be a finite number in [0, 1]')
  }
  return merged
}

/**
 * Streaming autocorrelation period estimator.
 */
export class AutoPeriodEstimator {
  private config: AutoPeriodConfig
  private ring: Float64Array
  private head = 0
  private count = 0
  private values: Float64Array

  constructor(input?: AutoPeriodConfigInput) {
    this.config = normalizeAutoPeriodConfig(input)
    this.ring = new Float64Array(this.config.history)
    this.values = new Float64Array(this.config.history)
  }

  getConfig(): AutoPeriodConfig {
    return { ...this.config }
  }

  /**
   * Feed one observation. Returns a candidate period (0 when no significant
   * autocorrelation peak exists) on evaluation steps, otherwise `null`.
   */
  update(value: number): number | null {
    if (!this.config.enabled || !Number.isFinite(value)) return null
    this.ring[this.head] = value
    this.head = (this.head + 1) % this.config.history
    this.count += 1
    if (this.count < this.config.minWindow || this.count % this.config.updateInterval !== 0) {
      return null
    }
    return this.estimate()
  }

  /** Chronological recent values (up to `history`, including the latest). */
  recentValues(): number[] {
    const m = Math.min(this.count, this.config.history)
    const out = new Array<number>(m)
    const start = this.count <= this.config.history ? 0 : this.head
    for (let i = 0; i < m; i++) out[i] = this.ring[(start + i) % this.config.history]!
    return out
  }

  reset(): void {
    this.ring.fill(0)
    this.head = 0
    this.count = 0
  }

  getState(): AutoPeriodState {
    return { count: this.count, values: this.recentValues() }
  }

  setState(state?: Partial<AutoPeriodState> | null): void {
    this.ring.fill(0)
    this.head = 0
    this.count = 0
    if (!state || typeof state !== 'object') return
    const raw = Array.isArray(state.values) ? state.values : []
    const clean = raw.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
    const stored = clean.slice(-this.config.history)
    for (let i = 0; i < stored.length; i++) this.ring[i] = stored[i]!
    this.head = stored.length % this.config.history
    const storedCount = state.count
    if (stored.length < this.config.history) {
      this.count = stored.length
    } else {
      this.count =
        typeof storedCount === 'number' &&
        Number.isFinite(storedCount) &&
        storedCount >= stored.length
          ? Math.trunc(storedCount)
          : stored.length
    }
  }

  private estimate(): number {
    const m = Math.min(this.count, this.config.history)
    const start = this.count <= this.config.history ? 0 : this.head
    let mean = 0
    for (let i = 0; i < m; i++) {
      const v = this.ring[(start + i) % this.config.history]!
      this.values[i] = v
      mean += v
    }
    mean /= m
    let energy = 0
    for (let i = 0; i < m; i++) {
      const d = this.values[i]! - mean
      this.values[i] = d
      energy += d * d
    }
    if (energy <= 1e-12) return 0
    const limit = Math.min(this.config.maxLag, Math.floor(m / 3))
    if (limit < this.config.minLag) return 0
    let bestCorr = 0
    let bestLag = 0
    let prevPrev = 1
    let prev = 0
    for (let i = 0; i < m - 1; i++) prev += this.values[i]! * this.values[i + 1]!
    prev /= energy
    for (let lag = 2; lag <= limit; lag++) {
      let s = 0
      const end = m - lag
      for (let i = 0; i < end; i++) s += this.values[i]! * this.values[i + lag]!
      const corr = s / energy
      const candidateLag = lag - 1
      if (
        candidateLag >= this.config.minLag &&
        prev > this.config.threshold &&
        prev > prevPrev &&
        prev >= corr &&
        prev > bestCorr
      ) {
        bestCorr = prev
        bestLag = candidateLag
      }
      prevPrev = prev
      prev = corr
    }
    if (
      limit >= this.config.minLag &&
      prev > this.config.threshold &&
      prev > prevPrev &&
      prev > bestCorr
    ) {
      bestLag = limit
    }
    return bestLag
  }
}
