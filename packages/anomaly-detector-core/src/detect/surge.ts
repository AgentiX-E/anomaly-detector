/**
 * Causal multivariate surge-evidence channel.
 *
 * Combines three strictly causal, scale-free evidence streams computed from
 * the raw per-dimension observations and returns the weighted evidence that is
 * added to the fused multivariate score:
 *
 *   - Volatility surge (CUSUM): each dimension's trailing 64-sample standard
 *     deviation is log-transformed and standardised against its own trailing
 *     `standardizeWindow` mean and standard deviation (floored at
 *     `standardizeFloor` and clipped to +/-`clip`). A one-sided CUSUM with
 *     drift allowance `cusumAllowance` accumulates sustained positive
 *     standardised volatility; the per-sample maximum across dimensions is
 *     mapped by `log1p` and weighted by `cusumWeight`. The trailing 4096-sample
 *     mean of that log-CUSUM stream forms a slow baseline; its positive excess
 *     (`max(0, x - mean)`) is an onset-sensitive term weighted by
 *     `excessWeight`.
 *   - Dispersion expansion: each dimension's trailing `expansionWindow`
 *     standard deviation is log-transformed and compared to a frozen warmup
 *     anchor of the same statistic (robust median and MAD scale learned from
 *     observations `expansionWindow - 1 .. expansionWarmup - 1`). Positive
 *     deviations above `expansionMinDeviation` are capped, max-pooled across
 *     dimensions, mapped by `log1p` and weighted by `expansionWeight`.
 *     Only continuous dimensions (at least three distinct observed values)
 *     contribute, so binary indicator channels cannot fabricate expansion.
 *
 * All operations use only observations observed up to and including the
 * current sample; no future information is used. State is bounded
 * (`O(dimensions * (dispersionWindow + expansionWindow + standardizeWindow) +
 * baselineWindow)`) and fully serialisable.
 *
 * @module detect/surge
 */

import { robustAnchor } from './dispersion.js'

/** Configuration of the causal multivariate surge-evidence channel. */
export interface MultivariateSurgeConfig {
  /** Trailing window for the per-dimension volatility standard deviation (>= 4). */
  dispersionWindow: number
  /** Trailing window standardising the log-dispersion stream (>= 2). */
  standardizeWindow: number
  /** Floor of the rolling standardisation scale (> 0). */
  standardizeFloor: number
  /** Symmetric clip bound of the standardised log-dispersion stream (> 0). */
  clip: number
  /** Drift allowance subtracted from each standardised observation (>= 0). */
  cusumAllowance: number
  /** Weight of the log1p max-CUSUM evidence in the fused score (>= 0). */
  cusumWeight: number
  /** Trailing window for the slow baseline of the log-CUSUM stream (>= 2). */
  baselineWindow: number
  /** Weight of the positive baseline excess of the log-CUSUM stream (>= 0). */
  excessWeight: number
  /** Trailing window for the anchored dispersion-expansion standard deviation (>= 4). */
  expansionWindow: number
  /**
   * Number of samples after which the expansion anchor freezes (>= 8 and
   * at least `expansionWindow + 7`, so the anchor sees 8+ values).
   */
  expansionWarmup: number
  /** Minimum upward deviation above the anchor before expansion is emitted (>= 0). */
  expansionMinDeviation: number
  /** Weight of the log1p dispersion-expansion evidence (>= 0). */
  expansionWeight: number
}

export type MultivariateSurgeConfigInput = Partial<MultivariateSurgeConfig>

/** Default causal multivariate surge-evidence configuration. */
export const DEFAULT_SURGE_CONFIG: MultivariateSurgeConfig = {
  dispersionWindow: 64,
  standardizeWindow: 2048,
  standardizeFloor: 0.05,
  clip: 5,
  cusumAllowance: 0.25,
  cusumWeight: 0.07,
  baselineWindow: 4096,
  excessWeight: 0.07,
  expansionWindow: 32,
  expansionWarmup: 1024,
  expansionMinDeviation: 0.5,
  expansionWeight: 0.175,
}

/** Serializable state of one dimension of the surge-evidence channel. */
export interface SurgeDimensionState {
  /** Number of finite observations processed for this dimension. */
  samples: number
  /** Current CUSUM statistic (>= 0). */
  cusum: number
  /** First distinct observed value, or null before any sample. */
  first: number | null
  /** Second distinct observed value, or null until observed. */
  second: number | null
  /** Whether three or more distinct values have been observed. */
  continuous: boolean
  /** Chronological tail of the dispersion-window ring (<= dispersionWindow). */
  dispRing: number[]
  /** Chronological tail of the expansion-window ring (<= expansionWindow). */
  expRing: number[]
  /** Chronological tail of the log-dispersion standardisation ring. */
  logStdRing: number[]
  /** Running sum of the log-dispersion standardisation ring. */
  logStdSum: number
  /** Running sum of squares of the log-dispersion standardisation ring. */
  logStdSumSq: number
  /** Whether the frozen expansion anchor has been estimated. */
  anchorReady: boolean
  /** Frozen warmup anchor centre of the log-dispersion. */
  anchorCenter: number
  /** Frozen warmup anchor robust scale of the log-dispersion (> 0 when ready). */
  anchorScale: number
  /** Collected warmup log-dispersions before the anchor freezes. */
  expansionWarmup: number[]
}

/** Serializable snapshot of the causal multivariate surge-evidence channel. */
export interface MultivariateSurgeState {
  version: 1
  config: MultivariateSurgeConfig
  dimensionCount: number
  dimensions: SurgeDimensionState[]
  /** Chronological tail of the log-CUSUM baseline ring (<= baselineWindow). */
  baselineRing: number[]
  /** Running sum of the log-CUSUM baseline ring. */
  baselineSum: number
}

/** Weighted causal evidence emitted for one multivariate observation. */
export interface SurgeEvidence {
  /** Weighted evidence added to the envelope-fused score. */
  evidence: number
  /** log1p of the max-over-dimensions CUSUM statistic. */
  cusum: number
  /** Positive excess of the CUSUM stream above its slow baseline. */
  excess: number
  /** log1p of the max-over-continuous-dimensions expansion deviation. */
  expansion: number
}

interface SurgeDimension {
  samples: number
  cusum: number
  first: number | null
  second: number | null
  continuous: boolean
  dispRing: Float64Array
  dispHead: number
  dispFilled: number
  expRing: Float64Array
  expHead: number
  expFilled: number
  logRing: Float64Array
  logHead: number
  logFilled: number
  logSum: number
  logSumSq: number
  anchorReady: boolean
  anchorCenter: number
  anchorScale: number
  warmup: number[]
}

const STD_FLOOR = 1e-12
const EXPANSION_EVIDENCE_CAP = 1e6
/** Minimum number of warmup log-dispersions required for a robust anchor. */
const MIN_ANCHOR_VALUES = 8

function cloneConfig(config: MultivariateSurgeConfig): MultivariateSurgeConfig {
  return {
    dispersionWindow: config.dispersionWindow,
    standardizeWindow: config.standardizeWindow,
    standardizeFloor: config.standardizeFloor,
    clip: config.clip,
    cusumAllowance: config.cusumAllowance,
    cusumWeight: config.cusumWeight,
    baselineWindow: config.baselineWindow,
    excessWeight: config.excessWeight,
    expansionWindow: config.expansionWindow,
    expansionWarmup: config.expansionWarmup,
    expansionMinDeviation: config.expansionMinDeviation,
    expansionWeight: config.expansionWeight,
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function requirePositiveFinite(value: unknown, name: string): number {
  if (!isFiniteNumber(value) || value <= 0) {
    throw new RangeError(`surge.${name} must be a positive finite number`)
  }
  return value
}

function requireNonNegativeFinite(value: unknown, name: string): number {
  if (!isFiniteNumber(value) || value < 0) {
    throw new RangeError(`surge.${name} must be a non-negative finite number`)
  }
  return value
}

/** Validate and merge a partial multivariate surge-evidence configuration. */
export function normalizeSurgeConfig(
  input?: MultivariateSurgeConfigInput | null,
): MultivariateSurgeConfig {
  const d = DEFAULT_SURGE_CONFIG
  const merged: MultivariateSurgeConfig = {
    dispersionWindow: input?.dispersionWindow ?? d.dispersionWindow,
    standardizeWindow: input?.standardizeWindow ?? d.standardizeWindow,
    standardizeFloor: input?.standardizeFloor ?? d.standardizeFloor,
    clip: input?.clip ?? d.clip,
    cusumAllowance: input?.cusumAllowance ?? d.cusumAllowance,
    cusumWeight: input?.cusumWeight ?? d.cusumWeight,
    baselineWindow: input?.baselineWindow ?? d.baselineWindow,
    excessWeight: input?.excessWeight ?? d.excessWeight,
    expansionWindow: input?.expansionWindow ?? d.expansionWindow,
    expansionWarmup: input?.expansionWarmup ?? d.expansionWarmup,
    expansionMinDeviation: input?.expansionMinDeviation ?? d.expansionMinDeviation,
    expansionWeight: input?.expansionWeight ?? d.expansionWeight,
  }
  if (!Number.isInteger(merged.dispersionWindow) || merged.dispersionWindow < 4) {
    throw new RangeError('surge.dispersionWindow must be an integer >= 4')
  }
  if (!Number.isInteger(merged.standardizeWindow) || merged.standardizeWindow < 2) {
    throw new RangeError('surge.standardizeWindow must be an integer >= 2')
  }
  requirePositiveFinite(merged.standardizeFloor, 'standardizeFloor')
  requirePositiveFinite(merged.clip, 'clip')
  requireNonNegativeFinite(merged.cusumAllowance, 'cusumAllowance')
  requireNonNegativeFinite(merged.cusumWeight, 'cusumWeight')
  if (!Number.isInteger(merged.baselineWindow) || merged.baselineWindow < 2) {
    throw new RangeError('surge.baselineWindow must be an integer >= 2')
  }
  requireNonNegativeFinite(merged.excessWeight, 'excessWeight')
  if (!Number.isInteger(merged.expansionWindow) || merged.expansionWindow < 4) {
    throw new RangeError('surge.expansionWindow must be an integer >= 4')
  }
  if (
    !Number.isInteger(merged.expansionWarmup) ||
    merged.expansionWarmup < merged.expansionWindow + MIN_ANCHOR_VALUES - 1
  ) {
    throw new RangeError('surge.expansionWarmup must be an integer >= expansionWindow + 7')
  }
  requireNonNegativeFinite(merged.expansionMinDeviation, 'expansionMinDeviation')
  requireNonNegativeFinite(merged.expansionWeight, 'expansionWeight')
  return merged
}

/**
 * Numerically stable variance of a full circular ring. Deviations are taken
 * relative to the oldest ring value so flat windows yield exactly zero instead
 * of cancelling `E[x^2] - E[x]^2` contamination.
 */
function centeredVariance(ring: Float64Array, head: number, length: number): number {
  const ref = ring[head]!
  let sum = 0
  let sumSq = 0
  for (let i = head; i < length; i++) {
    const delta = ring[i]! - ref
    sum += delta
    sumSq += delta * delta
  }
  for (let i = 0; i < head; i++) {
    const delta = ring[i]! - ref
    sum += delta
    sumSq += delta * delta
  }
  const mean = sum / length
  return Math.max(0, sumSq / length - mean * mean)
}

function zeroEvidence(): SurgeEvidence {
  return { evidence: 0, cusum: 0, excess: 0, expansion: 0 }
}

function ringValues(ring: Float64Array, head: number, filled: number): number[] {
  const out: number[] = []
  const capacity = ring.length
  for (let i = 0; i < filled; i++) out.push(ring[(head + i) % capacity]!)
  return out
}

function restoreRing(
  source: unknown,
  capacity: number,
): { ring: Float64Array; filled: number } | null {
  if (!Array.isArray(source) || source.length > capacity) return null
  const ring = new Float64Array(capacity)
  for (let i = 0; i < source.length; i++) {
    const value: unknown = source[i]
    if (!isFiniteNumber(value)) return null
    ring[i] = value
  }
  return { ring, filled: source.length }
}

function restoreNullable(source: unknown): { value: number | null } | null {
  if (source === null) return { value: null }
  if (isFiniteNumber(source)) return { value: source }
  return null
}

/**
 * Causal multivariate surge-evidence channel. The first `update()` call fixes
 * the dimension count; a later update with a different dimension count resets
 * and re-initialises the channel.
 */
export class MultivariateSurgeChannel {
  private config: MultivariateSurgeConfig
  private dimensions = 0
  private dimList: SurgeDimension[] = []
  private baselineRing: Float64Array
  private baselineHead = 0
  private baselineFilled = 0
  private baselineSum = 0

  constructor(input?: MultivariateSurgeConfigInput) {
    this.config = normalizeSurgeConfig(input)
    this.baselineRing = new Float64Array(this.config.baselineWindow)
  }

  /** Current configuration (defensive copy). */
  getConfig(): MultivariateSurgeConfig {
    return cloneConfig(this.config)
  }

  /** Number of dimensions fixed by the first observation (0 before any update). */
  get dimensionCount(): number {
    return this.dimensions
  }

  /**
   * Feed one multivariate observation and return the causal weighted surge
   * evidence. Non-finite dimensions are skipped for that sample; arrays that
   * are not array-like or empty return zero evidence without mutating state.
   */
  update(values: readonly number[]): SurgeEvidence {
    const rawValues = values as unknown
    if (
      rawValues === null ||
      rawValues === undefined ||
      typeof (rawValues as { length?: unknown }).length !== 'number'
    ) {
      return zeroEvidence()
    }
    const valuesList = rawValues as ArrayLike<number>
    const dims = valuesList.length
    if (dims === 0) return zeroEvidence()
    if (this.dimensions !== dims) this.resetDimensions(dims)
    const cfg = this.config
    const dispLen = cfg.dispersionWindow
    const expLen = cfg.expansionWindow
    const logLen = cfg.standardizeWindow
    let maxCusum = 0
    let maxExpansion = 0
    let anyValid = false
    for (let j = 0; j < dims; j++) {
      const sample = valuesList[j] as unknown
      if (!isFiniteNumber(sample)) continue
      anyValid = true
      const d = this.dimList[j]!
      d.samples++
      if (d.samples === 1) {
        d.first = sample
      } else if (!d.continuous) {
        if (d.second === null) {
          if (sample !== d.first) d.second = sample
        } else if (sample !== d.first && sample !== d.second) {
          d.continuous = true
        }
      }
      // Trailing dispersion standard deviation.
      if (d.dispFilled < dispLen) {
        d.dispRing[(d.dispHead + d.dispFilled) % dispLen] = sample
        d.dispFilled++
      } else {
        d.dispRing[d.dispHead] = sample
        d.dispHead = (d.dispHead + 1) % dispLen
      }
      if (d.dispFilled === dispLen) {
        const variance = centeredVariance(d.dispRing, d.dispHead, dispLen)
        const logStd = Math.log(Math.sqrt(variance) + STD_FLOOR)
        if (d.logFilled < logLen) {
          d.logRing[(d.logHead + d.logFilled) % logLen] = logStd
          d.logFilled++
          d.logSum += logStd
          d.logSumSq += logStd * logStd
        } else {
          const old = d.logRing[d.logHead]!
          d.logRing[d.logHead] = logStd
          d.logSum += logStd - old
          d.logSumSq += logStd * logStd - old * old
          d.logHead = (d.logHead + 1) % logLen
        }
        const logMean = d.logSum / d.logFilled
        const logVariance = Math.max(0, d.logSumSq / d.logFilled - logMean * logMean)
        const scale = Math.max(Math.sqrt(logVariance), cfg.standardizeFloor)
        let z = (logStd - logMean) / scale
        if (z > cfg.clip) z = cfg.clip
        else if (z < -cfg.clip) z = -cfg.clip
        const nextCusum = d.cusum + z - cfg.cusumAllowance
        d.cusum = nextCusum > 0 ? nextCusum : 0
        if (d.cusum > maxCusum) maxCusum = d.cusum
      }
      // Trailing expansion standard deviation.
      if (d.expFilled < expLen) {
        d.expRing[(d.expHead + d.expFilled) % expLen] = sample
        d.expFilled++
      } else {
        d.expRing[d.expHead] = sample
        d.expHead = (d.expHead + 1) % expLen
      }
      if (d.expFilled === expLen) {
        const variance = centeredVariance(d.expRing, d.expHead, expLen)
        const expLogStd = Math.log(Math.sqrt(variance) + STD_FLOOR)
        if (!d.anchorReady) {
          d.warmup.push(expLogStd)
          if (d.samples === cfg.expansionWarmup) {
            const anchor = robustAnchor(d.warmup)
            d.anchorCenter = anchor.center
            d.anchorScale = anchor.scale
            d.anchorReady = true
            d.warmup = []
          }
        } else if (d.continuous) {
          const deviation = (expLogStd - d.anchorCenter) / d.anchorScale
          const evidence = deviation - cfg.expansionMinDeviation
          if (evidence > 0) {
            const capped = Math.min(evidence, EXPANSION_EVIDENCE_CAP)
            if (capped > maxExpansion) maxExpansion = capped
          }
        }
      }
    }
    if (!anyValid) return zeroEvidence()
    const x = Math.log1p(maxCusum)
    const baseLen = cfg.baselineWindow
    if (this.baselineFilled < baseLen) {
      this.baselineRing[(this.baselineHead + this.baselineFilled) % baseLen] = x
      this.baselineFilled++
      this.baselineSum += x
    } else {
      const old = this.baselineRing[this.baselineHead]!
      this.baselineRing[this.baselineHead] = x
      this.baselineSum += x - old
      this.baselineHead = (this.baselineHead + 1) % baseLen
    }
    const baselineMean = this.baselineSum / this.baselineFilled
    const excess = Math.max(0, x - baselineMean)
    const expansion = Math.log1p(maxExpansion)
    const evidence =
      cfg.cusumWeight * x + cfg.excessWeight * excess + cfg.expansionWeight * expansion
    return { evidence, cusum: x, excess, expansion }
  }

  /** Clear all learned state while preserving configuration. */
  reset(): void {
    this.dimensions = 0
    this.dimList = []
    this.baselineRing = new Float64Array(this.config.baselineWindow)
    this.baselineHead = 0
    this.baselineFilled = 0
    this.baselineSum = 0
  }

  /** Serialisable snapshot of the channel state. */
  getState(): MultivariateSurgeState {
    return {
      version: 1,
      config: cloneConfig(this.config),
      dimensionCount: this.dimensions,
      dimensions: this.dimList.map((d) => ({
        samples: d.samples,
        cusum: d.cusum,
        first: d.first,
        second: d.second,
        continuous: d.continuous,
        dispRing: ringValues(d.dispRing, d.dispHead, d.dispFilled),
        expRing: ringValues(d.expRing, d.expHead, d.expFilled),
        logStdRing: ringValues(d.logRing, d.logHead, d.logFilled),
        logStdSum: d.logSum,
        logStdSumSq: d.logSumSq,
        anchorReady: d.anchorReady,
        anchorCenter: d.anchorCenter,
        anchorScale: d.anchorScale,
        expansionWarmup: d.anchorReady ? [] : [...d.warmup],
      })),
      baselineRing: ringValues(this.baselineRing, this.baselineHead, this.baselineFilled),
      baselineSum: this.baselineSum,
    }
  }

  /** Restore a snapshot, tolerating missing or malformed fields by resetting. */
  setState(state?: Partial<MultivariateSurgeState> | null): void {
    this.reset()
    if (!state || typeof state !== 'object') return
    let config: MultivariateSurgeConfig
    try {
      config = normalizeSurgeConfig(state.config ?? this.config)
    } catch {
      return
    }
    const dims = state.dimensionCount
    if (!Number.isInteger(dims) || (dims as number) <= 0) return
    const d = dims as number
    if (!Array.isArray(state.dimensions) || state.dimensions.length !== d) return
    const rebuilt: SurgeDimension[] = []
    for (const raw of state.dimensions) {
      const dimension = restoreDimension(raw, config)
      if (!dimension) {
        this.reset()
        return
      }
      rebuilt.push(dimension)
    }
    const baseline = restoreRing(state.baselineRing, config.baselineWindow)
    if (!baseline || !isFiniteNumber(state.baselineSum)) {
      this.reset()
      return
    }
    this.config = config
    this.dimensions = d
    this.dimList = rebuilt
    this.baselineRing = baseline.ring
    this.baselineHead = 0
    this.baselineFilled = baseline.filled
    this.baselineSum = state.baselineSum
  }

  private resetDimensions(dims: number): void {
    this.reset()
    this.dimensions = dims
    this.dimList = []
    for (let j = 0; j < dims; j++) this.dimList.push(this.createDimension())
  }

  private createDimension(): SurgeDimension {
    return {
      samples: 0,
      cusum: 0,
      first: null,
      second: null,
      continuous: false,
      dispRing: new Float64Array(this.config.dispersionWindow),
      dispHead: 0,
      dispFilled: 0,
      expRing: new Float64Array(this.config.expansionWindow),
      expHead: 0,
      expFilled: 0,
      logRing: new Float64Array(this.config.standardizeWindow),
      logHead: 0,
      logFilled: 0,
      logSum: 0,
      logSumSq: 0,
      anchorReady: false,
      anchorCenter: 0,
      anchorScale: 0,
      warmup: [],
    }
  }
}

function restoreDimension(
  raw: unknown,
  config: MultivariateSurgeConfig,
): SurgeDimension | null {
  if (!raw || typeof raw !== 'object') return null
  const s = raw as Partial<SurgeDimensionState>
  const samples = s.samples
  if (!isFiniteNumber(samples) || !Number.isInteger(samples) || samples < 0) return null
  const cusum = s.cusum
  if (!isFiniteNumber(cusum) || cusum < 0) return null
  const first = restoreNullable(s.first)
  const second = restoreNullable(s.second)
  if (!first || !second) return null
  const disp = restoreRing(s.dispRing, config.dispersionWindow)
  const exp = restoreRing(s.expRing, config.expansionWindow)
  const logStd = restoreRing(s.logStdRing, config.standardizeWindow)
  if (!disp || !exp || !logStd) return null
  if (
    !isFiniteNumber(s.logStdSum) ||
    !isFiniteNumber(s.logStdSumSq) ||
    s.logStdSumSq < 0
  ) {
    return null
  }
  const anchorReady = s.anchorReady === true
  if (!anchorReady && samples >= config.expansionWarmup) return null
  let anchorCenter = 0
  let anchorScale = 0
  if (anchorReady) {
    if (
      !isFiniteNumber(s.anchorCenter) ||
      !isFiniteNumber(s.anchorScale) ||
      s.anchorScale <= 0
    ) {
      return null
    }
    anchorCenter = s.anchorCenter
    anchorScale = s.anchorScale
  }
  const warmup: number[] = []
  if (!anchorReady) {
    if (!Array.isArray(s.expansionWarmup) || s.expansionWarmup.length > config.expansionWarmup) {
      return null
    }
    for (const value of s.expansionWarmup) {
      if (!isFiniteNumber(value)) return null
      warmup.push(value)
    }
  }
  return {
    samples,
    cusum,
    first: first.value,
    second: second.value,
    continuous: s.continuous === true,
    dispRing: disp.ring,
    dispHead: 0,
    dispFilled: disp.filled,
    expRing: exp.ring,
    expHead: 0,
    expFilled: exp.filled,
    logRing: logStd.ring,
    logHead: 0,
    logFilled: logStd.filled,
    logSum: s.logStdSum,
    logSumSq: s.logStdSumSq,
    anchorReady,
    anchorCenter,
    anchorScale,
    warmup,
  }
}
