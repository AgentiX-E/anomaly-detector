/**
 * Causal multivariate warmup-envelope channel with adaptive activity gating.
 *
 * The channel learns a per-dimension robust envelope (`q` and `1 - q`
 * quantiles plus the interquartile scale) from the first `warmupSize`
 * observations, calibrates a per-dimension exceedance rate over the next
 * `calibrationSize - warmupSize` observations, and thereafter emits a
 * scale-normalised exceedance evidence stream:
 *
 *   - Each dimension contributes a bounded excess `min(excess / IQR, maxExcess)`
 *     weighted by `exp(-rate / rateScale)`, where `rate` is a causal EWMA of
 *     that dimension's exceedance indicator. Dimensions that exceed their
 *     envelope frequently are therefore automatically suppressed, while
 *     rarely-exceeding channels keep their full evidence.
 *   - A causal rolling mean of the per-sample maximum evidence (`smoothing`)
 *     rewards sustained envelope departures over isolated spikes.
 *   - During `[calibrationSplit, calibrationSize)` a provisional rate model
 *     measures how often the gated evidence fires. The resulting activity
 *     prior initialises a cumulative activity tracker; channels whose
 *     envelope fires persistently (drifting or noisy families) are gated
 *     down, while sparse burst families keep the envelope view active.
 *   - The final score is a reliability-gated fusion between a normalised base
 *     score and the normalised envelope evidence. Before `calibrationSize`
 *     the base score is returned unchanged, so early behaviour is untouched
 *     and no future information is used.
 *
 * An optional causal surge evidence (see `detect/surge`) is added after the
 * envelope fusion, so the envelope's own calibration sees the unchanged base
 * score while the emitted score carries the extra multivariate evidence. An
 * optional pooled window-statistics kNN evidence is added after the sustained
 * envelope, gated by the sample's baseline causal percentile (`1 - pct`) so
 * the channel only promotes points the baseline has not already ranked near
 * the top; the fused score is what the percentile window ranks.
 *
 * A causal sustained-evidence envelope (`sustainWindow`, default 512, and
 * `sustainStrength`, default 0.4) promotes any emitted score below
 * `sustainStrength` times the trailing mean of raw (pre-promotion) scores.
 * Because the ring stores the unsmoothed stream, the envelope cannot
 * self-reinforce; anomaly onsets keep their full magnitude while sustained
 * high-score plateaus retain their evidence across short dips. The promotion
 * is applied before centring and ranking, so both the score and the
 * calibrated percentile are functions of the promoted stream.
 *
 * The channel also calibrates the multivariate percentile output. Before
 * ranking, the fused score is centred by subtracting its trailing mean over
 * `percentileDetrendWindow` samples; this removes slow baseline drift that
 * would otherwise dominate the causal rank. A bounded trailing window
 * (`percentileWindow`) of these centred scores produces a local causal rank
 * in `[0, 1]`. That rank is blended with the global saturating grade
 * `1 - exp(-score)` of the uncentred score using `percentileGradeWeight`
 * (default 0.985): the near-pure grade preserves the cross-time ordering and
 * magnitude of the fused score, while the small trailing centred-rank term
 * breaks grade-saturation ties and retains local-rank separation near the
 * top of the tail (pure local rank alone ranks a moderate excursion in a
 * quiet regime above a stronger one in an active regime). Setting the weight
 * to 0 recovers the pure trailing-centre rank and setting it to 1 yields the
 * pure grade. This replaces the per-dimension maximum percentile (which
 * saturates near one for many dimensions) with a calibrated transform of the
 * jointly fused score while leaving the continuous score unchanged.
 *
 * The weight only controls the reported percentile. The pooled window
 * statistics kNN gate is evaluated with the fixed calibration weight
 * `POOLED_GATE_GRADE_WEIGHT = 0.5` so that reweighting the reported
 * percentile cannot alter the continuous score.
 *
 * The emitted continuous score optionally carries a causal percentile readout
 * gain (`percentileScoreGain`, default 1): after both the pre-gain score and
 * the calibrated percentile are computed, the public score is
 * `score * (1 + percentileScoreGain * readoutPercentile)`, where
 * `readoutPercentile` blends the trailing centred rank and the saturating
 * grade with the fixed `POOLED_GATE_GRADE_WEIGHT = 0.5` so that reweighting
 * the reported percentile (`percentileGradeWeight`) leaves the public score
 * unchanged. The gain is applied only to the returned value, never to the
 * sustain, centring or percentile rings, so it cannot feed back into future
 * state and setting it to 0 recovers the pre-gain score exactly. This couples
 * absolute score magnitude with local calibrated rank: strong-but-routine
 * points are damped relative to the locally unusual points the percentile is
 * designed to isolate.
 *
 * All statistics are strictly causal, all state is bounded by
 * `O(warmupSize * dimensions + dimensions + smoothing + percentileWindow +
 * percentileDetrendWindow + sustainWindow)`, and the full state is
 * serialisable.
 *
 * @module detect/envelope
 */

import { RollingWindow } from './rolling-window.js'

export interface EnvelopeConfig {
  /** Number of initial samples used to estimate per-dimension quantile envelopes (>= 8). */
  warmupSize: number
  /** Number of calibration samples; envelope fusion activates at this index (> calibrationSplit). */
  calibrationSize: number
  /** End of the provisional calibration window used to estimate activity (warmupSize < split < calibrationSize). */
  calibrationSplit: number
  /** Lower/upper quantile tail probability of each envelope in (0, 0.5). */
  quantile: number
  /** Upper bound applied to scale-normalised excess per dimension (> 0). */
  maxExcess: number
  /** Causal EWMA rate of the per-dimension exceedance indicator in (0, 1). */
  rateScale: number
  /** Decay rate of the per-dimension exceedance-rate EWMA in (0, 1). */
  rateAlpha: number
  /** Rolling mean length applied to the raw envelope evidence (>= 1). */
  smoothing: number
  /** Raw gated-evidence threshold counted as an active envelope sample (>= 0). */
  activityThreshold: number
  /** Activity level at which the envelope view is damped to half weight (> 0). */
  activityFloor: number
  /** Pseudo-count of the provisional activity prior in the cumulative tracker (>= 1). */
  activityPrior: number
  /** Exponent controlling the sharpness of the activity gate (> 0). */
  activityPower: number
  /** Absolute floor of the envelope evidence scale used for normalisation (> 0). */
  scaleFloor: number
  /** Relative floor of the warmup IQR that marks a dimension as non-constant (>= 0). */
  minIqrRatio: number
  /** Trailing window used to rank fused scores into causal percentiles (integer >= 16). */
  percentileWindow: number
  /** Trailing window whose mean is subtracted from scores before percentile ranking (integer >= 2). */
  percentileDetrendWindow: number
  /**
   * Weight of the global saturating grade `1 - exp(-score)` in the causal
   * percentile blend in `[0, 1]` (default 0.985). The complementary weight
   * `1 - percentileGradeWeight` applies the trailing centred rank, which
   * breaks grade-saturation ties and preserves local-rank separation near the
   * top of the tail. This weight only affects the reported percentile; the
   * continuous score is independent of it (the pooled evidence gate uses the
   * fixed `POOLED_GATE_GRADE_WEIGHT`).
   */
  percentileGradeWeight: number
  /**
   * Multiplicative readout gain of the causal percentile in [0, 2]
   * (default 1). The emitted score is `score * (1 + percentileScoreGain *
   * readoutPercentile)` where `readoutPercentile` is the rank/grade blend
   * computed with the fixed 0.5 grade weight; the internal sustain, centring
   * and percentile state never stores the gained score, so the readout is a
   * pure causal function of the current sample and past state. Setting the
   * gain to 0 recovers the ungained score bit-for-bit.
   */
  percentileScoreGain: number
  /**
   * Trailing window of the sustained-evidence envelope (integer >= 1,
   * default 512). The emitted score is `max(score, sustainStrength * trailing
   * mean of pre-envelope scores)` computed before the causal percentile rank,
   * so sustained high-score plateaus keep their evidence across short dips.
   */
  sustainWindow: number
  /**
   * Strength of the sustained-evidence envelope in [0, 1] (default 0.4).
   * `0` disables promotion (identity with the pre-envelope score); positive
   * values must stay below the instantaneous score so anomaly onsets keep
   * their full magnitude.
   */
  sustainStrength: number
}

export type EnvelopeConfigInput = Partial<EnvelopeConfig>

/** Default causal multivariate envelope configuration. */
export const DEFAULT_ENVELOPE_CONFIG: EnvelopeConfig = {
  warmupSize: 4096,
  calibrationSize: 16384,
  calibrationSplit: 8192,
  quantile: 0.01,
  maxExcess: 10,
  rateScale: 0.05,
  rateAlpha: 1e-5,
  smoothing: 16,
  activityThreshold: 0.01,
  activityFloor: 0.02,
  activityPrior: 4096,
  activityPower: 2,
  scaleFloor: 1e-3,
  minIqrRatio: 1e-9,
  percentileWindow: 65536,
  percentileDetrendWindow: 8192,
  percentileGradeWeight: 0.985,
  percentileScoreGain: 1,
  sustainWindow: 512,
  sustainStrength: 0.4,
}

/** Serializable snapshot of the multivariate envelope channel. */
export interface EnvelopeState {
  version: 1
  config: EnvelopeConfig
  dimensionCount: number
  count: number
  warmupRows: number[][]
  quantilesReady: boolean
  qLo: number[]
  qHi: number[]
  invSpan: number[]
  exceedCounts: number[]
  rate: number[]
  proxyActiveCount: number
  proxySampleCount: number
  proxyMean: number
  proxyM2: number
  finalized: boolean
  envMean: number
  envScale: number
  proxyActivityRate: number
  baseCount: number
  baseMean: number
  baseM2: number
  baseScale: number
  postActiveCount: number
  ring: number[]
  ringHead: number
  ringSum: number
  percentileValues: number[]
  /** Chronological tail of the score centring ring (<= percentileDetrendWindow). */
  scoreMeanRing: number[]
  /** Running sum of the score centring ring. */
  scoreMeanSum: number
  /** Chronological tail of the sustained-envelope ring (<= sustainWindow). */
  sustainRing?: number[]
  /** Running sum of the sustained-envelope ring. */
  sustainSum?: number
}

const RATE_PRIOR_RATE = 0.01
const RATE_PRIOR_COUNT = 64
const MIN_BASE_SCALE = 1e-12
/**
 * Fixed grade weight of score-affecting readouts: the pooled-evidence
 * importance gate and the percentile readout gain. It must not follow
 * `percentileGradeWeight`, otherwise tuning the reported percentile
 * calibration would change the emitted continuous score.
 */
const POOLED_GATE_GRADE_WEIGHT = 0.5

function cloneConfig(config: EnvelopeConfig): EnvelopeConfig {
  return {
    warmupSize: config.warmupSize,
    calibrationSize: config.calibrationSize,
    calibrationSplit: config.calibrationSplit,
    quantile: config.quantile,
    maxExcess: config.maxExcess,
    rateScale: config.rateScale,
    rateAlpha: config.rateAlpha,
    smoothing: config.smoothing,
    activityThreshold: config.activityThreshold,
    activityFloor: config.activityFloor,
    activityPrior: config.activityPrior,
    activityPower: config.activityPower,
    scaleFloor: config.scaleFloor,
    minIqrRatio: config.minIqrRatio,
    percentileWindow: config.percentileWindow,
    percentileDetrendWindow: config.percentileDetrendWindow,
    percentileGradeWeight: config.percentileGradeWeight,
    percentileScoreGain: config.percentileScoreGain,
    sustainWindow: config.sustainWindow,
    sustainStrength: config.sustainStrength,
  }
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function requirePositiveFinite(value: unknown, name: string): number {
  if (!isFiniteNumber(value) || value <= 0) {
    throw new RangeError(`envelope.${name} must be a positive finite number`)
  }
  return value
}

function requireNonNegativeFinite(value: unknown, name: string): number {
  if (!isFiniteNumber(value) || value < 0) {
    throw new RangeError(`envelope.${name} must be a non-negative finite number`)
  }
  return value
}


/** Validate and merge a partial multivariate envelope configuration. */
export function normalizeEnvelopeConfig(input?: EnvelopeConfigInput | null): EnvelopeConfig {
  const d = DEFAULT_ENVELOPE_CONFIG
  const merged: EnvelopeConfig = {
    warmupSize: input?.warmupSize ?? d.warmupSize,
    calibrationSize: input?.calibrationSize ?? d.calibrationSize,
    calibrationSplit: input?.calibrationSplit ?? d.calibrationSplit,
    quantile: input?.quantile ?? d.quantile,
    maxExcess: input?.maxExcess ?? d.maxExcess,
    rateScale: input?.rateScale ?? d.rateScale,
    rateAlpha: input?.rateAlpha ?? d.rateAlpha,
    smoothing: input?.smoothing ?? d.smoothing,
    activityThreshold: input?.activityThreshold ?? d.activityThreshold,
    activityFloor: input?.activityFloor ?? d.activityFloor,
    activityPrior: input?.activityPrior ?? d.activityPrior,
    activityPower: input?.activityPower ?? d.activityPower,
    scaleFloor: input?.scaleFloor ?? d.scaleFloor,
    minIqrRatio: input?.minIqrRatio ?? d.minIqrRatio,
    percentileWindow: input?.percentileWindow ?? d.percentileWindow,
    percentileDetrendWindow: input?.percentileDetrendWindow ?? d.percentileDetrendWindow,
    percentileGradeWeight: input?.percentileGradeWeight ?? d.percentileGradeWeight,
    percentileScoreGain: input?.percentileScoreGain ?? d.percentileScoreGain,
    sustainWindow: input?.sustainWindow ?? d.sustainWindow,
    sustainStrength: input?.sustainStrength ?? d.sustainStrength,
  }
  if (!Number.isInteger(merged.warmupSize) || merged.warmupSize < 8) {
    throw new RangeError('envelope.warmupSize must be an integer >= 8')
  }
  if (!Number.isInteger(merged.calibrationSplit) || merged.calibrationSplit <= merged.warmupSize) {
    throw new RangeError('envelope.calibrationSplit must be an integer > warmupSize')
  }
  if (
    !Number.isInteger(merged.calibrationSize) ||
    merged.calibrationSize <= merged.calibrationSplit
  ) {
    throw new RangeError('envelope.calibrationSize must be an integer > calibrationSplit')
  }
  if (!isFiniteNumber(merged.quantile) || merged.quantile <= 0 || merged.quantile >= 0.5) {
    throw new RangeError('envelope.quantile must be in (0, 0.5)')
  }
  requirePositiveFinite(merged.maxExcess, 'maxExcess')
  requirePositiveFinite(merged.rateScale, 'rateScale')
  if (!isFiniteNumber(merged.rateAlpha) || merged.rateAlpha <= 0 || merged.rateAlpha >= 1) {
    throw new RangeError('envelope.rateAlpha must be in (0, 1)')
  }
  if (!Number.isInteger(merged.smoothing) || merged.smoothing < 1) {
    throw new RangeError('envelope.smoothing must be an integer >= 1')
  }
  requireNonNegativeFinite(merged.activityThreshold, 'activityThreshold')
  requirePositiveFinite(merged.activityFloor, 'activityFloor')
  if (!Number.isInteger(merged.activityPrior) || merged.activityPrior < 1) {
    throw new RangeError('envelope.activityPrior must be an integer >= 1')
  }
  requirePositiveFinite(merged.activityPower, 'activityPower')
  requirePositiveFinite(merged.scaleFloor, 'scaleFloor')
  requireNonNegativeFinite(merged.minIqrRatio, 'minIqrRatio')
  if (!Number.isInteger(merged.percentileWindow) || merged.percentileWindow < 16) {
    throw new RangeError('envelope.percentileWindow must be an integer >= 16')
  }
  if (
    !Number.isInteger(merged.percentileDetrendWindow) ||
    merged.percentileDetrendWindow < 2
  ) {
    throw new RangeError('envelope.percentileDetrendWindow must be an integer >= 2')
  }
  if (
    !isFiniteNumber(merged.percentileGradeWeight) ||
    merged.percentileGradeWeight < 0 ||
    merged.percentileGradeWeight > 1
  ) {
    throw new RangeError('envelope.percentileGradeWeight must be in [0, 1]')
  }
  if (
    !isFiniteNumber(merged.percentileScoreGain) ||
    merged.percentileScoreGain < 0 ||
    merged.percentileScoreGain > 2
  ) {
    throw new RangeError('envelope.percentileScoreGain must be in [0, 2]')
  }
  if (!Number.isInteger(merged.sustainWindow) || merged.sustainWindow < 1) {
    throw new RangeError('envelope.sustainWindow must be an integer >= 1')
  }
  if (
    !isFiniteNumber(merged.sustainStrength) ||
    merged.sustainStrength < 0 ||
    merged.sustainStrength > 1
  ) {
    throw new RangeError('envelope.sustainStrength must be in [0, 1]')
  }
  return merged
}

/** Linearly interpolated quantile matching the numerical reference. */
function quantileSorted(sorted: Float64Array, q: number): number {
  const n = sorted.length
  if (n === 0) return 0
  if (n === 1) return sorted[0]!
  const position = q * (n - 1)
  const lower = Math.floor(position)
  const upper = Math.ceil(position)
  if (lower === upper) return sorted[lower]!
  const fraction = position - lower
  return sorted[lower]! + fraction * (sorted[upper]! - sorted[lower]!)
}

/** Online mean/M2 pair updated with Welford's recurrence. */
function welfordUpdate(count: number, mean: number, m2: number, value: number): [number, number, number] {
  const next = count + 1
  const delta = value - mean
  const nextMean = mean + delta / next
  const delta2 = value - nextMean
  return [next, nextMean, m2 + delta * delta2]
}

function finiteArray(source: unknown): number[] | null {
  if (!Array.isArray(source)) return null
  const out: number[] = []
  for (const value of source) {
    if (!isFiniteNumber(value)) return null
    out.push(value)
  }
  return out
}

/** Score and calibrated percentile returned for one multivariate sample. */
export interface EnvelopeUpdate {
  score: number
  percentile: number
}

/**
 * Causal cross-channel warmup-envelope channel and reliability-gated score
 * fusion. The first `update()` call fixes the dimension count; a later update
 * with a different dimension count resets the channel and re-initialises it.
 */
export class MultivariateEnvelopeChannel {
  private config: EnvelopeConfig
  private dimensions = 0
  private count = 0
  private warmupBuffer: Float64Array | null = null
  private quantilesReady = false
  private qLo: Float64Array = new Float64Array(0)
  private qHi: Float64Array = new Float64Array(0)
  private invSpan: Float64Array = new Float64Array(0)
  private exceedCounts: Float64Array = new Float64Array(0)
  private rate: Float64Array = new Float64Array(0)
  private proxyActiveCount = 0
  private proxySampleCount = 0
  private proxyMean = 0
  private proxyM2 = 0
  private finalized = false
  private envMean = 0
  private envScale = 1
  private proxyActivityRate = 0
  private baseCount = 0
  private baseMean = 0
  private baseM2 = 0
  private baseScale = 1
  private postActiveCount = 0
  private ring: Float64Array
  private ringHead = 0
  private ringSum = 0
  private percentileWindow: RollingWindow
  private scoreMeanRing: Float64Array
  private scoreMeanHead = 0
  private scoreMeanFilled = 0
  private scoreMeanSum = 0
  private sustainRing: Float64Array
  private sustainHead = 0
  private sustainFilled = 0
  private sustainSum = 0

  constructor(input?: EnvelopeConfigInput) {
    this.config = normalizeEnvelopeConfig(input)
    this.ring = new Float64Array(this.config.smoothing)
    this.percentileWindow = new RollingWindow(this.config.percentileWindow)
    this.scoreMeanRing = new Float64Array(this.config.percentileDetrendWindow)
    this.sustainRing = new Float64Array(this.config.sustainWindow)
  }

  /** Current configuration (defensive copy). */
  getConfig(): EnvelopeConfig {
    return cloneConfig(this.config)
  }

  /** Number of dimensions fixed by the first observation (0 before any update). */
  get dimensionCount(): number {
    return this.dimensions
  }

  /**
   * Feed one multivariate observation together with the base combined score
   * and return the fused score. Observations with non-finite entries are
   * ignored and return the provided base score (or 0 when it is non-finite).
   */
  update(values: readonly number[], baseScore: number): number {
    return this.updateWithPercentile(values, baseScore, 0).score
  }

  /**
   * Feed one multivariate observation and return both the fused score and its
   * causal percentile rank over the trailing `percentileWindow` centred fused
   * scores. `surgeEvidence` is added to the fused score after envelope fusion.
   * Invalid observations leave the channel state untouched and return the
   * base score with `basePercentile` as fallback.
   */
  updateWithPercentile(
    values: readonly number[],
    baseScore: number,
    basePercentile: number,
    surgeEvidence = 0,
    pooledEvidence = 0,
    anchoredEvidence = 0,
  ): EnvelopeUpdate {
    const fallbackPercentile = Number.isFinite(basePercentile)
      ? Math.min(1, Math.max(0, basePercentile))
      : 0
    if (!Number.isFinite(baseScore)) {
      return { score: 0, percentile: fallbackPercentile }
    }
    const surge = Number.isFinite(surgeEvidence) ? surgeEvidence : 0
    const anchored = Number.isFinite(anchoredEvidence) ? anchoredEvidence : 0
    const rawValues = values as unknown
    if (
      rawValues === null ||
      rawValues === undefined ||
      typeof (rawValues as { length?: unknown }).length !== 'number'
    ) {
      return { score: baseScore, percentile: fallbackPercentile }
    }
    const valuesList = rawValues as ArrayLike<number>
    const dims = valuesList.length
    if (dims === 0) return { score: baseScore, percentile: fallbackPercentile }
    for (let j = 0; j < dims; j++) {
      if (!Number.isFinite(valuesList[j]!)) {
        return { score: baseScore, percentile: fallbackPercentile }
      }
    }
    if (this.dimensions !== dims) this.resetDimensions(dims)
    const t = this.count
    if (t === this.config.warmupSize) this.freezeQuantiles()
    if (t < this.config.warmupSize) {
      const buffer = this.warmupBuffer!
      const offset = t * dims
      for (let j = 0; j < dims; j++) buffer[offset + j] = valuesList[j]!
      this.updateBase(baseScore)
      this.count = t + 1
      return this.finishUpdate(baseScore + surge, pooledEvidence, anchored)
    }
    const { calibrationSplit, calibrationSize, maxExcess, rateAlpha, rateScale } = this.config
    if (t < calibrationSize) {
      const proxy = t >= calibrationSplit
      if (t === calibrationSplit) this.initProxyRates()
      let raw = 0
      const invSpan = this.invSpan
      const qLo = this.qLo
      const qHi = this.qHi
      const rate = this.rate
      const exceedCounts = this.exceedCounts
      for (let j = 0; j < dims; j++) {
        const spanInv = invSpan[j]!
        if (spanInv === 0) continue
        const x = valuesList[j]!
        let excess = 0
        if (x > qHi[j]!) excess = x - qHi[j]!
        else if (x < qLo[j]!) excess = qLo[j]! - x
        const indicator = excess > 0 ? 1 : 0
        exceedCounts[j]! += indicator
        if (!proxy) continue
        const nextRate = rate[j]! + rateAlpha * (indicator - rate[j]!)
        rate[j] = nextRate
        if (indicator === 1) {
          const evidence = Math.min(excess * spanInv, maxExcess) * Math.exp(-nextRate / rateScale)
          if (evidence > raw) raw = evidence
        }
      }
      if (proxy) {
        const nextCount = this.proxySampleCount + 1
        const delta = raw - this.proxyMean
        this.proxyMean += delta / nextCount
        this.proxyM2 += delta * (raw - this.proxyMean)
        this.proxySampleCount = nextCount
        if (raw > this.config.activityThreshold) this.proxyActiveCount++
      }
      this.updateBase(baseScore)
      this.count = t + 1
      return this.finishUpdate(baseScore + surge, pooledEvidence, anchored)
    }
    if (!this.finalized) this.finalizeCalibration()
    const invSpan = this.invSpan
    const qLo = this.qLo
    const qHi = this.qHi
    const rate = this.rate
    let raw = 0
    for (let j = 0; j < dims; j++) {
      const spanInv = invSpan[j]!
      if (spanInv === 0) continue
      const x = valuesList[j]!
      let excess = 0
      if (x > qHi[j]!) excess = x - qHi[j]!
      else if (x < qLo[j]!) excess = qLo[j]! - x
      const indicator = excess > 0 ? 1 : 0
      const nextRate = rate[j]! + rateAlpha * (indicator - rate[j]!)
      rate[j] = nextRate
      if (indicator === 1) {
        const evidence = Math.min(excess * spanInv, maxExcess) * Math.exp(-nextRate / rateScale)
        if (evidence > raw) raw = evidence
      }
    }
    const smoothing = this.config.smoothing
    const oldest = this.ring[this.ringHead]!
    this.ring[this.ringHead] = raw
    this.ringSum += raw - oldest
    this.ringHead = (this.ringHead + 1) % smoothing
    const evidence = this.ringSum / smoothing
    if (raw > this.config.activityThreshold) this.postActiveCount++
    const k = t - calibrationSize + 1
    const activity =
      (this.proxyActivityRate * this.config.activityPrior + this.postActiveCount) /
      (this.config.activityPrior + k)
    const gate =
      1 / (1 + Math.pow(activity / this.config.activityFloor, this.config.activityPower))
    const envZ = (evidence - this.envMean) / this.envScale
    const baseZ = (baseScore - this.baseMean) / this.baseScale
    const fusedZ = baseZ + gate * (envZ - baseZ)
    const fused = this.baseMean + this.baseScale * fusedZ
    this.count = t + 1
    const output = Number.isFinite(fused) ? fused : baseScore
    return this.finishUpdate(output + surge, pooledEvidence, anchored)
  }

  /**
   * Sustained-evidence envelope: promote a score that dips below a fraction
   * of the trailing mean of pre-envelope scores. The ring stores the raw
   * (pre-promotion) scores so the envelope remains a function of the
   * unsmoothed stream and cannot self-reinforce.
   */
  private applySustain(score: number): number {
    const capacity = this.config.sustainWindow
    if (this.sustainFilled < capacity) {
      this.sustainRing[(this.sustainHead + this.sustainFilled) % capacity] = score
      this.sustainFilled++
    } else {
      const evicted = this.sustainRing[this.sustainHead]!
      this.sustainRing[this.sustainHead] = score
      this.sustainHead = (this.sustainHead + 1) % capacity
      this.sustainSum -= evicted
    }
    this.sustainSum += score
    const strength = this.config.sustainStrength
    if (strength === 0) return score
    const mean = this.sustainSum / this.sustainFilled
    const promoted = strength * mean
    return promoted > score ? promoted : score
  }

  private finishUpdate(
    score: number,
    pooledEvidence = 0,
    anchoredEvidence = 0,
  ): EnvelopeUpdate {
    score = this.applySustain(score)
    if (Number.isFinite(pooledEvidence) && pooledEvidence !== 0) {
      score += pooledEvidence * this.pooledGate(score)
    }
    if (Number.isFinite(anchoredEvidence) && anchoredEvidence !== 0) {
      score += anchoredEvidence
    }
    const detrendLen = this.config.percentileDetrendWindow
    let evicted = 0
    if (this.scoreMeanFilled < detrendLen) {
      this.scoreMeanRing[(this.scoreMeanHead + this.scoreMeanFilled) % detrendLen] = score
      this.scoreMeanFilled++
    } else {
      evicted = this.scoreMeanRing[this.scoreMeanHead]!
      this.scoreMeanRing[this.scoreMeanHead] = score
      this.scoreMeanHead = (this.scoreMeanHead + 1) % detrendLen
    }
    this.scoreMeanSum += score - evicted
    const centered = score - this.scoreMeanSum / this.scoreMeanFilled
    this.percentileWindow.push(centered)
    const rank = this.percentileWindow.rankPercentile(centered)
    const grade =
      Number.isFinite(score) && score > 0 ? Math.min(1, -Math.expm1(-score)) : 0
    const gradeWeight = this.config.percentileGradeWeight
    const percentile = rank * (1 - gradeWeight) + grade * gradeWeight
    const gain = this.config.percentileScoreGain
    // The readout gain uses the fixed 0.5 grade weight shared with the pooled
    // gate, so tuning the reported percentile never changes the public score.
    const readoutPercentile = rank * (1 - POOLED_GATE_GRADE_WEIGHT) + grade * POOLED_GATE_GRADE_WEIGHT
    const emitted = gain > 0 ? score * (1 + gain * readoutPercentile) : score
    return { score: emitted, percentile }
  }

  /**
   * Causal importance gate `1 - pct` of a candidate score under the current
   * centring and percentile windows, computed without mutating either ring.
   * Used to apply pooled window-statistics evidence where the baseline has
   * not already claimed the high-rank tail, mirroring the baseline percentile
   * the sample would receive.
   */
  private pooledGate(score: number): number {
    const detrendLen = this.config.percentileDetrendWindow
    const evicted = this.scoreMeanFilled < detrendLen
      ? 0
      : this.scoreMeanRing[this.scoreMeanHead]!
    const nextFilled = this.scoreMeanFilled < detrendLen
      ? this.scoreMeanFilled + 1
      : detrendLen
    const nextSum = this.scoreMeanSum + score - evicted
    const centered = score - nextSum / nextFilled
    const rank = this.percentileWindow.rankPercentileIncluding(centered)
    const grade =
      Number.isFinite(score) && score > 0 ? Math.min(1, -Math.expm1(-score)) : 0
    const percentile =
      rank * (1 - POOLED_GATE_GRADE_WEIGHT) + grade * POOLED_GATE_GRADE_WEIGHT
    return Math.max(0, 1 - percentile)
  }

  /** Clear all learned state while preserving configuration. */
  reset(): void {
    this.dimensions = 0
    this.count = 0
    this.warmupBuffer = null
    this.quantilesReady = false
    this.qLo = new Float64Array(0)
    this.qHi = new Float64Array(0)
    this.invSpan = new Float64Array(0)
    this.exceedCounts = new Float64Array(0)
    this.rate = new Float64Array(0)
    this.proxyActiveCount = 0
    this.proxySampleCount = 0
    this.proxyMean = 0
    this.proxyM2 = 0
    this.finalized = false
    this.envMean = 0
    this.envScale = 1
    this.proxyActivityRate = 0
    this.baseCount = 0
    this.baseMean = 0
    this.baseM2 = 0
    this.baseScale = 1
    this.postActiveCount = 0
    this.ring = new Float64Array(this.config.smoothing)
    this.ringHead = 0
    this.ringSum = 0
    this.percentileWindow = new RollingWindow(this.config.percentileWindow)
    this.scoreMeanRing = new Float64Array(this.config.percentileDetrendWindow)
    this.scoreMeanHead = 0
    this.scoreMeanFilled = 0
    this.scoreMeanSum = 0
    this.sustainRing = new Float64Array(this.config.sustainWindow)
    this.sustainHead = 0
    this.sustainFilled = 0
    this.sustainSum = 0
  }

  /** Serialisable snapshot of the channel state. */
  getState(): EnvelopeState {
    const warmupRows: number[][] = []
    if (!this.quantilesReady && this.dimensions > 0 && this.warmupBuffer) {
      const rows = Math.min(this.count, this.config.warmupSize)
      for (let i = 0; i < rows; i++) {
        const row: number[] = []
        const offset = i * this.dimensions
        for (let j = 0; j < this.dimensions; j++) row.push(this.warmupBuffer[offset + j]!)
        warmupRows.push(row)
      }
    }
    return {
      version: 1,
      config: cloneConfig(this.config),
      dimensionCount: this.dimensions,
      count: this.count,
      warmupRows,
      quantilesReady: this.quantilesReady,
      qLo: Array.from(this.qLo),
      qHi: Array.from(this.qHi),
      invSpan: Array.from(this.invSpan),
      exceedCounts: Array.from(this.exceedCounts),
      rate: Array.from(this.rate),
      proxyActiveCount: this.proxyActiveCount,
      proxySampleCount: this.proxySampleCount,
      proxyMean: this.proxyMean,
      proxyM2: this.proxyM2,
      finalized: this.finalized,
      envMean: this.envMean,
      envScale: this.envScale,
      proxyActivityRate: this.proxyActivityRate,
      baseCount: this.baseCount,
      baseMean: this.baseMean,
      baseM2: this.baseM2,
      baseScale: this.baseScale,
      postActiveCount: this.postActiveCount,
      ring: Array.from(this.ring),
      ringHead: this.ringHead,
      ringSum: this.ringSum,
      percentileValues: this.percentileWindow.values(),
      scoreMeanRing: this.scoreMeanRingValues(),
      scoreMeanSum: this.scoreMeanSum,
      sustainRing: this.sustainRingValues(),
      sustainSum: this.sustainSum,
    }
  }

  private sustainRingValues(): number[] {
    const out: number[] = []
    const capacity = this.config.sustainWindow
    for (let i = 0; i < this.sustainFilled; i++) {
      out.push(this.sustainRing[(this.sustainHead + i) % capacity]!)
    }
    return out
  }

  private scoreMeanRingValues(): number[] {
    const out: number[] = []
    const capacity = this.config.percentileDetrendWindow
    for (let i = 0; i < this.scoreMeanFilled; i++) {
      out.push(this.scoreMeanRing[(this.scoreMeanHead + i) % capacity]!)
    }
    return out
  }

  /** Restore a snapshot, tolerating missing or malformed fields. */
  setState(state?: Partial<EnvelopeState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: EnvelopeConfig
    try {
      config = normalizeEnvelopeConfig(state.config ?? this.config)
    } catch {
      this.reset()
      return
    }
    this.config = config
    this.reset()
    const dims = state.dimensionCount
    if (!Number.isInteger(dims) || dims === null || (dims as number) <= 0) return
    const d = dims as number
    const count = isFiniteNumber(state.count) && state.count >= 0 ? Math.trunc(state.count) : 0
    const quantilesReady = state.quantilesReady === true
    if (!quantilesReady) {
      const rows = Array.isArray(state.warmupRows) ? state.warmupRows : []
      const capped = rows.slice(0, Math.min(config.warmupSize, count))
      const buffer = new Float64Array(config.warmupSize * d)
      let stored = 0
      for (const candidate of capped) {
        if (!Array.isArray(candidate) || candidate.length !== d) return
        for (let j = 0; j < d; j++) {
          if (!isFiniteNumber(candidate[j])) return
          buffer[stored * d + j] = candidate[j]!
        }
        stored++
      }
      if (stored !== Math.min(count, config.warmupSize)) return
      this.baseCount = isFiniteNumber(state.baseCount) ? Math.trunc(state.baseCount) : 0
      if (!this.restoreBase(state)) return
      this.dimensions = d
      this.warmupBuffer = buffer
      this.qLo = new Float64Array(d)
      this.qHi = new Float64Array(d)
      this.invSpan = new Float64Array(d)
      this.exceedCounts = new Float64Array(d)
      this.rate = new Float64Array(d)
      this.count = Math.min(count, config.warmupSize)
      this.quantilesReady = false
      this.restorePercentileWindow(state)
      this.restoreScoreMeanWindow(state)
      this.restoreSustainRing(state)
      return
    }
    const qLo = finiteArray(state.qLo)
    const qHi = finiteArray(state.qHi)
    const invSpan = finiteArray(state.invSpan)
    const exceedCounts = finiteArray(state.exceedCounts)
    const rate = finiteArray(state.rate)
    if (
      !qLo || !qHi || !invSpan || !exceedCounts || !rate ||
      qLo.length !== d || qHi.length !== d || invSpan.length !== d ||
      exceedCounts.length !== d || rate.length !== d
    ) {
      return
    }
    const ring = finiteArray(state.ring)
    if (!ring || ring.length !== config.smoothing) return
    if (state.finalized === true) {
      const required = [
        state.envMean, state.envScale, state.proxyActivityRate, state.baseMean,
        state.baseM2, state.baseScale, state.proxyM2, state.proxyMean,
      ]
      if (required.some((v) => !isFiniteNumber(v))) return
    }
    this.dimensions = d
    this.warmupBuffer = null
    this.quantilesReady = true
    this.count = Math.max(count, config.warmupSize)
    this.qLo = Float64Array.from(qLo)
    this.qHi = Float64Array.from(qHi)
    this.invSpan = Float64Array.from(invSpan)
    this.exceedCounts = Float64Array.from(exceedCounts)
    this.rate = Float64Array.from(rate)
    const num = (v: unknown): number => (isFiniteNumber(v) ? v : 0)
    this.proxyActiveCount = Math.max(0, Math.trunc(num(state.proxyActiveCount)))
    this.proxySampleCount = Math.max(0, Math.trunc(num(state.proxySampleCount)))
    this.proxyMean = num(state.proxyMean)
    this.proxyM2 = Math.max(0, num(state.proxyM2))
    this.finalized = state.finalized === true
    this.envMean = num(state.envMean)
    this.envScale = isFiniteNumber(state.envScale) && state.envScale > 0 ? state.envScale : 1
    this.proxyActivityRate = Math.max(0, num(state.proxyActivityRate))
    this.baseCount = Math.max(0, Math.trunc(num(state.baseCount)))
    this.baseMean = num(state.baseMean)
    this.baseM2 = Math.max(0, num(state.baseM2))
    this.baseScale = isFiniteNumber(state.baseScale) && state.baseScale > 0 ? state.baseScale : 1
    this.postActiveCount = Math.max(0, Math.trunc(num(state.postActiveCount)))
    this.ring = Float64Array.from(ring)
    const ringHead = state.ringHead
    this.ringHead =
      ringHead !== undefined && Number.isInteger(ringHead) && ringHead >= 0
        ? ringHead % config.smoothing
        : 0
    this.ringSum = num(state.ringSum)
    this.restorePercentileWindow(state)
    this.restoreScoreMeanWindow(state)
    this.restoreSustainRing(state)
  }

  private restoreSustainRing(state: Partial<EnvelopeState>): void {
    const raw = state.sustainRing
    let values: number[] = []
    if (Array.isArray(raw)) {
      for (const value of raw) if (isFiniteNumber(value)) values.push(value)
    }
    const capacity = this.config.sustainWindow
    if (values.length > capacity) values = values.slice(values.length - capacity)
    this.sustainRing = new Float64Array(capacity)
    for (let i = 0; i < values.length; i++) this.sustainRing[i] = values[i]!
    this.sustainHead = 0
    this.sustainFilled = values.length
    if (isFiniteNumber(state.sustainSum)) {
      this.sustainSum = state.sustainSum
    } else {
      let sum = 0
      for (const value of values) sum += value
      this.sustainSum = sum
    }
  }

  private restoreScoreMeanWindow(state: Partial<EnvelopeState>): void {
    const raw = state.scoreMeanRing
    let values: number[] = []
    if (Array.isArray(raw)) {
      for (const value of raw) if (isFiniteNumber(value)) values.push(value)
    }
    const capacity = this.config.percentileDetrendWindow
    if (values.length > capacity) values = values.slice(values.length - capacity)
    this.scoreMeanRing = new Float64Array(capacity)
    for (let i = 0; i < values.length; i++) this.scoreMeanRing[i] = values[i]!
    this.scoreMeanHead = 0
    this.scoreMeanFilled = values.length
    if (isFiniteNumber(state.scoreMeanSum)) {
      this.scoreMeanSum = state.scoreMeanSum
    } else {
      let sum = 0
      for (const value of values) sum += value
      this.scoreMeanSum = sum
    }
  }

  private restorePercentileWindow(state: Partial<EnvelopeState>): void {
    const raw = state.percentileValues
    if (!Array.isArray(raw)) return
    const values = raw.filter((v): v is number => isFiniteNumber(v))
    const start = Math.max(0, values.length - this.config.percentileWindow)
    for (let i = start; i < values.length; i++) this.percentileWindow.push(values[i]!)
  }

  private restoreBase(state: Partial<EnvelopeState>): boolean {
    if (state.baseCount !== undefined && !isFiniteNumber(state.baseCount)) return false
    if (state.baseMean !== undefined && !isFiniteNumber(state.baseMean)) return false
    if (state.baseM2 !== undefined && !isFiniteNumber(state.baseM2)) return false
    this.baseMean = isFiniteNumber(state.baseMean) ? state.baseMean : 0
    this.baseM2 = Math.max(0, isFiniteNumber(state.baseM2) ? state.baseM2 : 0)
    this.baseScale = 1
    return true
  }

  private resetDimensions(dims: number): void {
    this.reset()
    this.dimensions = dims
    this.warmupBuffer = new Float64Array(this.config.warmupSize * dims)
    this.qLo = new Float64Array(dims)
    this.qHi = new Float64Array(dims)
    this.invSpan = new Float64Array(dims)
    this.exceedCounts = new Float64Array(dims)
    this.rate = new Float64Array(dims)
  }

  private updateBase(baseScore: number): void {
    const [nextCount, nextMean, nextM2] = welfordUpdate(
      this.baseCount,
      this.baseMean,
      this.baseM2,
      baseScore,
    )
    this.baseCount = nextCount
    this.baseMean = nextMean
    this.baseM2 = nextM2
  }

  private freezeQuantiles(): void {
    const { warmupSize, quantile, minIqrRatio } = this.config
    const dims = this.dimensions
    const buffer = this.warmupBuffer!
    const column = new Float64Array(warmupSize)
    for (let j = 0; j < dims; j++) {
      for (let i = 0; i < warmupSize; i++) column[i] = buffer[i * dims + j]!
      column.sort()
      const qLo = quantileSorted(column, quantile)
      const qHi = quantileSorted(column, 1 - quantile)
      const q25 = quantileSorted(column, 0.25)
      const q75 = quantileSorted(column, 0.75)
      const median = quantileSorted(column, 0.5)
      const iqr = q75 - q25
      const constant = iqr <= minIqrRatio * (1 + Math.abs(median))
      this.qLo[j] = qLo
      this.qHi[j] = qHi
      this.invSpan[j] = constant ? 0 : 1 / iqr
    }
    this.warmupBuffer = null
    this.quantilesReady = true
  }

  private initProxyRates(): void {
    const { warmupSize, calibrationSplit } = this.config
    const denominator = calibrationSplit - warmupSize + RATE_PRIOR_COUNT
    for (let j = 0; j < this.dimensions; j++) {
      this.rate[j] = (this.exceedCounts[j]! + RATE_PRIOR_RATE * RATE_PRIOR_COUNT) / denominator
    }
  }

  private finalizeCalibration(): void {
    const { warmupSize, calibrationSize } = this.config
    const denominator = calibrationSize - warmupSize + RATE_PRIOR_COUNT
    for (let j = 0; j < this.dimensions; j++) {
      this.rate[j] = (this.exceedCounts[j]! + RATE_PRIOR_RATE * RATE_PRIOR_COUNT) / denominator
    }
    if (this.proxySampleCount > 0) {
      this.proxyActivityRate = this.proxyActiveCount / this.proxySampleCount
      this.envMean = this.proxyMean
      const variance = Math.max(0, this.proxyM2 / this.proxySampleCount)
      this.envScale = Math.max(Math.sqrt(variance), this.config.scaleFloor)
    } else {
      this.proxyActivityRate = 0
      this.envMean = 0
      this.envScale = this.config.scaleFloor
    }
    if (this.baseCount > 0) {
      const variance = Math.max(0, this.baseM2 / this.baseCount)
      const scale = Math.sqrt(variance)
      this.baseScale = scale > MIN_BASE_SCALE ? scale : 1
    } else {
      this.baseMean = 0
      this.baseScale = 1
    }
    this.finalized = true
  }
}
