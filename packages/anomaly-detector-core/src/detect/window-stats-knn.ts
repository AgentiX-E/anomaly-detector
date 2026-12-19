/**
 * Causal window-statistics kNN channel.
 *
 * Every scale slides a fixed-length raw window and, every `stride` samples,
 * summarises it as five distribution statistics `[std, range, max, min, mean]`.
 * The current summary is compared against a bounded ring library of past
 * summaries after standardising each dimension by causal running statistics
 * (Welford online mean and variance). The mean squared distance to the
 * `neighbors` closest summaries is robustly standardised against the causal
 * history of previous distances, and the channel emits the maximum z-score
 * across scales in `[0, 1e6]`.
 *
 * The current summary is scored before it is inserted into the library, so
 * no future observations ever affect a score. The running statistics use the
 * same past-only ordering. All buffers and statistics are serialisable so
 * stream checkpoints reproduce future outputs exactly.
 *
 * @module detect/window-stats-knn
 */

import { RollingWindow } from './rolling-window.js'

export interface WindowStatsKnnScaleConfig {
  /** Number of raw samples in one summary window (>= 4). */
  windowLength: number
  /** Number of samples between consecutive summary evaluations (>= 1). */
  stride: number
}

export interface WindowStatsKnnConfig {
  /** Non-empty list of window scales aggregated by the channel. */
  scales: WindowStatsKnnScaleConfig[]
  /** Maximum number of past summary vectors retained per scale (>= 1). */
  librarySize: number
  /** Number of nearest past summaries averaged into the distance (>= 1). */
  neighbors: number
  /** History length used to robustly standardise the distance (>= 8). */
  distanceWindow: number
  /** Minimum past summaries before scoring starts (>= 1). */
  minHistory: number
}

export type WindowStatsKnnConfigInput = Partial<WindowStatsKnnConfig>

/**
 * Default causal window-statistics kNN configuration.
 *
 * Six dyadic windows from 16 to 512 samples mirror the univariate statistics
 * scales of the strongest batch window-statistics detectors, while the stride
 * keeps evaluation cost bounded to at most one summary per 16 samples. A
 * 128-vector ring library with three-neighbour averaging provides stable
 * local-density estimates with bounded memory, and a 1024-distance robust
 * history normalises each scale before taking the cross-scale maximum.
 */
export const DEFAULT_WINDOW_STATS_KNN_CONFIG: WindowStatsKnnConfig = {
  scales: [
    { windowLength: 16, stride: 1 },
    { windowLength: 32, stride: 2 },
    { windowLength: 64, stride: 4 },
    { windowLength: 128, stride: 8 },
    { windowLength: 256, stride: 16 },
    { windowLength: 512, stride: 32 },
  ],
  librarySize: 128,
  neighbors: 3,
  distanceWindow: 1024,
  minHistory: 16,
}

/** Serializable state of one window-statistics kNN scale. */
export interface WindowStatsKnnScaleState {
  /** Chronological circular buffer of raw window samples. */
  ring: number[]
  /** Next write position in `ring`. */
  head: number
  /** Causal running feature means. */
  mean: number[]
  /** Causal running sums of squared deviations. */
  m2: number[]
  /** Number of summaries observed so far. */
  statsCount: number
  /** Flat row-major library of past summary vectors (libraryCount x 5). */
  library: number[]
  /** Number of active library vectors. */
  libraryCount: number
  /** Next library slot to evict when full. */
  nextEvict: number
  /** Chronological past distances for robust standardisation. */
  distances: number[]
  /** Held per-scale robust distance z-score. */
  lastZ: number
}

/** Serializable state of the window-statistics kNN channel. */
export interface WindowStatsKnnState {
  config: WindowStatsKnnConfig
  /** Number of raw samples observed. */
  count: number
  scales: WindowStatsKnnScaleState[]
}

interface ScaleRuntime {
  windowLength: number
  stride: number
  ring: Float64Array
  head: number
  feat: Float64Array
  mean: Float64Array
  m2: Float64Array
  statsCount: number
  library: Float64Array
  libraryCount: number
  nextEvict: number
  distances: RollingWindow
  lastZ: number
}

function cloneConfig(config: WindowStatsKnnConfig): WindowStatsKnnConfig {
  return {
    scales: config.scales.map((scale) => ({ ...scale })),
    librarySize: config.librarySize,
    neighbors: config.neighbors,
    distanceWindow: config.distanceWindow,
    minHistory: config.minHistory,
  }
}

/** Validate and merge a partial window-statistics kNN configuration. */
export function normalizeWindowStatsKnnConfig(
  input?: WindowStatsKnnConfigInput | null,
): WindowStatsKnnConfig {
  const rawScales = input?.scales ?? DEFAULT_WINDOW_STATS_KNN_CONFIG.scales
  if (!Array.isArray(rawScales) || rawScales.length === 0) {
    throw new RangeError('robust.statsKnn.scales must be a non-empty array')
  }
  if (rawScales.length > 16) {
    throw new RangeError('robust.statsKnn.scales supports at most 16 scales')
  }
  const scales: WindowStatsKnnScaleConfig[] = rawScales.map((scale, index) => {
    if (!scale || typeof scale !== 'object') {
      throw new TypeError(`robust.statsKnn.scales[${index}] must be an object`)
    }
    const { windowLength, stride } = scale
    if (!Number.isInteger(windowLength) || windowLength < 4) {
      throw new RangeError(
        `robust.statsKnn.scales[${index}].windowLength must be an integer >= 4`,
      )
    }
    if (!Number.isInteger(stride) || stride < 1) {
      throw new RangeError(`robust.statsKnn.scales[${index}].stride must be a positive integer`)
    }
    return { windowLength, stride }
  })
  const librarySize = input?.librarySize ?? DEFAULT_WINDOW_STATS_KNN_CONFIG.librarySize
  const neighbors = input?.neighbors ?? DEFAULT_WINDOW_STATS_KNN_CONFIG.neighbors
  const distanceWindow = input?.distanceWindow ?? DEFAULT_WINDOW_STATS_KNN_CONFIG.distanceWindow
  const minHistory = input?.minHistory ?? DEFAULT_WINDOW_STATS_KNN_CONFIG.minHistory
  if (!Number.isInteger(librarySize) || librarySize < 1) {
    throw new RangeError('robust.statsKnn.librarySize must be a positive integer')
  }
  if (!Number.isInteger(neighbors) || neighbors < 1) {
    throw new RangeError('robust.statsKnn.neighbors must be a positive integer')
  }
  if (!Number.isInteger(distanceWindow) || distanceWindow < 8) {
    throw new RangeError('robust.statsKnn.distanceWindow must be an integer >= 8')
  }
  if (!Number.isInteger(minHistory) || minHistory < 1) {
    throw new RangeError('robust.statsKnn.minHistory must be a positive integer')
  }
  return { scales, librarySize, neighbors, distanceWindow, minHistory }
}

/**
 * Streaming causal window-statistics k-nearest-neighbour channel.
 */
export class WindowStatsKnnChannel {
  private config: WindowStatsKnnConfig
  private scales: ScaleRuntime[] = []
  private count = 0
  private signal = 0
  private readonly inverseScale = new Float64Array(5)
  private readonly nearest: Float64Array

  constructor(input?: WindowStatsKnnConfigInput) {
    this.config = normalizeWindowStatsKnnConfig(input)
    this.nearest = new Float64Array(this.config.neighbors)
    this.allocateScales()
  }

  /** Current resolved configuration (deep copy). */
  getConfig(): WindowStatsKnnConfig {
    return cloneConfig(this.config)
  }

  private allocateScales(): void {
    const featureDim = 5
    this.scales = this.config.scales.map((scale) => ({
      windowLength: scale.windowLength,
      stride: scale.stride,
      ring: new Float64Array(scale.windowLength),
      head: 0,
      feat: new Float64Array(featureDim),
      mean: new Float64Array(featureDim),
      m2: new Float64Array(featureDim),
      statsCount: 0,
      library: new Float64Array(this.config.librarySize * featureDim),
      libraryCount: 0,
      nextEvict: 0,
      distances: new RollingWindow(this.config.distanceWindow),
      lastZ: 0,
    }))
  }

  /**
   * Feed one observation and return the max robust distance z-score across
   * scales. Non-finite inputs return the held signal without mutating state.
   */
  update(value: number): number {
    if (!Number.isFinite(value)) return this.signal
    this.count += 1
    for (const scale of this.scales) {
      const length = scale.windowLength
      scale.ring[scale.head] = value
      scale.head = (scale.head + 1) % length
      if (this.count >= length && (this.count - length) % scale.stride === 0) {
        this.evaluateScale(scale)
      }
    }
    let maxZ = 0
    for (const scale of this.scales) {
      if (scale.lastZ > maxZ) maxZ = scale.lastZ
    }
    this.signal = maxZ
    return this.signal
  }

  private evaluateScale(scale: ScaleRuntime): void {
    const length = scale.windowLength
    const ring = scale.ring
    let sum = 0
    let min = Number.POSITIVE_INFINITY
    let max = Number.NEGATIVE_INFINITY
    for (let i = 0; i < length; i++) {
      const value = ring[i]!
      sum += value
      if (value < min) min = value
      if (value > max) max = value
    }
    const mean = sum / length
    let varianceSum = 0
    for (let i = 0; i < length; i++) {
      const delta = ring[i]! - mean
      varianceSum += delta * delta
    }
    const feat = scale.feat
    feat[0] = Math.sqrt(varianceSum / length)
    feat[1] = max - min
    feat[2] = max
    feat[3] = min
    feat[4] = mean

    if (scale.statsCount >= this.config.minHistory && scale.libraryCount > 0) {
      for (let j = 0; j < 5; j++) {
        const featureMean = scale.mean[j]!
        const variance =
          scale.statsCount > 1 ? scale.m2[j]! / scale.statsCount : 0
        const std = Math.sqrt(Math.max(0, variance))
        const floor = 1e-9 * Math.max(1, Math.abs(featureMean))
        this.inverseScale[j] = 1 / Math.max(std, floor)
      }
      const nearest = this.nearest
      nearest.fill(Number.POSITIVE_INFINITY)
      const library = scale.library
      const libraryCount = scale.libraryCount
      const slots = this.config.neighbors
      for (let slot = 0; slot < libraryCount; slot++) {
        const offset = slot * 5
        let squared = 0
        for (let j = 0; j < 5; j++) {
          const delta = (feat[j]! - library[offset + j]!) * this.inverseScale[j]!
          squared += delta * delta
        }
        if (squared < nearest[slots - 1]!) {
          let position = slots - 1
          while (position > 0 && squared < nearest[position - 1]!) {
            nearest[position] = nearest[position - 1]!
            position -= 1
          }
          nearest[position] = squared
        }
      }
      const neighbourCount = Math.min(slots, libraryCount)
      let distanceSum = 0
      for (let i = 0; i < neighbourCount; i++) distanceSum += nearest[i]!
      const distance = distanceSum / neighbourCount
      if (scale.distances.size >= 8) {
        const median = scale.distances.median()
        const robustScale = scale.distances.robustScale()
        const rawZ = robustScale > 0 ? Math.max(0, (distance - median) / robustScale) : 0
        scale.lastZ = Math.min(rawZ, 1e6)
      }
      scale.distances.push(distance)
    }

    const nextStatsCount = scale.statsCount + 1
    for (let j = 0; j < 5; j++) {
      const delta = feat[j]! - scale.mean[j]!
      scale.mean[j] = scale.mean[j]! + delta / nextStatsCount
      scale.m2[j] = scale.m2[j]! + delta * (feat[j]! - scale.mean[j]!)
    }
    scale.statsCount = nextStatsCount

    let target: number
    if (scale.libraryCount < this.config.librarySize) {
      target = scale.libraryCount
      scale.libraryCount += 1
    } else {
      target = scale.nextEvict
      scale.nextEvict = (scale.nextEvict + 1) % this.config.librarySize
    }
    const offset = target * 5
    for (let j = 0; j < 5; j++) scale.library[offset + j] = feat[j]!
  }

  /** Clear all raw windows, running statistics, libraries and distances. */
  reset(): void {
    this.count = 0
    this.signal = 0
    this.allocateScales()
  }

  /** Serializable snapshot (deep copy). */
  getState(): WindowStatsKnnState {
    return {
      config: cloneConfig(this.config),
      count: this.count,
      scales: this.scales.map((scale) => ({
        ring: Array.from(scale.ring),
        head: scale.head,
        mean: Array.from(scale.mean),
        m2: Array.from(scale.m2),
        statsCount: scale.statsCount,
        library: Array.from(scale.library.subarray(0, scale.libraryCount * 5)),
        libraryCount: scale.libraryCount,
        nextEvict: scale.nextEvict,
        distances: scale.distances.toJSON().values,
        lastZ: scale.lastZ,
      })),
    }
  }

  /** Restore a snapshot, tolerating partial, legacy or malformed fields. */
  setState(state?: Partial<WindowStatsKnnState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: WindowStatsKnnConfig
    try {
      config = normalizeWindowStatsKnnConfig(state.config ?? this.config)
    } catch {
      this.reset()
      return
    }
    this.config = config
    this.count = 0
    this.signal = 0
    this.allocateScales()
    const rawCount = state.count
    if (typeof rawCount === 'number' && Number.isInteger(rawCount) && rawCount >= 0) {
      this.count = rawCount
    }
    const rawScales = Array.isArray(state.scales) ? state.scales : []
    const scaleCount = Math.min(this.scales.length, rawScales.length)
    for (let index = 0; index < scaleCount; index++) {
      const raw = rawScales[index]
      if (!raw || typeof raw !== 'object') continue
      this.restoreScale(this.scales[index]!, raw)
    }
    let maxZ = 0
    for (const scale of this.scales) {
      if (scale.lastZ > maxZ) maxZ = scale.lastZ
    }
    this.signal = maxZ
  }

  private restoreScale(
    scale: ScaleRuntime,
    raw: Partial<WindowStatsKnnScaleState>,
  ): void {
    const length = scale.windowLength
    if (Array.isArray(raw.ring)) {
      const ringValues: number[] = []
      for (const value of raw.ring) {
        if (typeof value === 'number' && Number.isFinite(value)) ringValues.push(value)
      }
      const start = Math.max(0, ringValues.length - length)
      const copyCount = Math.min(length, ringValues.length)
      for (let i = 0; i < copyCount; i++) scale.ring[i] = ringValues[start + i]!
      if (copyCount === length) {
        const rawHead = raw.head
        scale.head =
          typeof rawHead === 'number' && Number.isInteger(rawHead)
            ? ((rawHead % length) + length) % length
            : 0
      } else {
        scale.head = copyCount % length
      }
    }
    if (Array.isArray(raw.mean)) {
      for (let j = 0; j < 5 && j < raw.mean.length; j++) {
        const value = raw.mean[j]
        if (typeof value === 'number' && Number.isFinite(value)) scale.mean[j] = value
      }
    }
    if (Array.isArray(raw.m2)) {
      for (let j = 0; j < 5 && j < raw.m2.length; j++) {
        const value = raw.m2[j]
        if (typeof value === 'number' && Number.isFinite(value) && value > 0) {
          scale.m2[j] = value
        }
      }
    }
    if (
      typeof raw.statsCount === 'number' &&
      Number.isInteger(raw.statsCount) &&
      raw.statsCount >= 0
    ) {
      scale.statsCount = raw.statsCount
    }
    if (Array.isArray(raw.library)) {
      const maxEntries = this.config.librarySize * 5
      const limit = Math.min(raw.library.length, maxEntries)
      let validValues = 0
      for (let i = 0; i < limit; i++) {
        const value = raw.library[i]
        if (typeof value === 'number' && Number.isFinite(value)) {
          scale.library[i] = value
          validValues += 1
        }
      }
      const declared =
        typeof raw.libraryCount === 'number' &&
        Number.isInteger(raw.libraryCount) &&
        raw.libraryCount >= 0
          ? raw.libraryCount
          : 0
      scale.libraryCount = Math.min(declared, Math.floor(validValues / 5), this.config.librarySize)
    }
    if (
      typeof raw.nextEvict === 'number' &&
      Number.isInteger(raw.nextEvict) &&
      raw.nextEvict >= 0
    ) {
      scale.nextEvict = raw.nextEvict % this.config.librarySize
    }
    if (Array.isArray(raw.distances)) {
      for (const distance of raw.distances) {
        if (typeof distance === 'number' && Number.isFinite(distance)) {
          scale.distances.push(distance)
        }
      }
    }
    if (
      typeof raw.lastZ === 'number' &&
      Number.isFinite(raw.lastZ) &&
      raw.lastZ >= 0
    ) {
      scale.lastZ = Math.min(raw.lastZ, 1e6)
    }
  }
}
