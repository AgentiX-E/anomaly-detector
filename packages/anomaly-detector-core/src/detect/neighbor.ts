/**
 * Causal subsequence-neighbour novelty channel.
 *
 * Detects local shape anomalies by comparing the z-normalised current window
 * against a bounded library of past windows and emitting the nearest-neighbour
 * distance. Because each window is standardised internally, the score is
 * invariant to level and amplitude shifts while remaining strictly causal:
 * only windows ending at or before the current sample are ever compared.
 *
 * Every `stride` samples the window is embedded, scanned against the library
 * and then inserted, recycling the oldest prototype once the library is full.
 * Window vectors are stored in a flat buffer so scoring stays allocation-free.
 *
 * @module detect/neighbor
 */

export interface NeighborConfig {
  /** Number of raw samples in one subsequence window (>= 4). */
  windowLength: number
  /** Number of samples between subsequence evaluations (>= 1). */
  stride: number
  /** Maximum number of past subsequences kept as prototypes (>= 1). */
  librarySize: number
}

export const DEFAULT_NEIGHBOR_CONFIG: NeighborConfig = {
  windowLength: 64,
  stride: 4,
  librarySize: 256,
}

export type NeighborConfigInput = Partial<NeighborConfig>

/** Serializable state of the subsequence-neighbour channel. */
export interface NeighborState {
  config: NeighborConfig
  count: number
  ring: number[]
  ringHead: number
  library: number[][]
  nextEvict: number
  lastDistance: number
}

/** Validate and merge a partial neighbour configuration. */
export function normalizeNeighborConfig(input?: NeighborConfigInput): NeighborConfig {
  const merged: NeighborConfig = {
    windowLength: input?.windowLength ?? DEFAULT_NEIGHBOR_CONFIG.windowLength,
    stride: input?.stride ?? DEFAULT_NEIGHBOR_CONFIG.stride,
    librarySize: input?.librarySize ?? DEFAULT_NEIGHBOR_CONFIG.librarySize,
  }
  if (!Number.isInteger(merged.windowLength) || merged.windowLength < 4) {
    throw new RangeError('neighbor.windowLength must be an integer >= 4')
  }
  if (!Number.isInteger(merged.stride) || merged.stride < 1) {
    throw new RangeError('neighbor.stride must be a positive integer')
  }
  if (!Number.isInteger(merged.librarySize) || merged.librarySize < 1) {
    throw new RangeError('neighbor.librarySize must be a positive integer')
  }
  return merged
}

/**
 * Streaming subsequence nearest-neighbour distance channel.
 */
export class ShapeNeighborChannel {
  private config: NeighborConfig
  private ring: Float64Array
  private ringHead = 0
  private count = 0
  private feature: Float64Array
  private library: Float64Array
  private prototypeCount = 0
  private nextEvict = 0
  private lastDistance = 0

  constructor(input?: NeighborConfigInput) {
    this.config = normalizeNeighborConfig(input)
    const dim = this.config.windowLength
    this.ring = new Float64Array(dim)
    this.feature = new Float64Array(dim)
    this.library = new Float64Array(this.config.librarySize * dim)
  }

  /** Current resolved configuration (read-only copy). */
  getConfig(): NeighborConfig {
    return { ...this.config }
  }

  /**
   * Feed one observation and return the held nearest-neighbour distance.
   * Non-finite inputs leave the state untouched and return 0.
   */
  update(value: number): number {
    if (!Number.isFinite(value)) return 0
    const { windowLength: length, stride, librarySize } = this.config
    this.ring[this.ringHead] = value
    this.ringHead = (this.ringHead + 1) % length
    this.count += 1
    if (this.count >= length && (this.count - length) % stride === 0) {
      let mean = 0
      for (let j = 0; j < length; j++) {
        const v = this.ring[(this.ringHead + j) % length]!
        this.feature[j] = v
        mean += v
      }
      mean /= length
      let varianceSum = 0
      for (let j = 0; j < length; j++) {
        const diff = this.feature[j]! - mean
        varianceSum += diff * diff
      }
      const std = Math.sqrt(varianceSum / length)
      if (std > 1e-12) {
        for (let j = 0; j < length; j++) this.feature[j] = (this.feature[j]! - mean) / std
      } else {
        this.feature.fill(0)
      }
      this.lastDistance = this.nearestDistance()
      let slot: number
      if (this.prototypeCount < librarySize) {
        slot = this.prototypeCount
        this.prototypeCount++
      } else {
        slot = this.nextEvict
        this.nextEvict = (this.nextEvict + 1) % librarySize
      }
      const offset = slot * length
      for (let j = 0; j < length; j++) this.library[offset + j] = this.feature[j]!
    }
    return this.lastDistance
  }

  private nearestDistance(): number {
    if (this.prototypeCount === 0) return 0
    const length = this.config.windowLength
    let best = Number.POSITIVE_INFINITY
    for (let p = 0; p < this.prototypeCount; p++) {
      const offset = p * length
      let sum = 0
      for (let j = 0; j < length; j++) {
        const diff = this.library[offset + j]! - this.feature[j]!
        sum += diff * diff
      }
      if (sum < best) best = sum
    }
    return Math.sqrt(best)
  }

  /** Clear all buffers and learned prototypes. */
  reset(): void {
    this.ring.fill(0)
    this.ringHead = 0
    this.count = 0
    this.feature.fill(0)
    this.library.fill(0)
    this.prototypeCount = 0
    this.nextEvict = 0
    this.lastDistance = 0
  }

  /** Serializable snapshot (deep copy). */
  getState(): NeighborState {
    const length = this.config.windowLength
    const library: number[][] = []
    for (let p = 0; p < this.prototypeCount; p++) {
      const offset = p * length
      library.push(Array.from(this.library.subarray(offset, offset + length)))
    }
    return {
      config: { ...this.config },
      count: this.count,
      ring: Array.from(this.ring),
      ringHead: this.ringHead,
      library,
      nextEvict: this.nextEvict,
      lastDistance: this.lastDistance,
    }
  }

  /** Restore a snapshot, tolerating legacy and malformed input. */
  setState(state?: Partial<NeighborState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: NeighborConfig
    try {
      config = normalizeNeighborConfig(state.config ?? this.config)
    } catch {
      this.reset()
      return
    }
    this.config = config
    const length = config.windowLength
    this.ring = new Float64Array(length)
    this.feature = new Float64Array(length)
    this.library = new Float64Array(config.librarySize * length)
    this.ringHead = 0
    this.count = 0
    this.prototypeCount = 0
    this.nextEvict = 0
    this.lastDistance = 0
    if (Array.isArray(state.ring)) {
      for (let j = 0; j < Math.min(length, state.ring.length); j++) {
        const v = state.ring[j]
        if (typeof v === 'number' && Number.isFinite(v)) this.ring[j] = v
      }
    }
    if (typeof state.ringHead === 'number' && Number.isInteger(state.ringHead)) {
      this.ringHead = ((state.ringHead % length) + length) % length
    }
    if (typeof state.count === 'number' && Number.isFinite(state.count) && state.count >= 0) {
      this.count = Math.trunc(state.count)
    }
    if (Array.isArray(state.library)) {
      for (const prototype of state.library) {
        if (this.prototypeCount >= config.librarySize) break
        if (!Array.isArray(prototype) || prototype.length !== length) continue
        let valid = true
        for (let j = 0; j < length; j++) {
          const v = prototype[j]
          if (typeof v !== 'number' || !Number.isFinite(v)) {
            valid = false
            break
          }
        }
        if (!valid) continue
        const offset = this.prototypeCount * length
        for (let j = 0; j < length; j++) this.library[offset + j] = prototype[j] as number
        this.prototypeCount++
      }
    }
    if (
      typeof state.nextEvict === 'number' &&
      Number.isInteger(state.nextEvict) &&
      state.nextEvict >= 0
    ) {
      this.nextEvict = state.nextEvict % config.librarySize
    }
    if (
      typeof state.lastDistance === 'number' &&
      Number.isFinite(state.lastDistance) &&
      state.lastDistance >= 0
    ) {
      this.lastDistance = state.lastDistance
    }
  }
}
