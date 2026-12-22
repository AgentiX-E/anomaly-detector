/**
 * Causal anchored window-statistics kNN channel.
 *
 * The first `anchorWindow` multivariate samples of a series define a frozen
 * reference library of pooled window summaries `[std, range, max, min, mean]`
 * at six dyadic scales. Each reference summary is the five-number distribution
 * summary pooled across all channels and timestamps of a trailing window, so
 * the library captures the regime observed at start-up without ever letting
 * later samples rewrite it. After the anchor window, every scale compares its
 * current summary against the frozen reference:
 *
 *   - features are standardised with the reference mean and standard
 *     deviation computed at freeze time;
 *   - the Euclidean distance to the `neighbors` closest reference rows is
 *     transformed with `log1p` and causally standardised with expanding
 *     Welford statistics over the post-anchor query stream;
 *   - the clipped per-scale z-scores are averaged and scaled by
 *     `evidenceWeight` into a non-negative novelty evidence.
 *
 * The frozen reference mirrors the pooled-statistics component of the
 * strongest semi-supervised leaderboard detector while staying strictly
 * causal, unsupervised and bounded: the anchor library is filled from past
 * observations only, query summaries are scored before being observed, and
 * all buffers and statistics are serialisable.
 *
 * @module detect/anchored-window-stats-knn
 */

/** Configuration of one anchored window-statistics kNN scale. */
export interface AnchoredWindowStatsKnnScaleConfig {
  /** Number of raw multivariate samples in one summary window (>= 4). */
  windowLength: number
  /** Number of samples between consecutive summary evaluations (>= 1). */
  stride: number
}

/** Configuration of the causal anchored window-statistics kNN channel. */
export interface AnchoredWindowStatsKnnConfig {
  /** Non-empty list of window scales aggregated by the channel. */
  scales: AnchoredWindowStatsKnnScaleConfig[]
  /** Length of the leading anchor window that defines the frozen reference (> largest windowLength). */
  anchorWindow: number
  /** Maximum number of reference summaries retained per scale (>= 1). */
  librarySize: number
  /** Number of nearest reference summaries averaged into the distance (>= 1). */
  neighbors: number
  /** Minimum reference rows required before evidence is emitted (>= 2). */
  minLibrary: number
  /** Symmetric clip bound of each per-scale distance z-score (> 0). */
  clipZ: number
  /** Lower clip bound applied to each scale z-score before averaging (<= 0). */
  evidenceClipLow: number
  /** Upper clip bound applied before averaging scale z-scores (>= 0). */
  evidenceClipHigh: number
  /** Scale applied to the aggregated clipped evidence before emission (>= 0). */
  evidenceWeight: number
}

export type AnchoredWindowStatsKnnConfigInput = Partial<AnchoredWindowStatsKnnConfig>

/**
 * Default causal anchored window-statistics kNN configuration.
 *
 * The six dyadic windows match the pooled channel's scales and strides. The
 * 1024-sample anchor freezes a reference library early enough to score even
 * the shortest TSB-AD-M series after their warmup, 1024 sampled summaries
 * preserve the reference density of the strongest semi-supervised detector,
 * and the expanding post-anchor standardisation removes slow regime drift
 * from the novelty z-score. Evidence is clipped to non-negative values and
 * scaled by 0.05 so ordinary operation only receives a small contribution.
 */
export const DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG: AnchoredWindowStatsKnnConfig = {
  scales: [
    { windowLength: 16, stride: 1 },
    { windowLength: 32, stride: 2 },
    { windowLength: 64, stride: 4 },
    { windowLength: 128, stride: 8 },
    { windowLength: 256, stride: 16 },
    { windowLength: 512, stride: 32 },
  ],
  anchorWindow: 1024,
  librarySize: 1024,
  neighbors: 3,
  minLibrary: 8,
  clipZ: 12,
  evidenceClipLow: 0,
  evidenceClipHigh: 8,
  evidenceWeight: 0.05,
}

/** Serializable state of one anchored window-statistics kNN scale. */
export interface AnchoredWindowStatsKnnScaleState {
  /** Active reference rows in row-major `[std, range, max, min, mean]` order. */
  library: number[]
  /** Number of active reference rows. */
  libraryCount: number
  /** Whether the reference has been standardised and queried at least once. */
  ready: boolean
  /** Reference feature mean computed at freeze time. */
  mu: number[]
  /** Reference inverse feature standard deviation computed at freeze time. */
  invSd: number[]
  /** Number of post-anchor distance evaluations observed. */
  distCount: number
  /** Expanding mean of post-anchor log-distances. */
  distMean: number
  /** Expanding sum of squared deviations of post-anchor log-distances. */
  distM2: number
  /** Last clipped per-scale z-score. */
  lastZ: number
}

/** Serializable snapshot of the causal anchored window-statistics kNN channel. */
export interface AnchoredWindowStatsKnnState {
  version: 1
  config: AnchoredWindowStatsKnnConfig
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
  scales: AnchoredWindowStatsKnnScaleState[]
}

interface ScaleRuntime {
  windowLength: number
  stride: number
  library: Float64Array
  normLibrary: Float64Array
  libraryCount: number
  ready: boolean
  mu: Float64Array
  invSd: Float64Array
  distCount: number
  distMean: number
  distM2: number
  lastZ: number
  feature: Float64Array
  query: Float64Array
  best: Float64Array
}

const MAX_SCALES = 16
const FEATURE_DIMENSIONS = 5
const FEATURE_SD_FLOOR = 1e-8
const DISTANCE_SD_FLOOR = 1e-4

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value)
}

function cloneConfig(config: AnchoredWindowStatsKnnConfig): AnchoredWindowStatsKnnConfig {
  return {
    scales: config.scales.map((scale) => ({ ...scale })),
    anchorWindow: config.anchorWindow,
    librarySize: config.librarySize,
    neighbors: config.neighbors,
    minLibrary: config.minLibrary,
    clipZ: config.clipZ,
    evidenceClipLow: config.evidenceClipLow,
    evidenceClipHigh: config.evidenceClipHigh,
    evidenceWeight: config.evidenceWeight,
  }
}

function maxWindowLength(config: AnchoredWindowStatsKnnConfig): number {
  let max = 0
  for (const scale of config.scales) {
    if (scale.windowLength > max) max = scale.windowLength
  }
  return max
}

/** Validate and merge a partial anchored window-statistics kNN configuration. */
export function normalizeAnchoredWindowStatsKnnConfig(
  input?: AnchoredWindowStatsKnnConfigInput | null,
): AnchoredWindowStatsKnnConfig {
  const rawScales = input?.scales ?? DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG.scales
  if (!Array.isArray(rawScales) || rawScales.length === 0) {
    throw new RangeError('anchoredStatsKnn.scales must be a non-empty array')
  }
  if (rawScales.length > MAX_SCALES) {
    throw new RangeError(`anchoredStatsKnn.scales supports at most ${MAX_SCALES} scales`)
  }
  const scales: AnchoredWindowStatsKnnScaleConfig[] = rawScales.map((scale, index) => {
    if (!scale || typeof scale !== 'object') {
      throw new TypeError(`anchoredStatsKnn.scales[${index}] must be an object`)
    }
    const { windowLength, stride } = scale
    if (!Number.isInteger(windowLength) || windowLength < 4) {
      throw new RangeError(
        `anchoredStatsKnn.scales[${index}].windowLength must be an integer >= 4`,
      )
    }
    if (!Number.isInteger(stride) || stride < 1) {
      throw new RangeError(
        `anchoredStatsKnn.scales[${index}].stride must be a positive integer`,
      )
    }
    return { windowLength, stride }
  })
  const d = DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG
  const anchorWindow = input?.anchorWindow ?? d.anchorWindow
  const librarySize = input?.librarySize ?? d.librarySize
  const neighbors = input?.neighbors ?? d.neighbors
  const minLibrary = input?.minLibrary ?? d.minLibrary
  const clipZ = input?.clipZ ?? d.clipZ
  const evidenceClipLow = input?.evidenceClipLow ?? d.evidenceClipLow
  const evidenceClipHigh = input?.evidenceClipHigh ?? d.evidenceClipHigh
  const evidenceWeight = input?.evidenceWeight ?? d.evidenceWeight
  if (!Number.isInteger(anchorWindow) || anchorWindow < 4) {
    throw new RangeError('anchoredStatsKnn.anchorWindow must be an integer >= 4')
  }
  const largestWindow = scales.reduce((max, scale) => Math.max(max, scale.windowLength), 0)
  if (anchorWindow <= largestWindow) {
    throw new RangeError(
      'anchoredStatsKnn.anchorWindow must be greater than the largest windowLength',
    )
  }
  if (!Number.isInteger(librarySize) || librarySize < 1) {
    throw new RangeError('anchoredStatsKnn.librarySize must be a positive integer')
  }
  if (!Number.isInteger(neighbors) || neighbors < 1) {
    throw new RangeError('anchoredStatsKnn.neighbors must be a positive integer')
  }
  if (!Number.isInteger(minLibrary) || minLibrary < 2) {
    throw new RangeError('anchoredStatsKnn.minLibrary must be an integer >= 2')
  }
  if (minLibrary > librarySize) {
    throw new RangeError('anchoredStatsKnn.minLibrary must not exceed librarySize')
  }
  if (!isFiniteNumber(clipZ) || clipZ <= 0) {
    throw new RangeError('anchoredStatsKnn.clipZ must be a finite number > 0')
  }
  if (!isFiniteNumber(evidenceClipLow) || evidenceClipLow > 0) {
    throw new RangeError('anchoredStatsKnn.evidenceClipLow must be a finite number <= 0')
  }
  if (!isFiniteNumber(evidenceClipHigh) || evidenceClipHigh < 0) {
    throw new RangeError('anchoredStatsKnn.evidenceClipHigh must be a finite number >= 0')
  }
  if (!isFiniteNumber(evidenceWeight) || evidenceWeight < 0) {
    throw new RangeError('anchoredStatsKnn.evidenceWeight must be a finite number >= 0')
  }
  return {
    scales,
    anchorWindow,
    librarySize,
    neighbors,
    minLibrary,
    clipZ,
    evidenceClipLow,
    evidenceClipHigh,
    evidenceWeight,
  }
}

function createScale(
  scale: AnchoredWindowStatsKnnScaleConfig,
  config: AnchoredWindowStatsKnnConfig,
): ScaleRuntime {
  return {
    windowLength: scale.windowLength,
    stride: scale.stride,
    library: new Float64Array(config.librarySize * FEATURE_DIMENSIONS),
    normLibrary: new Float64Array(config.librarySize * FEATURE_DIMENSIONS),
    libraryCount: 0,
    ready: false,
    mu: new Float64Array(FEATURE_DIMENSIONS),
    invSd: new Float64Array(FEATURE_DIMENSIONS),
    distCount: 0,
    distMean: 0,
    distM2: 0,
    lastZ: 0,
    feature: new Float64Array(FEATURE_DIMENSIONS),
    query: new Float64Array(FEATURE_DIMENSIONS),
    best: new Float64Array(config.neighbors),
  }
}

function finiteArray(value: unknown): number[] | null {
  if (!Array.isArray(value)) return null
  for (const entry of value) {
    if (!isFiniteNumber(entry)) return null
  }
  return value as number[]
}

/**
 * Streaming causal anchored window-statistics kNN channel. The first finite
 * observation fixes the dimension count; a later finite observation with a
 * different dimension count resets and re-initialises the channel.
 */
export class AnchoredWindowStatsKnnChannel {
  private config: AnchoredWindowStatsKnnConfig
  private dimensions = 0
  private count = 0
  private ringCapacity = 0
  private ringSum = new Float64Array(0)
  private ringSq = new Float64Array(0)
  private ringMax = new Float64Array(0)
  private ringMin = new Float64Array(0)
  private scales: ScaleRuntime[] = []

  constructor(input?: AnchoredWindowStatsKnnConfigInput) {
    this.config = normalizeAnchoredWindowStatsKnnConfig(input)
    this.allocateState()
  }

  /** Current configuration (defensive copy). */
  getConfig(): AnchoredWindowStatsKnnConfig {
    return cloneConfig(this.config)
  }

  /** Number of dimensions fixed by the first finite row (0 before any update). */
  get dimensionCount(): number {
    return this.dimensions
  }

  /**
   * Feed one multivariate observation and return the bounded anchored
   * novelty evidence. Non-finite, empty or non-array inputs leave the channel
   * state untouched and return 0.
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
    const t = this.count
    this.count++
    for (const scale of this.scales) {
      const ws = scale.windowLength
      if (t >= ws - 1 && (t - (ws - 1)) % scale.stride === 0) {
        this.evaluateScale(scale, t)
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

  private evaluateScale(scale: ScaleRuntime, t: number): void {
    const ws = scale.windowLength
    const capacity = this.ringCapacity
    let index = t % capacity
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
    if (t < this.config.anchorWindow) {
      this.sampleReference(scale, t)
      return
    }
    if (scale.libraryCount < this.config.minLibrary) {
      scale.lastZ = 0
      return
    }
    if (!scale.ready) this.freezeReference(scale)
    const query = scale.query
    for (let k = 0; k < FEATURE_DIMENSIONS; k++) {
      query[k] = (feature[k]! - scale.mu[k]!) * scale.invSd[k]!
    }
    const distance = this.distanceToLibrary(scale, query)
    if (!Number.isFinite(distance)) return
    const logDistance = Math.log1p(Math.max(distance, 0))
    scale.distCount++
    const delta = logDistance - scale.distMean
    scale.distMean += delta / scale.distCount
    scale.distM2 += delta * (logDistance - scale.distMean)
    const sd = Math.sqrt(Math.max(scale.distM2 / Math.max(scale.distCount - 1, 1), 0))
    let z = (logDistance - scale.distMean) / Math.max(sd, DISTANCE_SD_FLOOR)
    if (z > this.config.clipZ) z = this.config.clipZ
    else if (z < -this.config.clipZ) z = -this.config.clipZ
    scale.lastZ = z
  }

  private sampleReference(scale: ScaleRuntime, t: number): void {
    const totalSamples = Math.max(
      1,
      Math.floor((this.config.anchorWindow - scale.windowLength) / scale.stride),
    )
    const step = Math.max(1, Math.ceil(totalSamples / this.config.librarySize))
    const position = (t - (scale.windowLength - 1)) / scale.stride
    if (position % step !== 0) return
    if (scale.libraryCount >= this.config.librarySize) return
    const offset = scale.libraryCount * FEATURE_DIMENSIONS
    for (let k = 0; k < FEATURE_DIMENSIONS; k++) {
      scale.library[offset + k] = scale.feature[k]!
    }
    scale.libraryCount++
  }

  private freezeReference(scale: ScaleRuntime): void {
    const count = scale.libraryCount
    const mu = scale.mu
    const invSd = scale.invSd
    const library = scale.library
    for (let k = 0; k < FEATURE_DIMENSIONS; k++) {
      let sum = 0
      let sumSq = 0
      for (let row = 0; row < count; row++) {
        const value = library[row * FEATURE_DIMENSIONS + k]!
        sum += value
        sumSq += value * value
      }
      const centre = sum / count
      const variance = Math.max(sumSq / count - centre * centre, 0)
      mu[k] = centre
      invSd[k] = 1 / (Math.sqrt(variance) + FEATURE_SD_FLOOR)
    }
    const normLibrary = scale.normLibrary
    for (let row = 0; row < count; row++) {
      const offset = row * FEATURE_DIMENSIONS
      for (let k = 0; k < FEATURE_DIMENSIONS; k++) {
        normLibrary[offset + k] = (library[offset + k]! - mu[k]!) * invSd[k]!
      }
    }
    scale.ready = true
  }

  private distanceToLibrary(scale: ScaleRuntime, query: Float64Array): number {
    const count = scale.libraryCount
    const normLibrary = scale.normLibrary
    const neighbors = scale.best.length
    const k = Math.min(neighbors, count)
    const best = scale.best
    for (let j = 0; j < neighbors; j++) best[j] = Infinity
    for (let row = 0; row < count; row++) {
      const offset = row * FEATURE_DIMENSIONS
      let distance = 0
      for (let k2 = 0; k2 < FEATURE_DIMENSIONS; k2++) {
        const diff = normLibrary[offset + k2]! - query[k2]!
        distance += diff * diff
      }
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
    for (let i = 0; i < k; i++) total += Math.sqrt(Math.max(best[i]!, 0))
    return total / k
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
  getState(): AnchoredWindowStatsKnnState {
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
    const scales: AnchoredWindowStatsKnnScaleState[] = this.scales.map((scale) => ({
      library: Array.from(scale.library.subarray(0, scale.libraryCount * FEATURE_DIMENSIONS)),
      libraryCount: scale.libraryCount,
      ready: scale.ready,
      mu: Array.from(scale.mu),
      invSd: Array.from(scale.invSd),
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
  setState(state?: Partial<AnchoredWindowStatsKnnState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: AnchoredWindowStatsKnnConfig
    try {
      config = normalizeAnchoredWindowStatsKnnConfig(state.config ?? this.config)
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
      const candidate = rawScales[i] as Partial<AnchoredWindowStatsKnnScaleState> | undefined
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
    candidate: Partial<AnchoredWindowStatsKnnScaleState> | undefined,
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
    const mu = finiteArray(candidate.mu)
    const invSd = finiteArray(candidate.invSd)
    if (
      !mu || !invSd ||
      mu.length !== FEATURE_DIMENSIONS ||
      invSd.length !== FEATURE_DIMENSIONS
    ) {
      return null
    }
    const ready = candidate.ready === true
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
      scale.mu[k] = mu[k]!
      scale.invSd[k] = invSd[k]!
    }
    scale.ready = ready
    scale.distCount = distCount
    scale.distMean = distMean
    scale.distM2 = distM2
    scale.lastZ = lastZ
    if (ready) {
      for (let row = 0; row < count; row++) {
        const offset = row * FEATURE_DIMENSIONS
        for (let k = 0; k < FEATURE_DIMENSIONS; k++) {
          scale.normLibrary[offset + k] = (scale.library[offset + k]! - scale.mu[k]!) * scale.invSd[k]!
        }
      }
    }
    return scale
  }
}
