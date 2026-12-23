/**
 * Rolling window with exact order statistics.
 *
 * Kept in a standalone module to avoid a circular import between the robust
 * residual detector and the context channels that consume it.
 *
 * @module detect/rolling-window
 */

/**
 * Minimum robust scale relative to the window's characteristic magnitude
 * (`max(1, |median|)`). Windows dominated by ties collapse the IQR and the
 * 10-90 spread to zero; this relative floor keeps a single quantization step
 * finite (0.1% of magnitude) instead of saturating every deviation at the
 * channel cap, while leaving non-degenerate windows untouched.
 */
export const ROBUST_SCALE_FLOOR_RATIO = 1e-3

/** Rolling window with exact order statistics. */
export class RollingWindow {
  private readonly capacity: number
  private readonly ring: number[]
  private head = 0
  private count = 0
  private sorted: number[] = []

  constructor(capacity: number) {
    if (!Number.isInteger(capacity) || capacity < 1) {
      throw new RangeError('RollingWindow capacity must be a positive integer')
    }
    this.capacity = capacity
    this.ring = new Array<number>(capacity).fill(0)
  }

  get size(): number {
    return this.count
  }

  push(value: number): void {
    if (!Number.isFinite(value)) return
    if (this.count === this.capacity) {
      const old = this.ring[this.head]!
      this.removeSorted(old)
      this.ring[this.head] = value
      this.head = (this.head + 1) % this.capacity
    } else {
      this.ring[(this.head + this.count) % this.capacity] = value
      this.count++
    }
    this.insertSorted(value)
  }

  /** Linear-interpolated quantile for q in [0, 1]. */
  quantile(q: number): number {
    if (this.count === 0) return 0
    if (q <= 0) return this.sorted[0]!
    if (q >= 1) return this.sorted[this.count - 1]!
    const pos = q * (this.count - 1)
    const lo = Math.floor(pos)
    const hi = Math.ceil(pos)
    if (lo === hi) return this.sorted[lo]!
    const frac = pos - lo
    return this.sorted[lo]! * (1 - frac) + this.sorted[hi]! * frac
  }

  median(): number {
    return this.quantile(0.5)
  }

  /**
   * Average percentile rank of `value` within the window (1-based average
   * rank divided by sample size), matching pandas `rank(pct=True)` semantics.
   * Returns 0 for an empty window.
   */
  rankPercentile(value: number): number {
    if (this.count === 0) return 0
    if (value < this.sorted[0]!) return 0
    if (value > this.sorted[this.count - 1]!) return 1
    const lower = this.lowerBound(value)
    const upper = this.upperBound(value)
    const avgRank = (lower + 1 + upper) / 2
    return avgRank / this.count
  }

  /**
   * Average percentile rank of `value` as if it were pushed into the window,
   * without mutating the window. Matches `push(value)` followed by
   * `rankPercentile(value)`.
   */
  rankPercentileIncluding(value: number): number {
    let lower = this.lowerBound(value)
    let upper = this.upperBound(value)
    const full = this.count === this.capacity
    if (full) {
      const evicted = this.ring[this.head]!
      if (evicted < value) lower--
      if (evicted <= value) upper--
    }
    const total = full ? this.capacity : this.count + 1
    const avgRank = (lower + 1 + upper + 1) / 2
    return avgRank / total
  }

  /**
   * Robust scale: IQR / 1.349, with a magnitude-relative floor for degenerate
   * windows. When ties collapse both the IQR and the 10-90 spread, the floor
   * bounds the minimum resolvable deviation to `ROBUST_SCALE_FLOOR_RATIO` of
   * the characteristic magnitude so quantization steps do not saturate.
   */
  robustScale(): number {
    if (this.count < 4) return 0
    const iqr = this.quantile(0.75) - this.quantile(0.25)
    let scale = iqr / 1.349
    if (scale <= 1e-12) {
      // Ties can collapse the IQR; fall back to the 10-90 range.
      const spread = this.quantile(0.9) - this.quantile(0.1)
      scale = spread / 2.563
    }
    const center = Math.abs(this.median())
    return Math.max(scale, ROBUST_SCALE_FLOOR_RATIO * Math.max(1, center))
  }

  /**
   * Moments of the values strictly above `threshold` in the window, using the
   * population variance (divisor = count). Used by the causal peaks-over-
   * threshold tail calibration of the reported percentile. Returns zeros for
   * an empty excess set.
   */
  excessMomentsAbove(threshold: number): { count: number; mean: number; variance: number } {
    const start = this.upperBound(threshold)
    const count = this.count - start
    if (count <= 0) return { count: 0, mean: 0, variance: 0 }
    let sum = 0
    for (let i = start; i < this.count; i++) sum += this.sorted[i]! - threshold
    const mean = sum / count
    let squared = 0
    for (let i = start; i < this.count; i++) {
      const delta = this.sorted[i]! - threshold - mean
      squared += delta * delta
    }
    return { count, mean, variance: squared / count }
  }

  values(): number[] {
    const out: number[] = []
    for (let i = 0; i < this.count; i++) {
      out.push(this.ring[(this.head + i) % this.capacity]!)
    }
    return out
  }

  reset(): void {
    this.head = 0
    this.count = 0
    this.sorted = []
  }

  toJSON(): { capacity: number; values: number[] } {
    return { capacity: this.capacity, values: this.values() }
  }

  static fromJSON(data: { capacity: number; values: number[] }): RollingWindow {
    const w = new RollingWindow(data.capacity)
    for (const v of data.values) w.push(v)
    return w
  }

  private insertSorted(value: number): void {
    const idx = this.lowerBound(value)
    this.sorted.splice(idx, 0, value)
  }

  private removeSorted(value: number): void {
    const idx = this.lowerBound(value)
    if (idx < this.sorted.length && this.sorted[idx] === value) {
      this.sorted.splice(idx, 1)
    }
  }

  private lowerBound(value: number): number {
    let lo = 0
    let hi = this.sorted.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.sorted[mid]! < value) lo = mid + 1
      else hi = mid
    }
    return lo
  }

  private upperBound(value: number): number {
    let lo = 0
    let hi = this.sorted.length
    while (lo < hi) {
      const mid = (lo + hi) >>> 1
      if (this.sorted[mid]! <= value) lo = mid + 1
      else hi = mid
    }
    return lo
  }
}

