/**
 * Causal per-dimension reliability weighting for multivariate score fusion.
 *
 * Telemetry matrices often mix continuous measurements with near-binary
 * indicator channels that toggle frequently. The robust residual detector
 * legitimately flags every toggle of such a channel (a rare state change
 * against a degenerate IQR), but when twenty of them chatter independently
 * the maximum-fused multivariate score is dominated by routine indicator
 * flips instead of genuine sensor departures.
 *
 * This tracker computes a bounded causal weight per dimension:
 *
 *   - A dimension that has taken three or more distinct values in its
 *     observed history is a continuous channel and always keeps weight 1.
 *   - A dimension observed with at most two distinct values keeps weight
 *     `1 / (1 + changeRate / tau)`, where `changeRate` is the fraction of
 *     observed transitions between consecutive samples that changed state.
 *     Quiet binary channels (constant, or flipping only at an extremely low
 *     rate) keep most of their weight; chattering indicators with a routine
 *     flip rate are smoothly suppressed.
 *
 * Both statistics are strictly causal and bounded (`O(1)` per dimension);
 * the full state is serialisable.
 *
 * @module detect/reliability
 */

/** Change-rate scale (per transition) at which a binary channel is halved. */
export const BINARY_CHATTER_TAU = 5e-4

/** Serializable snapshot of one dimension's reliability tracker. */
export interface DimensionReliabilityState {
  version: 1
  first: number | null
  second: number | null
  multi: boolean
  last: number | null
  changes: number
  samples: number
}

/** Causal reliability weight of one multivariate dimension. */
export class DimensionReliability {
  private first: number | null = null
  private second: number | null = null
  private multi = false
  private last: number | null = null
  private changes = 0
  private samples = 0

  /**
   * Feed one observation and return the weight for that sample in (0, 1].
   * Non-finite inputs are ignored and return the current weight.
   */
  update(value: number): number {
    if (!Number.isFinite(value)) return this.weight()
    if (this.samples === 0) {
      this.first = value
    } else {
      if (!this.multi) {
        if (this.second === null) {
          if (value !== this.first) this.second = value
        } else if (value !== this.first && value !== this.second) {
          this.multi = true
        }
      }
      if (value !== this.last) this.changes++
    }
    this.last = value
    this.samples++
    return this.weight()
  }

  /** Current reliability weight without mutating state. */
  weight(): number {
    if (this.multi) return 1
    const transitions = this.samples - 1
    if (transitions <= 0) return 1
    const rate = this.changes / transitions
    return 1 / (1 + rate / BINARY_CHATTER_TAU)
  }

  /** Clear all observed state. */
  reset(): void {
    this.first = null
    this.second = null
    this.multi = false
    this.last = null
    this.changes = 0
    this.samples = 0
  }

  /** Serializable snapshot of the observed state. */
  getState(): DimensionReliabilityState {
    return {
      version: 1,
      first: this.first,
      second: this.second,
      multi: this.multi,
      last: this.last,
      changes: this.changes,
      samples: this.samples,
    }
  }

  /**
   * Restore a snapshot, defensively sanitising malformed input by falling
   * back to fresh state.
   */
  setState(state: unknown): void {
    this.reset()
    if (!state || typeof state !== 'object') return
    const candidate = state as Partial<DimensionReliabilityState>
    const finiteOrNull = (value: unknown): number | null =>
      typeof value === 'number' && Number.isFinite(value) ? value : null
    const samples = candidate.samples
    if (typeof samples !== 'number' || !Number.isInteger(samples) || samples < 0) return
    const changes = candidate.changes
    if (typeof changes !== 'number' || !Number.isInteger(changes) || changes < 0) return
    const first = finiteOrNull(candidate.first)
    const second = finiteOrNull(candidate.second)
    const last = finiteOrNull(candidate.last)
    if (samples > 0 && first === null) return
    if (samples === 0) return
    this.first = first
    this.second = second
    this.multi = candidate.multi === true
    this.last = last
    this.changes = Math.min(changes, Math.max(0, samples - 1))
    this.samples = samples
  }
}
