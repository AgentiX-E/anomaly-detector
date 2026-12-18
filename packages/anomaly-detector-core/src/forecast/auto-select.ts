/**
 * AutoModelSelector — selects a forecasting model from data characteristics.
 *
 * Analyses trend (sampled Mann-Kendall tau), seasonality (ACF peak), series
 * length and intermittency. Thresholds are configurable; an explicit
 * forceModel or seasonalPeriod can be injected for deterministic behaviour.
 *
 * @module forecast/auto-select
 */

import type { DataPoint } from '../types.js'

export interface AutoModelSelectorOptions {
  shortThreshold?: number
  seasonalityThreshold?: number
  trendThreshold?: number
  intermittencyThreshold?: number
  /** Force a specific model; skips heuristics when set. */
  forceModel?: string
  /** Explicit seasonal period in samples; defaults to auto candidate lags. */
  seasonalPeriod?: number
}

export class AutoModelSelector {
  private enabled: boolean
  private shortThreshold: number
  private seasonalityThreshold: number
  private trendThreshold: number
  private intermittencyThreshold: number
  private forceModel: string | undefined
  private seasonalPeriod: number | undefined

  constructor(enabled = true, opts?: AutoModelSelectorOptions) {
    this.enabled = enabled
    this.shortThreshold = opts?.shortThreshold ?? 20
    this.seasonalityThreshold = opts?.seasonalityThreshold ?? 0.3
    this.trendThreshold = opts?.trendThreshold ?? 0.5
    this.intermittencyThreshold = opts?.intermittencyThreshold ?? 0.3
    this.forceModel = opts?.forceModel
    this.seasonalPeriod = opts?.seasonalPeriod

    if (!Number.isFinite(this.shortThreshold) || this.shortThreshold < 1) {
      throw new RangeError('shortThreshold must be >= 1')
    }
    for (const [name, value] of [
      ['seasonalityThreshold', this.seasonalityThreshold],
      ['trendThreshold', this.trendThreshold],
      ['intermittencyThreshold', this.intermittencyThreshold],
    ] as const) {
      if (!Number.isFinite(value) || value < 0 || value > 1) {
        throw new RangeError(`${name} must be in [0, 1]`)
      }
    }
    if (this.seasonalPeriod !== undefined && (!Number.isInteger(this.seasonalPeriod) || this.seasonalPeriod < 2)) {
      throw new RangeError('seasonalPeriod must be an integer >= 2')
    }
  }

  select(context: DataPoint[]): string {
    if (this.forceModel) return this.forceModel
    if (!this.enabled || !Array.isArray(context) || context.length === 0) return 'AutoForecaster'
    const values = context
      .map((p) => (p && Number.isFinite(p.value) ? p.value : NaN))
      .filter((v) => Number.isFinite(v))
    const n = values.length
    if (n === 0) return 'AutoForecaster'

    if (n < this.shortThreshold) return 'ThetaForecaster'

    const zeroRatio = values.filter((v) => Math.abs(v) < 1e-10).length / n
    if (zeroRatio > this.intermittencyThreshold) return 'CrostonForecaster'

    const seasonality = this.computeSeasonality(values)
    if (seasonality > this.seasonalityThreshold) return 'AutoETSForecaster'

    const trend = this.computeTrend(values)
    if (Math.abs(trend) > this.trendThreshold) return 'AutoARIMAForecaster'

    return 'AutoForecaster'
  }

  /** Sampled Mann-Kendall tau: bounded O(n * 20) even for long series. */
  private computeTrend(values: number[]): number {
    const n = values.length
    if (n < 3) return 0
    const stride = Math.max(1, Math.floor(n / 256))
    let concordant = 0
    let discordant = 0
    for (let i = 0; i < n - 1; i += stride) {
      const limit = Math.min(i + 20 * stride, n)
      for (let j = i + stride; j < limit; j += stride) {
        const diff = values[j]! - values[i]!
        if (diff > 0) concordant++
        else if (diff < 0) discordant++
      }
    }
    const total = concordant + discordant
    return total > 0 ? (concordant - discordant) / total : 0
  }

  /** Seasonality strength = max |ACF| at candidate lags. */
  private computeSeasonality(values: number[]): number {
    const n = values.length
    if (n < 15) return 0
    const mean = values.reduce((a, b) => a + b, 0) / n
    const variance = values.reduce((s, v) => s + (v - mean) ** 2, 0) / n
    if (variance < 1e-10) return 0

    const lags = this.seasonalPeriod !== undefined ? [this.seasonalPeriod] : [7, 12, 24]
    let maxAcf = 0
    for (const lag of lags) {
      if (lag >= n / 2) continue
      let acf = 0
      for (let i = 0; i < n - lag; i++) {
        acf += (values[i]! - mean) * (values[i + lag]! - mean)
      }
      acf /= (n - lag) * variance
      maxAcf = Math.max(maxAcf, Math.abs(acf))
    }
    return maxAcf
  }
}
