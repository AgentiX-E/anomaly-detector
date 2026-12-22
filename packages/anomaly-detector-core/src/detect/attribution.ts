/**
 * DimensionAttribution — leave-one-out Shapley-style attribution.
 *
 * For multivariate anomaly detection, identifies which dimension(s) contributed
 * most to an anomaly score by masking each dimension with its historical
 * median and measuring the score delta:
 *
 *   1. baselineScore = scoreFn(inputArray)
 *   2. For each dimension i:
 *        masked[i] = historicalMedian_i
 *        delta_i = baselineScore - scoreFn(masked)
 *   3. Normalize deltas by the sum of absolute deltas.
 *
 * Optional non-negative direct evidence (sustained dispersion or level
 * displacement that the adaptive point-window scale has absorbed) is added to
 * the normalized absolute delta share before normalizing magnitudes, while the
 * sign of each delta is preserved.
 *
 * The caller must pass a stateless scoreFn; passing a stateful streaming
 * detector would corrupt its state.
 *
 * @module detect/attribution
 */

import type { DataPoint, DimensionAttribution } from '../types.js'

/** Score function type — evaluates a candidate input vector without side effects. */
type ScoreFn = (inputArray: number[], timestamp: number) => number

export class DimensionAttributor {
  /**
   * Compute per-dimension contributions.
   *
   * @param point - Current data point with dimensions
   * @param context - Historical context used to compute dimension medians
   * @param inputArray - Current input values (ordered by dimension names)
   * @param baselineScore - Score with all dimensions present
   * @param scoreFn - Stateless scoring function for masked inputs
   * @param evidence - Optional non-negative per-dimension direct evidence
   *   (aligned with the dimension key order) that complements leave-one-out
   *   deltas when a sustained regime change (for example a variance expansion
   *   or a long level shift) is not visible in the current point deviation
   *   alone. Each positive finite entry contributes `EVIDENCE_SCALE * value`
   *   to that dimension's normalized magnitude
   */
  compute(
    point: DataPoint,
    context: DataPoint[],
    inputArray: number[],
    baselineScore: number,
    scoreFn: ScoreFn,
    evidence?: readonly number[]
  ): DimensionAttribution[] {
    const dims = point.dimensions
    if (!dims) return []

    const names = Object.keys(dims)
    if (names.length === 0) return []
    const base = Number.isFinite(baselineScore) ? baselineScore : 0

    if (names.length === 1) {
      return [{
        dimension: names[0]!,
        contribution: base > 0 ? 1 : 0,
        confidence: base > 0 ? 1 : 0,
      }]
    }

    const means = this.computeMedians(names, context)
    const deltas: number[] = []
    for (let i = 0; i < names.length; i++) {
      const masked = [...inputArray]
      masked[i] = means[i]!
      const maskedScore = scoreFn(masked, point.timestamp)
      const delta = base - (Number.isFinite(maskedScore) ? maskedScore : 0)
      deltas.push(delta)
    }

    const absSum = deltas.reduce((sum, delta) => sum + Math.abs(delta), 0)
    const extras = names.map((_, i) => {
      const value = evidence && i < evidence.length ? evidence[i]! : 0
      return Number.isFinite(value) && value > 0 ? value : 0
    })
    const extraSum = extras.reduce((sum, value) => sum + value, 0)
    if (extraSum <= 0) {
      return names.map((name, i) => {
        const delta = deltas[i]!
        const contribution = absSum > 0 ? clamp(delta / absSum, -1, 1) : 0
        const confidence = base > 0
          ? clamp(Math.abs(delta) / base, 0, 1)
          : 0
        return { dimension: name, contribution, confidence }
      })
    }
    const magnitudes = names.map((_, i) => {
      const delta = deltas[i]!
      const deltaShare = absSum > 0 ? Math.abs(delta) / absSum : 0
      return { delta, magnitude: deltaShare + EVIDENCE_SCALE * extras[i]! }
    })
    const totalMagnitude = magnitudes.reduce((sum, item) => sum + item.magnitude, 0)
    return names.map((name, i) => {
      const { delta, magnitude } = magnitudes[i]!
      const signed = delta < 0 ? -magnitude : magnitude
      // extraSum > 0 guarantees totalMagnitude > 0 even when absSum is 0.
      const contribution = signed / totalMagnitude
      const confidence = base > 0
        ? clamp(Math.abs(delta) / base, 0, 1)
        : 0
      return { dimension: name, contribution, confidence }
    })
  }

  /** Compute per-dimension historical medians from context, ignoring invalid values. */
  private computeMedians(names: string[], context: DataPoint[]): number[] {
    if (context.length === 0) return names.map(() => 0)
    const values: number[][] = names.map(() => [])
    for (const dp of context) {
      if (!dp.dimensions) continue
      for (let i = 0; i < names.length; i++) {
        const val = dp.dimensions[names[i]!]
        if (typeof val === 'number' && Number.isFinite(val)) values[i]!.push(val)
      }
    }
    return values.map((column) => (column.length === 0 ? 0 : medianOf(column)))
  }
}

/**
 * Per-dimension sustained level-displacement evidence from the causal
 * attribution context.
 *
 * The adaptive point-window scale absorbs a sustained level shift, so current
 * point deviations alone stop separating the shifted dimension from ordinary
 * noise. This helper compares the median of the most recent context segment
 * with the median of the older half of the context, in robust-scale units,
 * and returns a log-compressed non-negative evidence term. Point spikes and
 * variance changes leave the recent median unchanged and therefore emit zero.
 *
 * @param names - Dimension names in attribution order.
 * @param context - Chronological multivariate context (most recent last).
 */
export function contextDisplacementEvidence(
  names: readonly string[],
  context: readonly DataPoint[]
): number[] {
  const out = new Array<number>(names.length).fill(0)
  const length = context.length
  if (length < MIN_DISPLACEMENT_CONTEXT) return out
  const recentCount = Math.max(4, Math.min(DISPLACEMENT_RECENT, Math.floor(length / 8)))
  for (let i = 0; i < names.length; i++) {
    const values: number[] = []
    for (const point of context) {
      const value = point.dimensions?.[names[i]!]
      if (typeof value === 'number' && Number.isFinite(value)) values.push(value)
    }
    if (values.length < MIN_DISPLACEMENT_CONTEXT) continue
    const baselineHalf = values.length >>> 1
    const older = values.slice(0, baselineHalf)
    const recent = values.slice(values.length - recentCount)
    const baseline = medianOf(older)
    const recentMedian = medianOf(recent)
    const scale = robustScaleOf(older, baseline)
    const delta = Math.abs(recentMedian - baseline)
    if (!(delta > 0)) continue
    const z = scale > 0 ? delta / scale : DISPLACEMENT_SATURATION
    out[i] = z > DISPLACEMENT_FLOOR
      ? Math.log1p(Math.min(z - DISPLACEMENT_FLOOR, DISPLACEMENT_SATURATION))
      : 0
  }
  return out
}

/** Weight of direct evidence relative to normalized leave-one-out delta shares. */
const EVIDENCE_SCALE = 2
/** Trailing context samples summarised as the recent level. */
const DISPLACEMENT_RECENT = 32
/** Minimum context length before displacement evidence is evaluated. */
const MIN_DISPLACEMENT_CONTEXT = 32
/** Robust-sigma floor below which level displacement is treated as noise. */
const DISPLACEMENT_FLOOR = 2
/** Cap on the displacement z-score (and on zero-scale saturation). */
const DISPLACEMENT_SATURATION = 8

function medianOf(values: number[]): number {
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >>> 1
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2
}

function robustScaleOf(values: number[], center: number): number {
  const sorted = [...values].sort((a, b) => a - b)
  const deviations = values.map((value) => Math.abs(value - center))
  let scale = medianOf(deviations) * 1.4826
  if (!Number.isFinite(scale) || scale < 1e-12) {
    scale = (sorted[Math.floor(0.75 * (values.length - 1))]! - sorted[Math.floor(0.25 * (values.length - 1))]!) / 1.349
  }
  if (!Number.isFinite(scale) || scale < 1e-12) {
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length
    let variance = 0
    for (const value of values) {
      const d = value - mean
      variance += d * d
    }
    scale = Math.sqrt(variance / values.length)
  }
  return Number.isFinite(scale) && scale > 1e-12 ? scale : 0
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}
