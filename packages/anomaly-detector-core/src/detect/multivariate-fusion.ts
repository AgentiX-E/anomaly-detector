/**
 * Multivariate dimension-score fusion.
 *
 * Per-dimension reliability-weighted robust scores are combined at each
 * timestamp as `maxWeight * max(score) + (1 - maxWeight) * mean(score)`.
 * The maximum preserves sensitivity to single-channel anomalies, while the
 * mean rewards collective departures visible across many correlated
 * channels; shifting weight toward the mean after the envelope, surge and
 * multivariate kNN evidence channels are in place improves the full
 * TSB-AD-M split and the calibrated percentile simultaneously.
 *
 * @module detect/multivariate-fusion
 */

export interface MultivariateFusionConfig {
  /** Weight of the per-timestamp maximum dimension score in [0, 1]. */
  maxWeight: number
}

export type MultivariateFusionConfigInput = Partial<MultivariateFusionConfig>

/** Default fusion configuration selected on the multivariate benchmark split. */
export const DEFAULT_MULTIVARIATE_FUSION_CONFIG: MultivariateFusionConfig = {
  maxWeight: 0.35,
}

/** Validate and merge a partial multivariate-fusion configuration. */
export function normalizeMultivariateFusionConfig(
  input?: MultivariateFusionConfigInput | null,
): MultivariateFusionConfig {
  const maxWeight = input?.maxWeight ?? DEFAULT_MULTIVARIATE_FUSION_CONFIG.maxWeight
  if (!Number.isFinite(maxWeight) || maxWeight < 0 || maxWeight > 1) {
    throw new RangeError('multivariateFusion.maxWeight must be a finite number in [0, 1]')
  }
  return { maxWeight }
}

/**
 * Combine the per-timestamp maximum and mean reliability-weighted dimension
 * scores using the configured maximum weight.
 */
export function fuseMultivariateBaseScore(
  maxScore: number,
  meanScore: number,
  config: MultivariateFusionConfig = DEFAULT_MULTIVARIATE_FUSION_CONFIG,
): number {
  const maxWeight = config.maxWeight
  return maxWeight * maxScore + (1 - maxWeight) * meanScore
}
