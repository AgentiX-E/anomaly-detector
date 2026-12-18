/**
 * Context signal trackers — causal multi-scale context channels that
 * complement the instantaneous robust residuals.
 *
 * Three complementary channels catch anomalies that point deviations miss:
 *   1. Window-mean shift: robust z-score of the mean of the last K values
 *      against the historical distribution of window means. Sustained level
 *      shifts that are invisible to a single-point median/IQR test become
 *      clear when the window mean moves.
 *   2. Local shape novelty: every `stride` samples a normalized window of
 *      `length` downsampled values (plus its pairwise Haar differences) is
 *      compared against the running mean/std of past shape vectors. Novel
 *      local patterns raise the max standardized feature deviation without
 *      depending on absolute level.
 *   3. Linear-trend extrapolation residual: the trailing `trendWindow`
 *      samples fit a least-squares line whose next-sample extrapolation is
 *      compared with the observation; residuals are robustly standardised
 *      against recent history. This catches departures from a smooth local
 *      trend that level/shape channels lag behind.
 *
 * Every statistic uses past observations only and memory is bounded by the
 * configured history sizes. All internal buffers are serializable so engine
 * state persistence remains exact across restarts.
 *
 * @module detect/context
 */

import { RollingWindow } from './rolling-window.js'

export interface ContextConfig {
  /** Number of raw samples averaged for the window-mean channel. */
  windowSize: number
  /** History length of past window means used for the robust z-score. */
  windowHistory: number
  /** Downsampling stride for the local shape channel. */
  shapeStride: number
  /** Number of downsampled samples in one shape window (even, >= 4). */
  shapeLength: number
  /** History length of past shape vectors used for mean/std. */
  shapeHistory: number
  /** Minimum shape vectors before the channel produces a score. */
  shapeMinHistory: number
  /** Number of samples used for the trailing linear-trend predictor. */
  trendWindow: number
  /** History length of extrapolation residuals for the robust scale. */
  trendScaleWindow: number
  /** Minimum residuals before the trend channel produces a score. */
  trendMinHistory: number
}

export const DEFAULT_CONTEXT_CONFIG: ContextConfig = {
  windowSize: 8,
  windowHistory: 8192,
  shapeStride: 8,
  shapeLength: 16,
  shapeHistory: 1024,
  shapeMinHistory: 32,
  trendWindow: 64,
  trendScaleWindow: 512,
  trendMinHistory: 32,
}

export interface ContextConfigInput {
  windowSize?: number
  windowHistory?: number
  shapeStride?: number
  shapeLength?: number
  shapeHistory?: number
  shapeMinHistory?: number
  trendWindow?: number
  trendScaleWindow?: number
  trendMinHistory?: number
}

export interface ContextSignal {
  /** Robust z-score of the recent window mean. */
  windowMeanZ: number
  /** Max standardized feature deviation of the recent local shape. */
  shapeZ: number
  /** Robust z-score of the local linear-trend extrapolation residual. */
  trendZ: number
}

export interface ContextState {
  config: ContextConfig
  count: number
  /** Ring buffer of raw values for the window-mean channel. */
  valueWindow: number[]
  valueHead?: number
  valueCount?: number
  valueSum?: number
  /** Rolling window of past window means. */
  means: number[]
  /** Downsampled values forming the current shape window. */
  downsampled: number[]
  /** Shape feature vectors stored in chronological order. */
  shapeFeatures: number[][]
  /** Running per-dimension sums and sums of squares of stored features. */
  shapeSums: number[]
  shapeSumSquares: number[]
  /** Last computed shape z-score (held between stride samples). */
  lastShapeZ: number
  /** Chronological trailing values used by the linear-trend predictor. */
  trendValues?: number[]
  /** Rolling sum of trailing trend values (optional for legacy states). */
  trendSum?: number
  /** Rolling weighted sum of trailing trend values. */
  trendWeightedSum?: number
  /** Past trend residuals for the robust scale. */
  trendResiduals?: number[]
}

export function normalizeContextConfig(input?: ContextConfigInput): ContextConfig {
  const merged: ContextConfig = {
    windowSize: input?.windowSize ?? DEFAULT_CONTEXT_CONFIG.windowSize,
    windowHistory: input?.windowHistory ?? DEFAULT_CONTEXT_CONFIG.windowHistory,
    shapeStride: input?.shapeStride ?? DEFAULT_CONTEXT_CONFIG.shapeStride,
    shapeLength: input?.shapeLength ?? DEFAULT_CONTEXT_CONFIG.shapeLength,
    shapeHistory: input?.shapeHistory ?? DEFAULT_CONTEXT_CONFIG.shapeHistory,
    shapeMinHistory: input?.shapeMinHistory ?? DEFAULT_CONTEXT_CONFIG.shapeMinHistory,
    trendWindow: input?.trendWindow ?? DEFAULT_CONTEXT_CONFIG.trendWindow,
    trendScaleWindow: input?.trendScaleWindow ?? DEFAULT_CONTEXT_CONFIG.trendScaleWindow,
    trendMinHistory: input?.trendMinHistory ?? DEFAULT_CONTEXT_CONFIG.trendMinHistory,
  }
  const positiveInts: (keyof ContextConfig)[] = [
    'windowSize',
    'windowHistory',
    'shapeStride',
    'shapeLength',
    'shapeHistory',
    'shapeMinHistory',
    'trendWindow',
    'trendScaleWindow',
    'trendMinHistory',
  ]
  for (const key of positiveInts) {
    const value = merged[key]
    if (!Number.isInteger(value) || value < 1) {
      throw new RangeError(`context.${key} must be a positive integer`)
    }
  }
  if (merged.shapeLength < 4 || merged.shapeLength % 2 !== 0) {
    throw new RangeError('context.shapeLength must be an even integer >= 4')
  }
  if (merged.trendWindow < 2) {
    throw new RangeError('context.trendWindow must be an integer >= 2')
  }
  if (merged.trendScaleWindow < 4) {
    throw new RangeError('context.trendScaleWindow must be an integer >= 4')
  }
  return merged
}

function dimensionOf(config: ContextConfig): number {
  // Normalized window plus its pairwise Haar differences.
  return config.shapeLength + config.shapeLength / 2
}

/** Feature vector of one normalized downsampled window. */
function shapeVector(window: number[], length: number): number[] {
  let min = Infinity
  let max = -Infinity
  for (let i = 0; i < length; i++) {
    const v = window[i]!
    if (v < min) min = v
    if (v > max) max = v
  }
  const range = max - min > 1e-12 ? max - min : 1
  const out = new Array<number>(length + length / 2)
  for (let i = 0; i < length; i++) out[i] = (window[i]! - min) / range
  for (let i = 0, j = length; i < length / 2; i++, j++) {
    out[j] = Math.abs(out[2 * i]! - out[2 * i + 1]!)
  }
  return out
}

/**
 * Causal context channel tracker.
 */
export class ContextChannels {
  private config: ContextConfig
  private count = 0
  private valueRing: number[]
  private valueHead = 0
  private valueCount = 0
  private valueSum = 0
  private means: RollingWindow
  private downsampled: number[] = []
  private shapeFeatures: number[][] = []
  private shapeSums: number[]
  private shapeSumSquares: number[]
  private lastShapeZ = 0
  private trendRing: number[]
  private trendHead = 0
  private trendFilled = 0
  private trendSum = 0
  private trendWeightedSum = 0
  private trendResiduals: RollingWindow

  constructor(input?: ContextConfigInput) {
    this.config = normalizeContextConfig(input)
    this.valueRing = new Array<number>(this.config.windowSize).fill(0)
    this.means = new RollingWindow(this.config.windowHistory)
    const dim = dimensionOf(this.config)
    this.shapeSums = new Array<number>(dim).fill(0)
    this.shapeSumSquares = new Array<number>(dim).fill(0)
    this.trendRing = new Array<number>(this.config.trendWindow).fill(0)
    this.trendResiduals = new RollingWindow(this.config.trendScaleWindow)
  }

  /** Current configuration (read-only copy). */
  getConfig(): ContextConfig {
    return { ...this.config }
  }

  /**
   * Feed one finite observation and return the current context signals.
   * Shape scores update every `shapeStride` points and are held in between,
   * mirroring the downsampled feature cadence.
   */
  update(value: number): ContextSignal {
    const windowMeanZ = this.updateWindowMean(value)
    const shapeZ = this.updateShape(value)
    const trendZ = this.updateTrend(value)
    this.count++
    return { windowMeanZ, shapeZ, trendZ }
  }

  private updateTrend(value: number): number {
    const { trendWindow, trendMinHistory } = this.config
    const full = this.trendFilled === trendWindow
    let trendZ = 0
    if (full) {
      const mean = this.trendSum / trendWindow
      const meanK = (trendWindow - 1) / 2
      const variance = (trendWindow * (trendWindow * trendWindow - 1)) / 12
      const cov = this.trendWeightedSum - meanK * this.trendSum
      const slope = cov / variance
      const prediction = mean + slope * (trendWindow - meanK)
      const residual = Math.abs(value - prediction)
      if (this.trendResiduals.size >= trendMinHistory) {
        const center = this.trendResiduals.median()
        const scale = this.trendResiduals.robustScale()
        trendZ = clampZ(Math.abs(residual - center) / scale)
      }
      this.trendResiduals.push(residual)
      const oldest = this.trendRing[this.trendHead]!
      const previousSum = this.trendSum
      this.trendRing[this.trendHead] = value
      this.trendHead = (this.trendHead + 1) % trendWindow
      this.trendWeightedSum =
        this.trendWeightedSum - (previousSum - oldest) + (trendWindow - 1) * value
      this.trendSum = previousSum - oldest + value
    } else {
      this.trendRing[this.trendFilled] = value
      this.trendSum += value
      this.trendWeightedSum += this.trendFilled * value
      this.trendFilled += 1
    }
    return trendZ
  }

  private updateWindowMean(value: number): number {
    const size = this.config.windowSize
    if (this.valueCount < size) {
      this.valueRing[(this.valueHead + this.valueCount) % size] = value
      this.valueSum += value
      this.valueCount++
    } else {
      const evicted = this.valueRing[this.valueHead]!
      this.valueRing[this.valueHead] = value
      this.valueHead = (this.valueHead + 1) % size
      this.valueSum += value - evicted
    }
    if (this.valueCount < size) return 0
    const mean = this.valueSum / size
    let z = 0
    if (this.means.size >= 64) {
      const center = this.means.median()
      const scale = this.means.robustScale()
      z = Math.abs(mean - center) / scale
    }
    this.means.push(mean)
    return clampZ(z)
  }

  private updateShape(value: number): number {
    const { shapeStride, shapeLength, shapeMinHistory, shapeHistory } = this.config
    // Take every `shapeStride`-th sample, matching downsample(...)[stride-1::stride].
    if (this.count % shapeStride !== shapeStride - 1) return this.lastShapeZ
    if (this.downsampled.length === shapeLength) this.downsampled.shift()
    this.downsampled.push(value)
    if (this.downsampled.length < shapeLength) return this.lastShapeZ

    const feature = shapeVector(this.downsampled, shapeLength)
    const dim = feature.length
    const n = this.shapeFeatures.length
    let z = 0
    if (n >= shapeMinHistory) {
      const denominator = n - 1
      for (let d = 0; d < dim; d++) {
        const mean = this.shapeSums[d]! / n
        const variance = Math.max(
          (this.shapeSumSquares[d]! - (this.shapeSums[d]! * this.shapeSums[d]!) / n) / denominator,
          0,
        )
        const std = Math.sqrt(variance)
        const deviation = Math.abs(feature[d]! - mean) / (std > 1e-9 ? std : 1e-9)
        if (deviation > z) z = deviation
      }
    }
    this.shapeFeatures.push(feature)
    for (let d = 0; d < dim; d++) {
      this.shapeSums[d]! += feature[d]!
      this.shapeSumSquares[d]! += feature[d]! * feature[d]!
    }
    if (this.shapeFeatures.length > shapeHistory) {
      const evicted = this.shapeFeatures.shift()!
      for (let d = 0; d < dim; d++) {
        this.shapeSums[d]! -= evicted[d]!
        this.shapeSumSquares[d]! -= evicted[d]! * evicted[d]!
      }
    }
    this.lastShapeZ = clampZ(z)
    return this.lastShapeZ
  }

  reset(): void {
    this.count = 0
    this.valueRing = new Array<number>(this.config.windowSize).fill(0)
    this.valueHead = 0
    this.valueCount = 0
    this.valueSum = 0
    this.means.reset()
    this.downsampled = []
    this.shapeFeatures = []
    this.shapeSums = new Array<number>(dimensionOf(this.config)).fill(0)
    this.shapeSumSquares = new Array<number>(dimensionOf(this.config)).fill(0)
    this.lastShapeZ = 0
    this.trendRing = new Array<number>(this.config.trendWindow).fill(0)
    this.trendHead = 0
    this.trendFilled = 0
    this.trendSum = 0
    this.trendWeightedSum = 0
    this.trendResiduals.reset()
  }

  getState(): ContextState {
    return {
      config: { ...this.config },
      count: this.count,
      valueWindow: this.valueRing.slice(),
      valueHead: this.valueHead,
      valueCount: this.valueCount,
      valueSum: this.valueSum,
      means: this.means.toJSON().values,
      downsampled: [...this.downsampled],
      shapeFeatures: this.shapeFeatures.map((f) => [...f]),
      shapeSums: [...this.shapeSums],
      shapeSumSquares: [...this.shapeSumSquares],
      lastShapeZ: this.lastShapeZ,
      trendValues: this.trendValues(),
      trendSum: this.trendSum,
      trendWeightedSum: this.trendWeightedSum,
      trendResiduals: this.trendResiduals.values(),
    }
  }

  setState(state: Partial<ContextState> | undefined): void {
    this.config = normalizeContextConfig(state?.config ?? this.config)
    this.count = state?.count ?? 0
    const size = this.config.windowSize
    const ring = state?.valueWindow ?? []
    this.valueRing = new Array<number>(size).fill(0)
    if (typeof state?.valueCount === 'number' && typeof state?.valueHead === 'number' && ring.length === size) {
      this.valueRing = ring.slice()
      this.valueCount = Math.min(state.valueCount, size)
      this.valueHead = ((state.valueHead % size) + size) % size
      this.valueSum = state.valueSum ?? ring.reduce((sum, v) => sum + v, 0)
    } else {
      const stored = ring.slice(-size)
      for (let i = 0; i < stored.length; i++) this.valueRing[i] = stored[i]!
      this.valueCount = stored.length
      this.valueHead = 0
      this.valueSum = stored.reduce((sum, v) => sum + v, 0)
    }
    this.means = RollingWindow.fromJSON({
      capacity: this.config.windowHistory,
      values: state?.means ?? [],
    })
    this.downsampled = [...(state?.downsampled ?? [])].slice(-this.config.shapeLength)
    this.shapeFeatures = (state?.shapeFeatures ?? []).map((f) => [...f])
    const dim = dimensionOf(this.config)
    this.shapeSums = new Array<number>(dim).fill(0)
    this.shapeSumSquares = new Array<number>(dim).fill(0)
    const storedSums = state?.shapeSums
    const storedSquares = state?.shapeSumSquares
    if (storedSums && storedSquares && storedSums.length === dim && storedSquares.length === dim) {
      for (let d = 0; d < dim; d++) {
        this.shapeSums[d] = storedSums[d]!
        this.shapeSumSquares[d] = storedSquares[d]!
      }
    } else {
      for (const feature of this.shapeFeatures) {
        for (let d = 0; d < dim && d < feature.length; d++) {
          this.shapeSums[d]! += feature[d]!
          this.shapeSumSquares[d]! += feature[d]! * feature[d]!
        }
      }
    }
    this.lastShapeZ = clampZ(state?.lastShapeZ ?? 0)
    this.trendRing = new Array<number>(this.config.trendWindow).fill(0)
    this.trendHead = 0
    this.trendFilled = 0
    this.trendSum = 0
    this.trendWeightedSum = 0
    const rawTrend = state?.trendValues
    if (Array.isArray(rawTrend)) {
      const clean = rawTrend
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        .slice(-this.config.trendWindow)
      const storedSum = state?.trendSum
      const storedWeighted = state?.trendWeightedSum
      const exact =
        clean.length === rawTrend.length &&
        typeof storedSum === 'number' &&
        Number.isFinite(storedSum) &&
        typeof storedWeighted === 'number' &&
        Number.isFinite(storedWeighted)
      for (let i = 0; i < clean.length; i++) {
        this.trendRing[i] = clean[i]!
        if (!exact) {
          this.trendSum += clean[i]!
          this.trendWeightedSum += i * clean[i]!
        }
      }
      if (exact) {
        this.trendSum = storedSum
        this.trendWeightedSum = storedWeighted
      }
      this.trendFilled = clean.length
    }
    this.trendResiduals = RollingWindow.fromJSON({
      capacity: this.config.trendScaleWindow,
      values: (Array.isArray(state?.trendResiduals) ? state.trendResiduals : []).filter(
        (v): v is number => typeof v === 'number' && Number.isFinite(v),
      ),
    })
  }

  private trendValues(): number[] {
    const size = this.trendFilled
    const out: number[] = []
    if (size < this.config.trendWindow) {
      for (let i = 0; i < size; i++) out.push(this.trendRing[i]!)
      return out
    }
    for (let j = 0; j < size; j++) out.push(this.trendRing[(this.trendHead + j) % this.config.trendWindow]!)
    return out
  }
}

function clampZ(z: number): number {
  if (!Number.isFinite(z) || z <= 0) return 0
  return Math.min(z, 1e6)
}
