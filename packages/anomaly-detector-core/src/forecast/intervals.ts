/**
 * Dispersion-consistency guard for forecast intervals.
 *
 * Model-implied 90% intervals can become implausibly wide when the fitted
 * model misreads a regime (for example a near-constant window that follows a
 * seasonal segment). The guard caps each interval side at a causal context
 * dispersion bound:
 *
 *   bound(h) = dispersionScale * sigma_context * (1 + horizonGrowth * (h - 1))
 *
 * where `sigma_context` is the population standard deviation of the forecast
 * context and `h` is the 1-based horizon step. Intervals narrower than the
 * bound are left untouched, and lower/upper asymmetry is preserved (each side
 * is clamped independently). The bound depends only on the observed context,
 * never on future values, and scales with the horizon so longer horizons keep
 * more uncertainty.
 *
 * The default factors were selected by a backtest parameter sweep on the
 * rolling-origin NAB backtest (`benchmarks/forecast/`, see
 * `docs/BENCHMARK.md` §4.29): dispersionScale 1.2 preserves pooled 90%
 * coverage above 0.91 while reducing normalized interval score, CRPS and
 * pinball loss relative to uncapped model intervals.
 *
 * @module forecast/intervals
 */

/** Multiplier applied to the context population standard deviation. */
export const INTERVAL_DISPERSION_SCALE = 1.2

/** Linear horizon-widening rate applied to the dispersion bound. */
export const INTERVAL_HORIZON_GROWTH = 0.15

/** Population standard deviation of a finite numeric context. */
function contextSigma(values: ArrayLike<number>): number {
  const n = values.length
  if (n === 0) return 0
  let sum = 0
  let count = 0
  for (let i = 0; i < n; i++) {
    const value = values[i]!
    if (Number.isFinite(value)) {
      sum += value
      count++
    }
  }
  if (count === 0) return 0
  const mean = sum / count
  let sumSq = 0
  for (let i = 0; i < n; i++) {
    const value = values[i]!
    if (Number.isFinite(value)) {
      const delta = value - mean
      sumSq += delta * delta
    }
  }
  return Math.sqrt(sumSq / count)
}

/**
 * Cap forecast interval sides at the causal context dispersion bound.
 *
 * Returns new arrays and never mutates its inputs. When interval arrays are
 * absent or length-mismatched with `predicted`, they are returned unchanged
 * (copied) so callers can forward model output verbatim.
 */
export function capForecastIntervals(
  values: ArrayLike<number>,
  predicted: readonly number[],
  lower: readonly number[],
  upper: readonly number[]
): { lower: number[]; upper: number[] } {
  const lowerCopy = Array.from(lower)
  const upperCopy = Array.from(upper)
  const horizon = predicted.length
  if (
    horizon === 0 ||
    lower.length !== horizon ||
    upper.length !== horizon
  ) {
    return { lower: lowerCopy, upper: upperCopy }
  }
  const sigma = contextSigma(values)
  for (let i = 0; i < horizon; i++) {
    const pred = predicted[i]!
    if (!Number.isFinite(pred)) continue
    const limit = sigma * INTERVAL_DISPERSION_SCALE * (1 + INTERVAL_HORIZON_GROWTH * i)
    const lo = lower[i]!
    const hi = upper[i]!
    if (Number.isFinite(lo) && lo < pred - limit) lowerCopy[i] = pred - limit
    if (Number.isFinite(hi) && hi > pred + limit) upperCopy[i] = pred + limit
  }
  return { lower: lowerCopy, upper: upperCopy }
}
