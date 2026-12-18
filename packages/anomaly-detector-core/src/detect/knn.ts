/**
 * Causal multi-scale subsequence kNN channel.
 *
 * Every scale samples a fixed-length window every `stride` observations and
 * normalises the window to zero mean and unit population standard deviation.
 * The current normalised window is compared against a bounded ring of the
 * most recent `librarySize` past windows (Euclidean distance) and the
 * nearest-neighbour distance is held until the next sampled window. Each
 * scale contributes `min(log1p(distance), distanceCap)` and the channel
 * returns the mean across scales.
 *
 * All references are strictly past windows: the current window is inserted
 * only after its distance has been measured, so the signal is causal and
 * bounded. State serialisation stores only the recent raw-sample tail needed
 * to deterministically rebuild every scale ring on restore, keeping the
 * persisted snapshot compact regardless of the configured library sizes.
 *
 * @module detect/knn
 */

export interface KnnScaleConfig {
  /** Number of raw samples in one subsequence window (>= 4). */
  windowLength: number
  /** Number of samples between consecutive windows (>= 1). */
  stride: number
  /** Maximum number of past normalised windows kept at this scale (>= 1). */
  librarySize: number
}

export interface KnnConfig {
  /** Non-empty list of scales aggregated by the channel. */
  scales: KnnScaleConfig[]
  /** Upper bound applied to each scale's `log1p(distance)` before averaging (> 0). */
  distanceCap: number
}

export type KnnConfigInput = Partial<KnnConfig>

/** Default five-scale library (32/64/128/256/512 sample windows). */
export const DEFAULT_KNN_CONFIG: KnnConfig = {
  scales: [
    { windowLength: 64, stride: 4, librarySize: 512 },
    { windowLength: 128, stride: 4, librarySize: 256 },
    { windowLength: 256, stride: 8, librarySize: 256 },
    { windowLength: 32, stride: 4, librarySize: 512 },
    { windowLength: 512, stride: 16, librarySize: 256 },
  ],
  distanceCap: 2.2,
}

/** Serializable state of the multi-scale kNN channel. */
export interface KnnState {
  config: KnnConfig
  count: number
  /** Chronological tail of the most recent raw observations. */
  tail: number[]
  /** Last emitted nearest-neighbour distance for each scale. */
  distances: number[]
}

interface ScaleRuntime {
  windowLength: number
  stride: number
  librarySize: number
  library: Float64Array
  libraryCount: number
  nextEvict: number
  lastDistance: number
}

function cloneConfig(config: KnnConfig): KnnConfig {
  return {
    scales: config.scales.map((scale) => ({ ...scale })),
    distanceCap: config.distanceCap,
  }
}

/** Validate and merge a partial multi-scale kNN configuration. */
export function normalizeKnnConfig(input?: KnnConfigInput | null): KnnConfig {
  const rawScales = input?.scales ?? DEFAULT_KNN_CONFIG.scales
  if (!Array.isArray(rawScales) || rawScales.length === 0) {
    throw new RangeError('robust.knn.scales must be a non-empty array')
  }
  const scales: KnnScaleConfig[] = rawScales.map((scale, index) => {
    if (scale === null || typeof scale !== 'object') {
      throw new TypeError(`robust.knn.scales[${index}] must be an object`)
    }
    const { windowLength, stride, librarySize } = scale
    if (!Number.isInteger(windowLength) || windowLength < 4) {
      throw new RangeError(`robust.knn.scales[${index}].windowLength must be an integer >= 4`)
    }
    if (!Number.isInteger(stride) || stride < 1) {
      throw new RangeError(`robust.knn.scales[${index}].stride must be a positive integer`)
    }
    if (!Number.isInteger(librarySize) || librarySize < 1) {
      throw new RangeError(`robust.knn.scales[${index}].librarySize must be a positive integer`)
    }
    return { windowLength, stride, librarySize }
  })
  const distanceCap = input?.distanceCap ?? DEFAULT_KNN_CONFIG.distanceCap
  if (typeof distanceCap !== 'number' || !Number.isFinite(distanceCap) || distanceCap <= 0) {
    throw new RangeError('robust.knn.distanceCap must be a positive finite number')
  }
  return { scales, distanceCap }
}

function rawCapacity(scales: KnnScaleConfig[]): number {
  let capacity = 1
  for (const scale of scales) {
    const span = (scale.librarySize - 1) * scale.stride + scale.windowLength + scale.stride
    if (span > capacity) capacity = span
  }
  return capacity
}

/**
 * Streaming causal multi-scale subsequence k-nearest-neighbour novelty channel.
 */
export class MultiScaleKnnChannel {
  private config: KnnConfig
  private scales: ScaleRuntime[] = []
  private raw: Float64Array
  private rawHead = 0
  private rawCount = 0
  private count = 0
  private scratch: Float64Array
  private signal = 0

  constructor(input?: KnnConfigInput) {
    this.config = normalizeKnnConfig(input)
    this.raw = new Float64Array(rawCapacity(this.config.scales))
    this.scratch = new Float64Array(0)
    this.allocate(this.config)
  }

  /** Current resolved configuration (deep copy). */
  getConfig(): KnnConfig {
    return cloneConfig(this.config)
  }

  private allocate(config: KnnConfig): void {
    this.scales = config.scales.map((scale) => ({
      windowLength: scale.windowLength,
      stride: scale.stride,
      librarySize: scale.librarySize,
      library: new Float64Array(scale.librarySize * scale.windowLength),
      libraryCount: 0,
      nextEvict: 0,
      lastDistance: 0,
    }))
    let maxWindow = 0
    for (const scale of config.scales) {
      if (scale.windowLength > maxWindow) maxWindow = scale.windowLength
    }
    this.scratch = new Float64Array(maxWindow)
  }

  /**
   * Feed one observation and return the mean capped log nearest-neighbour
   * distance in `[0, distanceCap]`. Non-finite inputs leave state untouched
   * and return the previous signal.
   */
  update(value: number): number {
    if (!Number.isFinite(value)) return this.signal
    const capacity = this.raw.length
    this.raw[this.rawHead] = value
    this.rawHead = (this.rawHead + 1) % capacity
    if (this.rawCount < capacity) this.rawCount += 1
    this.count += 1
    for (const scale of this.scales) {
      const length = scale.windowLength
      if (this.count >= length && (this.count - length) % scale.stride === 0) {
        this.evaluateWindow(scale)
      }
    }
    this.signal = this.aggregate()
    return this.signal
  }

  private evaluateWindow(scale: ScaleRuntime): void {
    const length = scale.windowLength
    const capacity = this.raw.length
    const start = (this.rawHead - length + capacity) % capacity
    let mean = 0
    for (let j = 0; j < length; j++) {
      const value = this.raw[(start + j) % capacity]!
      this.scratch[j] = value
      mean += value
    }
    mean /= length
    let varianceSum = 0
    for (let j = 0; j < length; j++) {
      const diff = this.scratch[j]! - mean
      varianceSum += diff * diff
    }
    const std = Math.sqrt(varianceSum / length)
    const denom = std < 1e-9 ? 1 : std
    for (let j = 0; j < length; j++) {
      this.scratch[j] = (this.scratch[j]! - mean) / denom
    }
    let best = Number.POSITIVE_INFINITY
    for (let slot = 0; slot < scale.libraryCount; slot++) {
      const offset = slot * length
      let sum = 0
      for (let j = 0; j < length; j++) {
        const diff = this.scratch[j]! - scale.library[offset + j]!
        sum += diff * diff
      }
      if (sum < best) best = sum
    }
    scale.lastDistance = scale.libraryCount === 0 ? 0 : Math.sqrt(best)
    let target: number
    if (scale.libraryCount < scale.librarySize) {
      target = scale.libraryCount
      scale.libraryCount += 1
    } else {
      target = scale.nextEvict
      scale.nextEvict = (scale.nextEvict + 1) % scale.librarySize
    }
    const offset = target * length
    for (let j = 0; j < length; j++) {
      scale.library[offset + j] = this.scratch[j]!
    }
  }

  private aggregate(): number {
    let total = 0
    for (const scale of this.scales) {
      total += Math.min(Math.log1p(scale.lastDistance), this.config.distanceCap)
    }
    const signal = total / this.scales.length
    return signal > 0 ? signal : 0
  }

  /** Clear all raw history, libraries and held distances. */
  reset(): void {
    this.allocate(this.config)
    this.raw = new Float64Array(rawCapacity(this.config.scales))
    this.rawHead = 0
    this.rawCount = 0
    this.count = 0
    this.signal = 0
  }

  /** Compact serialisable snapshot (config, count, raw tail, held distances). */
  getState(): KnnState {
    const capacity = this.raw.length
    const start = this.rawCount < capacity ? 0 : this.rawHead
    const tail: number[] = []
    for (let i = 0; i < this.rawCount; i++) {
      tail.push(this.raw[(start + i) % capacity]!)
    }
    return {
      config: cloneConfig(this.config),
      count: this.count,
      tail,
      distances: this.scales.map((scale) => scale.lastDistance),
    }
  }

  /**
   * Restore a snapshot, tolerating missing or malformed fields. Libraries are
   * rebuilt deterministically from the stored raw tail.
   */
  setState(state?: Partial<KnnState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: KnnConfig
    try {
      config = normalizeKnnConfig(state.config ?? this.config)
    } catch {
      this.reset()
      return
    }
    this.config = config
    this.allocate(config)
    this.raw = new Float64Array(rawCapacity(config.scales))
    this.rawHead = 0
    this.rawCount = 0
    this.count = 0
    this.signal = 0
    if (typeof state.count === 'number' && Number.isFinite(state.count) && state.count >= 0) {
      this.count = Math.trunc(state.count)
    }
    let tail: number[] = []
    if (Array.isArray(state.tail)) {
      let valid = true
      for (const value of state.tail) {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          valid = false
          break
        }
        tail.push(value)
      }
      if (!valid) tail = []
    }
    const capacity = this.raw.length
    if (tail.length > capacity) tail = tail.slice(tail.length - capacity)
    if (this.count < tail.length) this.count = tail.length
    for (let i = 0; i < tail.length; i++) this.raw[i] = tail[i]!
    this.rawCount = tail.length
    this.rawHead = tail.length % capacity
    if (tail.length > 0) this.rebuildLibraries(tail)
    if (Array.isArray(state.distances)) {
      for (let i = 0; i < this.scales.length && i < state.distances.length; i++) {
        const value = state.distances[i]
        if (typeof value === 'number' && Number.isFinite(value) && value >= 0) {
          this.scales[i]!.lastDistance = value
        }
      }
    }
    this.signal = this.aggregate()
  }

  private rebuildLibraries(tail: number[]): void {
    const baseIndex = this.count - tail.length + 1
    for (const scale of this.scales) {
      const length = scale.windowLength
      const firstEnd = baseIndex + length - 1
      let end = length
      if (end < firstEnd) {
        const steps = Math.ceil((firstEnd - end) / scale.stride)
        end += steps * scale.stride
      }
      for (; end <= this.count; end += scale.stride) {
        const startRel = end - length + 1 - baseIndex
        let mean = 0
        for (let j = 0; j < length; j++) {
          const value = tail[startRel + j]!
          this.scratch[j] = value
          mean += value
        }
        mean /= length
        let varianceSum = 0
        for (let j = 0; j < length; j++) {
          const diff = this.scratch[j]! - mean
          varianceSum += diff * diff
        }
        const std = Math.sqrt(varianceSum / length)
        const denom = std < 1e-9 ? 1 : std
        for (let j = 0; j < length; j++) {
          this.scratch[j] = (this.scratch[j]! - mean) / denom
        }
        let target: number
        if (scale.libraryCount < scale.librarySize) {
          target = scale.libraryCount
          scale.libraryCount += 1
        } else {
          target = scale.nextEvict
          scale.nextEvict = (scale.nextEvict + 1) % scale.librarySize
        }
        const offset = target * length
        for (let j = 0; j < length; j++) {
          scale.library[offset + j] = this.scratch[j]!
        }
      }
    }
  }
}
