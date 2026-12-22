/**
 * DimensionAttribution — leave-one-out Shapley-style attribution.
 *
 * For multivariate anomaly detection, identifies which dimension(s) contributed
 * most to an anomaly score by masking each dimension with its historical mean
 * and measuring the score delta:
 *
 *   1. baselineScore = scoreFn(inputArray)
 *   2. For each dimension i:
 *        masked[i] = historicalMean_i
 *        delta_i = baselineScore - scoreFn(masked)
 *   3. Normalize deltas by the sum of absolute deltas.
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
   * @param context - Historical context used to compute dimension means
   * @param inputArray - Current input values (ordered by dimension names)
   * @param baselineScore - Score with all dimensions present
   * @param scoreFn - Stateless scoring function for masked inputs
   * @param evidence - Optional non-negative per-dimension direct evidence
   *   (aligned with the dimension key order) that complements leave-one-out
   *   deltas when a sustained regime change (for example a variance expansion)
   *   is not visible in the current point deviation alone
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

    const means = this.computeMeans(names, context)
    const deltas: number[] = []
    for (let i = 0; i < names.length; i++) {
      const masked = [...inputArray]
      masked[i] = means[i] ?? 0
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
        const delta = deltas[i] ?? 0
        const contribution = absSum > 0 ? clamp(delta / absSum, -1, 1) : 0
        const confidence = base > 0
          ? clamp(Math.abs(delta) / base, 0, 1)
          : 0
        return { dimension: name, contribution, confidence }
      })
    }
    const magnitudes = names.map((_, i) => {
      const delta = deltas[i] ?? 0
      const deltaShare = absSum > 0 ? Math.abs(delta) / absSum : 0
      const extraShare = extras[i]! / extraSum
      return { delta, magnitude: deltaShare + extraShare }
    })
    const totalMagnitude = magnitudes.reduce((sum, item) => sum + item.magnitude, 0)
    return names.map((name, i) => {
      const { delta, magnitude } = magnitudes[i]!
      const signed = delta < 0 ? -magnitude : magnitude
      // extraSum > 0 guarantees totalMagnitude >= 1 via the extra shares.
      const contribution = signed / totalMagnitude
      const confidence = base > 0
        ? clamp(Math.abs(delta) / base, 0, 1)
        : 0
      return { dimension: name, contribution, confidence }
    })
  }

  /** Compute per-dimension historical means from context, ignoring invalid values. */
  private computeMeans(names: string[], context: DataPoint[]): number[] {
    if (context.length === 0) return names.map(() => 0)
    const sums = new Array<number>(names.length).fill(0)
    const counts = new Array<number>(names.length).fill(0)

    for (const dp of context) {
      if (!dp.dimensions) continue
      for (let i = 0; i < names.length; i++) {
        const val = dp.dimensions[names[i]!]
        if (typeof val === 'number' && Number.isFinite(val)) {
          sums[i] = (sums[i] ?? 0) + val
          counts[i] = (counts[i] ?? 0) + 1
        }
      }
    }

    return sums.map((sum, i) => (counts[i] ? sum / counts[i] : 0))
  }
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v))
}
