/**
 * Causal pooled window-statistics kNN channel.
 *
 * Every scale slides a fixed-length window over the multivariate stream and,
 * every `stride` samples, summarises the window as five distribution
 * statistics `[std, range, max, min, mean]` pooled across all dimensions and
 * time steps of the window. The current summary is standardised with the mean
 * and standard deviation of a bounded reservoir library of past summaries and
 * scored by its mean Euclidean distance to the `neighbors` closest reference
 * rows. The log-distance stream of each scale is causally standardised with
 * expanding Welford statistics and clipped to +/-`clipZ`; the channel emits
 * the mean of the individually clipped per-scale z-scores, clipped to the
 * configured evidence bounds (non-negative by default so normal-looking
 * windows never lower the base score) and scaled by the evidence weight.
 *
 * The current summary is scored before it is inserted into the reservoir, so
 * no future observation affects a score. The cross-channel pooling mirrors
 * the statistical component of the strongest batch multivariate kNN detector
 * while staying strictly causal, unsupervised and reproducible. All buffers
 * and statistics are bounded and serialisable so checkpoints reproduce future
 * outputs exactly.
 *
 * @module detect/pooled-window-stats-knn
 */

/** Configuration of one pooled window-statistics kNN scale. */
export interface PooledWindowStatsKnnScaleConfig {
  /** Number of raw multivariate samples in one summary window (>= 4). */
  windowLength: number
  /** Number of samples between consecutive summary evaluations (>= 1). */
  stride: number
}

/** Configuration of the causal pooled window-statistics kNN channel. */
export interface PooledWindowStatsKnnConfig {
  /** Non-empty list of window scales aggregated by the channel. */
  scales: PooledWindowStatsKnnScaleConfig[]
  /** Maximum number of past summary rows retained per scale (>= 1). */
  librarySize: number
  /** Number of nearest reference summaries averaged into the distance (>= 1). */
  neighbors: number
  /** Minimum reference rows before distances are emitted (>= 1). */
  minLibrary: number
  /** Minimum distance evaluations before a scale emits a z-score (>= 2). */
  standardizeMinHistory: number
  /** Symmetric clip bound of each per-scale distance z-score (> 0). */
  clipZ: number
  /** Lower clip bound applied to each scale z-score before averaging (<= 0). */
  evidenceClipLow: number
  /** Upper clip bound applied before averaging scale z-scores (>= 0). */
  evidenceClipHigh: number
  /** Scale applied to the aggregated clipped evidence before emission (>= 0). */
  evidenceWeight: number
}

export type PooledWindowStatsKnnConfigInput = Partial<PooledWindowStatsKnnConfig>

/**
 * Default causal pooled window-statistics kNN configuration.
 *
 * Six dyadic windows from 16 to 512 samples capture transient and sustained
 * regime changes while the stride keeps each scale evaluated at sixteen
 * points per window. A 1024-row reservoir library matches the reference
 * density used by the strongest batch pooled-statistics detector, expanding
 * standardisation over at least 64 distances stabilises early scores, and the
 * evidence clip bounds the influence of isolated extreme distances. Evidence
 * is clipped to non-negative novelty so normal-looking windows never lower
 * the base score, and the weight keeps the pooled channel as a bounded
 * supplementary signal.
 */
export const DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG: PooledWindowStatsKnnConfig = {
  scales: [
    { windowLength: 16, stride: 1 },
    { windowLength: 32, stride: 2 },
    { windowLength: 64, stride: 4 },
    { windowLength: 128, stride: 8 },
    { windowLength: 256, stride: 16 },
    { windowLength: 512, stride: 32 },
  ],
  librarySize: 1024,
  neighbors: 3,
  minLibrary: 16,
  standardizeMinHistory: 64,
  clipZ: 12,
  evidenceClipLow: 0,
  evidenceClipHigh: 8,
  evidenceWeight: 0.4,
}

/** Serializable state of one pooled window-statistics kNN scale. */
export interface PooledWindowStatsKnnScaleState {
  /** Active reference rows in row-major `[std, range, max, min, mean]` order. */
  library: number[]
  /** Number of active reference rows. */
  libraryCount: number
  /** Total number of summaries offered to the reservoir. */
  librarySeen: number
  /** Deterministic reservoir generator state (uint32). */
  rngState: number
  /** Running sums of the reference library feature columns. */
  libSum: number[]
  /** Running sums of squares of the reference library feature columns. */
  libSumSq: number[]
  /** Number of causal distance evaluations observed. */
  distCount: number
  /** Expanding mean of the log-distance stream. */
  distMean: number
  /** Expanding sum of squared deviations of the log-distance stream. */
  distM2: number
  /** Last clipped per-scale z-score (0 before scoring starts). */
  lastZ: number
}

/** Serializable snapshot of the causal pooled window-statistics kNN channel. */
export interface PooledWindowStatsKnnState {
  version: 1
  config: PooledWindowStatsKnnConfig
  /** Number of dimensions fixed by the first finite row (0 before any update). */
  dimensionCount: number
  /** Number of finite rows processed. */
  count: number
  /** Chronological tail of the pooled row sums (<= max window length). */
  ringSum: number[]
  /** Chronological tail of the pooled row sums of squares (<= max window length). */
  ringSq: number[]
  /** Chronological tail of the per-row maximum values (<= max window length). */
  ringMax: number[]
  /** Chronological tail of the per-row minimum values (<= max window length). */
  ringMin: number[]
  scales: PooledWindowStatsKnnScaleState[]
}

interface ScaleRuntime {
  windowLength: number
  stride: number
  library: Float64Array
  libraryCount: number
  librarySeen: number
  rngState: number
  libSum: Float64Array
  libSumSq: Float64Array
  distCount: number
  distMean: number
  distM2: number
  lastZ: number
  best: Float64Array
  feature: Float64Array
  mu: Float64Array
  invSd: Float64Array
  query: Float64Array
}

const MAX_SCALES = 16
const FEATURE_DIMENSIONS = 5
const LIBRARY_SEED = 0x9e3779b9
const FEATURE_SD_FLOOR = 1e-8
const DISTANCE_SD_FLOOR = 1e-4

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function cloneConfig(config: PooledWindowStatsKnnConfig): PooledWindowStatsKnnConfig {
  return {
    scales: config.scales.map((scale) => ({ ...scale })),
    librarySize: config.librarySize,
    neighbors: config.neighbors,
    minLibrary: config.minLibrary,
    standardizeMinHistory: config.standardizeMinHistory,
    clipZ: config.clipZ,
    evidenceClipLow: config.evidenceClipLow,
    evidenceClipHigh: config.evidenceClipHigh,
    evidenceWeight: config.evidenceWeight,
  }
}

/** Validate and merge a partial pooled window-statistics kNN configuration. */
export function normalizePooledWindowStatsKnnConfig(
  input?: PooledWindowStatsKnnConfigInput | null,
): PooledWindowStatsKnnConfig {
  const rawScales = input?.scales ?? DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG.scales
  if (!Array.isArray(rawScales) || rawScales.length === 0) {
    throw new RangeError('pooledStatsKnn.scales must be a non-empty array')
  }
  if (rawScales.length > MAX_SCALES) {
    throw new RangeError(`pooledStatsKnn.scales supports at most ${MAX_SCALES} scales`)
  }
  const scales: PooledWindowStatsKnnScaleConfig[] = rawScales.map((scale, index) => {
    if (!scale || typeof scale !== 'object') {
      throw new TypeError(`pooledStatsKnn.scales[${index}] must be an object`)
    }
    const { windowLength, stride } = scale
    if (!Number.isInteger(windowLength) || windowLength < 4) {
      throw new RangeError(
        `pooledStatsKnn.scales[${index}].windowLength must be an integer >= 4`,
      )
    }
    if (!Number.isInteger(stride) || stride < 1) {
      throw new RangeError(
        `pooledStatsKnn.scales[${index}].stride must be a positive integer`,
      )
    }
    return { windowLength, stride }
  })
  const d = DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG
  const librarySize = input?.librarySize ?? d.librarySize
  const neighbors = input?.neighbors ?? d.neighbors
  const minLibrary = input?.minLibrary ?? d.minLibrary
  const standardizeMinHistory = input?.standardizeMinHistory ?? d.standardizeMinHistory
  const clipZ = input?.clipZ ?? d.clipZ
  const evidenceClipLow = input?.evidenceClipLow ?? d.evidenceClipLow
  const evidenceClipHigh = input?.evidenceClipHigh ?? d.evidenceClipHigh
  const evidenceWeight = input?.evidenceWeight ?? d.evidenceWeight
  if (!Number.isInteger(librarySize) || librarySize < 1) {
    throw new RangeError('pooledStatsKnn.librarySize must be a positive integer')
  }
  if (!Number.isInteger(neighbors) || neighbors < 1) {
    throw new RangeError('pooledStatsKnn.neighbors must be a positive integer')
  }
  if (!Number.isInteger(minLibrary) || minLibrary < 1) {
    throw new RangeError('pooledStatsKnn.minLibrary must be a positive integer')
  }
  if (!Number.isInteger(standardizeMinHistory) || standardizeMinHistory < 2) {
    throw new RangeError('pooledStatsKnn.standardizeMinHistory must be an integer >= 2')
  }
  if (!isFiniteNumber(clipZ) || clipZ <= 0) {
    throw new RangeError('pooledStatsKnn.clipZ must be a finite number > 0')
  }
  if (!isFiniteNumber(evidenceClipLow) || evidenceClipLow > 0) {
    throw new RangeError('pooledStatsKnn.evidenceClipLow must be a finite number <= 0')
  }
  if (!isFiniteNumber(evidenceClipHigh) || evidenceClipHigh < 0) {
    throw new RangeError('pooledStatsKnn.evidenceClipHigh must be a finite number >= 0')
  }
  if (!isFiniteNumber(evidenceWeight) || evidenceWeight < 0) {
    throw new RangeError('pooledStatsKnn.evidenceWeight must be a finite number >= 0')
  }
  return {
    scales,
    librarySize,
    neighbors,
    minLibrary,
    standardizeMinHistory,
    clipZ,
    evidenceClipLow,
    evidenceClipHigh,
    evidenceWeight,
  }
}

function createScale(scale: PooledWindowStatsKnnScaleConfig, config: PooledWindowStatsKnnConfig): ScaleRuntime {
  return {
    windowLength: scale.windowLength,
    stride: scale.stride,
    library: new Float64Array(config.librarySize * FEATURE_DIMENSIONS),
    libraryCount: 0,
    librarySeen: 0,
    rngState: LIBRARY_SEED,
    libSum: new Float64Array(FEATURE_DIMENSIONS),
    libSumSq: new Float64Array(FEATURE_DIMENSIONS),
    distCount: 0,
    distMean: 0,
    distM2: 0,
    lastZ: 0,
    best: new Float64Array(config.neighbors),
    feature: new Float64Array(FEATURE_DIMENSIONS),
    mu: new Float64Array(FEATURE_DIMENSIONS),
    invSd: new Float64Array(FEATURE_DIMENSIONS),
    query: new Float64Array(FEATURE_DIMENSIONS),
  }
}

function maxWindowLength(config: PooledWindowStatsKnnConfig): number {
  let max = 0
  for (const scale of config.scales) {
    if (scale.windowLength > max) max = scale.windowLength
  }
  return max
}

function finiteArray(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null
  for (const entry of value) {
    if (!isFiniteNumber(entry)) return null
  }
  return value as number[]
}

/**
 * Streaming causal pooled window-statistics k-nearest-neighbour channel.
 * The first finite observation fixes the dimension count; a later finite
 * observation with a different dimension count resets and re-initialises the
 * channel, mirroring the multivariate envelope channel.
 */
export class PooledWindowStatsKnnChannel {
  private config: PooledWindowStatsKnnConfig
  private dimensions = 0
  private count = 0
  private ringCapacity = 0
  private ringSum = new Float64Array(0)
  private ringSq = new Float64Array(0)
  private ringMax = new Float64Array(0)
  private ringMin = new Float64Array(0)
  private scales: ScaleRuntime[] = []

  constructor(input?: PooledWindowStatsKnnConfigInput) {
    this.config = normalizePooledWindowStatsKnnConfig(input)
    this.allocateState()
  }

  /** Current configuration (defensive copy). */
  getConfig(): PooledWindowStatsKnnConfig {
    return cloneConfig(this.config)
  }

  /** Number of dimensions fixed by the first finite row (0 before any update). */
  get dimensionCount(): number {
    return this.dimensions
  }

  /**
   * Feed one multivariate observation and return the bounded pooled
   * window-statistics kNN evidence. Non-finite, empty or non-array inputs
   * leave the channel state untouched and return 0.
   */
  update(values: readonly number[]): number {
    const raw = values as unknown
    if (
      raw === null ||
      raw === undefined ||
      typeof (raw as { length?: unknown }).length !== 'number'
    ) {
      return 0
    }
    const list = raw as ArrayLike<number>
    const dims = list.length
    if (dims === 0) return 0
    let rowSum = 0
    let rowSq = 0
    let rowMax = -Infinity
    let rowMin = Infinity
    for (let j = 0; j < dims; j++) {
      const value = list[j]!
      if (!Number.isFinite(value)) return 0
      rowSum += value
      rowSq += value * value
      if (value > rowMax) rowMax = value
      if (value < rowMin) rowMin = value
    }
    if (!Number.isFinite(rowSum) || !Number.isFinite(rowSq)) return 0
    if (this.dimensions !== dims) {
      this.reset()
      this.dimensions = dims
    }
    const capacity = this.ringCapacity
    const slot = this.count % capacity
    this.ringSum[slot] = rowSum
    this.ringSq[slot] = rowSq
    this.ringMax[slot] = rowMax
    this.ringMin[slot] = rowMin
    this.count++
    for (const scale of this.scales) {
      if (
        this.count >= scale.windowLength &&
        (this.count - scale.windowLength) % scale.stride === 0
      ) {
        this.evaluateScale(scale)
      }
    }
    return this.combineEvidence()
  }

  private combineEvidence(): number {
    const low = this.config.evidenceClipLow
    const high = this.config.evidenceClipHigh
    let total = 0
    for (const scale of this.scales) {
      let z = scale.lastZ
      if (z > high) z = high
      else if (z < low) z = low
      total += z
    }
    return (total / this.scales.length) * this.config.evidenceWeight
  }

  private evaluateScale(scale: ScaleRuntime): void {
    const ws = scale.windowLength
    const capacity = this.ringCapacity
    let index = (this.count - 1) % capacity
    let sum = 0
    let sq = 0
    let mx = -Infinity
    let mn = Infinity
    for (let k = 0; k < ws; k++) {
      sum += this.ringSum[index]!
      sq += this.ringSq[index]!
      const rowMax = this.ringMax[index]!
      if (rowMax > mx) mx = rowMax
      const rowMin = this.ringMin[index]!
      if (rowMin < mn) mn = rowMin
      index--
      if (index < 0) index = capacity - 1
    }
    if (!Number.isFinite(sum) || !Number.isFinite(sq)) return
    const feature = scale.feature
    const width = ws * this.dimensions
    const mean = sum / width
    const variance = sq / width - mean * mean
    const std = variance > 0 ? Math.sqrt(variance) : 0
    feature[0] = std
    feature[1] = mx - mn
    feature[2] = mx
    feature[3] = mn
    feature[4] = mean
    const count = scale.libraryCount
    if (count >= this.config.minLibrary) {
      const distance = this.distanceToLibrary(scale, feature, count)
      if (Number.isFinite(distance)) {
        const logDistance = Math.log1p(Math.max(distance, 0))
        scale.distCount++
        const delta = logDistance - scale.distMean
        scale.distMean += delta / scale.distCount
        scale.distM2 += delta * (logDistance - scale.distMean)
        if (scale.distCount >= this.config.standardizeMinHistory) {
          const sd = Math.sqrt(Math.max(scale.distM2 / (scale.distCount - 1), 0))
          let z = (logDistance - scale.distMean) / Math.max(sd, DISTANCE_SD_FLOOR)
          if (z > this.config.clipZ) z = this.config.clipZ
          else if (z < -this.config.clipZ) z = -this.config.clipZ
          scale.lastZ = z
        }
      }
    }
    this.insertIntoLibrary(scale, feature)
  }

  private distanceToLibrary(scale: ScaleRuntime, feature: Float64Array, count: number): number {
    const mu = scale.mu
    const invSd = scale.invSd
    const query = scale.query
    for (let k = 0; k < FEATURE_DIMENSIONS; k++) {
      const centre = scale.libSum[k]! / count
      const variance = scale.libSumSq[k]! / count - centre * centre
      const sd = Math.max(Math.sqrt(Math.max(variance, 0)), FEATURE_SD_FLOOR)
      mu[k] = centre
      invSd[k] = 1 / sd
      query[k] = (feature[k]! - centre) * invSd[k]!
    }
    const library = scale.library
    const neighbors = scale.best.length
    const kk = Math.min(neighbors, count)
    const best = scale.best
    for (let j = 0; j < neighbors; j++) best[j] = Infinity
    for (let row = 0; row < count; row++) {
      const offset = row * FEATURE_DIMENSIONS
      const d0 = (library[offset]! - mu[0]!) * invSd[0]! - query[0]!
      const d1 = (library[offset + 1]! - mu[1]!) * invSd[1]! - query[1]!
      const d2 = (library[offset + 2]! - mu[2]!) * invSd[2]! - query[2]!
      const d3 = (library[offset + 3]! - mu[3]!) * invSd[3]! - query[3]!
      const d4 = (library[offset + 4]! - mu[4]!) * invSd[4]! - query[4]!
      const distance = d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3 + d4 * d4
      if (distance < best[neighbors - 1]!) {
        let position = neighbors - 1
        while (position > 0 && distance < best[position - 1]!) {
          best[position] = best[position - 1]!
          position--
        }
        best[position] = distance
      }
    }
    let total = 0
    for (let k = 0; k < kk; k++) total += Math.sqrt(Math.max(best[k]!, 0))
    return total / kk
  }

  private insertIntoLibrary(scale: ScaleRuntime, feature: Float64Array): void {
    const capacity = this.config.librarySize
    const library = scale.library
    scale.librarySeen++
    let slot: number
    if (scale.libraryCount < capacity) {
      slot = scale.libraryCount
      scale.libraryCount++
    } else {
      scale.rngState = (Math.imul(scale.rngState, 1664525) + 1013904223) >>> 0
      const random = scale.rngState / 4294967296
      const candidate = Math.floor(random * scale.librarySeen)
      if (candidate >= capacity) return
      slot = candidate
      const offset = slot * FEATURE_DIMENSIONS
      for (let k = 0; k < FEATURE_DIMENSIONS; k++) {
        const old = library[offset + k]!
        scale.libSum[k]! -= old
        scale.libSumSq[k]! -= old * old
      }
    }
    const offset = slot * FEATURE_DIMENSIONS
    for (let k = 0; k < FEATURE_DIMENSIONS; k++) {
      const value = feature[k]!
      library[offset + k] = value
      scale.libSum[k]! += value
      scale.libSumSq[k]! += value * value
    }
  }

  /** Clear all learned state while preserving configuration. */
  reset(): void {
    this.dimensions = 0
    this.count = 0
    this.allocateState()
  }

  private allocateState(): void {
    this.ringCapacity = maxWindowLength(this.config)
    this.ringSum = new Float64Array(this.ringCapacity)
    this.ringSq = new Float64Array(this.ringCapacity)
    this.ringMax = new Float64Array(this.ringCapacity)
    this.ringMin = new Float64Array(this.ringCapacity)
    this.scales = this.config.scales.map((scale) => createScale(scale, this.config))
  }

  /** Serialisable snapshot of the channel state. */
  getState(): PooledWindowStatsKnnState {
    const capacity = this.ringCapacity
    const filled = Math.min(this.count, capacity)
    const ringSum: number[] = []
    const ringSq: number[] = []
    const ringMax: number[] = []
    const ringMin: number[] = []
    for (let i = 0; i < filled; i++) {
      const slot = (this.count - filled + i) % capacity
      ringSum.push(this.ringSum[slot]!)
      ringSq.push(this.ringSq[slot]!)
      ringMax.push(this.ringMax[slot]!)
      ringMin.push(this.ringMin[slot]!)
    }
    const scales: PooledWindowStatsKnnScaleState[] = this.scales.map((scale) => ({
      library: Array.from(scale.library.subarray(0, scale.libraryCount * FEATURE_DIMENSIONS)),
      libraryCount: scale.libraryCount,
      librarySeen: scale.librarySeen,
      rngState: scale.rngState,
      libSum: Array.from(scale.libSum),
      libSumSq: Array.from(scale.libSumSq),
      distCount: scale.distCount,
      distMean: scale.distMean,
      distM2: scale.distM2,
      lastZ: scale.lastZ,
    }))
    return {
      version: 1,
      config: cloneConfig(this.config),
      dimensionCount: this.dimensions,
      count: this.count,
      ringSum,
      ringSq,
      ringMax,
      ringMin,
      scales,
    }
  }

  /** Restore a snapshot, tolerating missing or malformed fields. */
  setState(state?: Partial<PooledWindowStatsKnnState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: PooledWindowStatsKnnConfig
    try {
      config = normalizePooledWindowStatsKnnConfig(state.config ?? this.config)
    } catch {
      this.reset()
      return
    }
    this.config = config
    this.reset()
    const dims = state.dimensionCount
    if (!Number.isInteger(dims) || (dims as number) <= 0) return
    const count = Number.isInteger(state.count) && (state.count as number) >= 0
      ? (state.count as number)
      : 0
    const capacity = this.ringCapacity
    const filled = Math.min(count, capacity)
    const ringSum = finiteArray(state.ringSum)
    const ringSq = finiteArray(state.ringSq)
    const ringMax = finiteArray(state.ringMax)
    const ringMin = finiteArray(state.ringMin)
    if (
      !ringSum || !ringSq || !ringMax || !ringMin ||
      ringSum.length !== filled || ringSq.length !== filled ||
      ringMax.length !== filled || ringMin.length !== filled
    ) {
      return
    }
    const rawScales = state.scales
    if (!Array.isArray(rawScales) || rawScales.length !== this.config.scales.length) {
      return
    }
    const restored: ScaleRuntime[] = []
    for (let i = 0; i < this.config.scales.length; i++) {
      const candidate = rawScales[i] as Partial<PooledWindowStatsKnnScaleState> | undefined
      const scale = this.restoreScale(i, candidate)
      if (!scale) return
      restored.push(scale)
    }
    for (let i = 0; i < filled; i++) {
      const slot = (count - filled + i) % capacity
      this.ringSum[slot] = ringSum[i]!
      this.ringSq[slot] = ringSq[i]!
      this.ringMax[slot] = ringMax[i]!
      this.ringMin[slot] = ringMin[i]!
    }
    this.scales = restored
    this.dimensions = dims as number
    this.count = count
  }

  private restoreScale(
    index: number,
    candidate: Partial<PooledWindowStatsKnnScaleState> | undefined,
  ): ScaleRuntime | null {
    if (!candidate || typeof candidate !== 'object') return null
    const scale = this.scales[index]!
    const libraryCount = candidate.libraryCount
    if (
      !Number.isInteger(libraryCount) ||
      (libraryCount as number) < 0 ||
      (libraryCount as number) > this.config.librarySize
    ) {
      return null
    }
    const count = libraryCount as number
    const library = finiteArray(candidate.library)
    if (!library || library.length !== count * FEATURE_DIMENSIONS) return null
    const libSum = finiteArray(candidate.libSum)
    const libSumSq = finiteArray(candidate.libSumSq)
    if (
      !libSum || !libSumSq ||
      libSum.length !== FEATURE_DIMENSIONS ||
      libSumSq.length !== FEATURE_DIMENSIONS
    ) {
      return null
    }
    const librarySeen = Number.isInteger(candidate.librarySeen) && (candidate.librarySeen as number) >= count
      ? (candidate.librarySeen as number)
      : count
    const rngState = Number.isInteger(candidate.rngState)
      ? (candidate.rngState as number) >>> 0
      : LIBRARY_SEED
    const distCount = Number.isInteger(candidate.distCount) && (candidate.distCount as number) >= 0
      ? (candidate.distCount as number)
      : 0
    const distMean = isFiniteNumber(candidate.distMean) ? candidate.distMean : 0
    const distM2 = isFiniteNumber(candidate.distM2) && candidate.distM2 >= 0
      ? candidate.distM2
      : 0
    const lastZ = isFiniteNumber(candidate.lastZ) ? candidate.lastZ : 0
    scale.libraryCount = count
    for (let j = 0; j < count * FEATURE_DIMENSIONS; j++) scale.library[j] = library[j]!
    for (let k = 0; k < FEATURE_DIMENSIONS; k++) {
      scale.libSum[k] = libSum[k]!
      scale.libSumSq[k] = libSumSq[k]!
    }
    scale.librarySeen = librarySeen
    scale.rngState = rngState
    scale.distCount = distCount
    scale.distMean = distMean
    scale.distM2 = distM2
    scale.lastZ = lastZ
    return scale
  }
}
