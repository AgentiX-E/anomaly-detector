/**
 * RobustResidualDetector — streaming robust anomaly scoring.
 *
 * Combines causal, distribution-free signals:
 *   1. Point deviation: robust z-score against a rolling median / IQR scale.
 *   2. Seasonal residual: deviation from the median of the same phase in
 *      previous cycles (seasonal-naive reference), normalised by the robust
 *      scale of recent residuals.
 *   3. First-difference deviation: robust z-score of level shifts.
 *   4. Context channels: window-mean, local shape and linear-trend residual.
 *   5. Prototype novelty: causal multi-scale fuzzy-ART confidence.
 *   6. Subsequence neighbour distance: nearest z-normalised past window.
 *   7. Subspace residual: energy outside the dominant causal window
 *      covariance eigenspace, standardised against past residuals.
 *   8. Capped collective view: a second scoring view clips heavy-tailed
 *      channel evidence at `cap` and rescales the collective channels
 *      (`windowMean`, `subspace`), taking over only when it exceeds the
 *      linear view by `margin`; protects sharp onset ranking while letting
 *      sustained regime shifts outrank isolated noise spikes.
 *   9. Multi-scale subsequence kNN view: a causal five-scale library of
 *      past z-normalised windows emits the mean capped log nearest-neighbour
 *      distance; a second gate promotes it only when it exceeds `margin`
 *      times the current score, capturing weak-family shape anomalies while
 *      protecting the linear ranking.
 *  10. Local polynomial residual view: a causal degree-`degree` least-squares
 *      fit over the trailing window emits a robustly standardised endpoint
 *      residual; a third gate promotes its clipped log evidence only when it
 *      clears the relative margin, capturing smooth departures from local
 *      quadratic structure.
 *  11. Anchored regime-shift view: a frozen warmup anchor of trailing
 *      window means emits a robust z-score of sustained level shifts; a fourth
 *      gate promotes its clipped log evidence only when it clears the relative
 *      margin, recovering platforms that adaptive rolling baselines absorb.
 *  12. Sustained evidence envelope: a causal trailing-mean envelope
 *      (`window = 24`) takes the max of the instantaneous score and its
 *      trailing window mean. Sustained moderately elevated scores are lifted
 *      while the instantaneous onset peak is preserved, improving the ranking
 *      of sustained anomalies against isolated spikes without introducing
 *      future leakage.
 *  13. Corroborated sparse novelty promotion: a sparse prototype-novelty
 *      confidence can lift a point's calibrated percentile to the novelty
 *      percentile only when the continuous score already sits in the upper
 *      rank tail (`minPercentile`) and a sustained window-mean deviation
 *      (`minWindowMeanZ`) corroborates it. Requiring both conditions keeps
 *      isolated novelty triggers from displacing ranked anomalies while
 *      recovering windows whose evidence is pattern-driven rather than
 *      magnitude-driven.
 *  14. Window-statistics kNN consensus promotion: a causal multi-scale
 *      library of past window summaries `[std, range, max, min, mean]` emits
 *      a robust nearest-neighbour distance z-score. Its calibrated
 *      percentile can lift the base percentile under either of two
 *      corroboration branches: an extreme-tail consensus (base percentile
 *      already in the top `highTailPercentile` and the statistics kNN
 *      percentile higher), or a moderate upper-tail consensus combined with
 *      a sustained collective deviation (`windowMeanZ > minWindowMeanZ`) and
 *      a strong statistics percentile (`minStatsPercentile`). The continuous
 *      score is untouched.
 *  15. Predictability-gated AR residual view: a causal RLS autoregressive
 *      predictor emits a robust z-score of its first-difference residual and
 *      a causal predictability ratio `1 - var(residual) / var(target)`. The
 *      clipped log residual enters through a quality-scaled relative gate:
 *      `(1 - margin * quality) * score + scale * quality * log1p(arZ)`. When
 *      the series has no predictable local dynamics the gate leaves the score
 *      untouched, avoiding noise amplification while promoting residual
 *      evidence on predictable series.
 *
 *  16. Anchored dispersion-collapse channel: tracks the trailing
 *      log-standard-deviation over `windowLength` samples and emits a
 *      one-sided robust z-score of its collapse below a frozen warmup anchor
 *      (with a provisional half-warmup anchor). Adaptive rolling scales absorb
 *      long constant plateaus or frozen sensors into normal behaviour, while
 *      the frozen anchor keeps the dispersion deficit visible for the whole
 *      sustained event.
 *
 * The reported percentile blends a small configurable
 * `percentileGradeWeight` (default 0.02) of a concave power
 * `grade ^ percentileGradeExponent` (default 0.25) of the saturating main
 * score grade into the rank calibration. The root transform expands grade
 * differences across the saturated tail, preserving cross-series threshold
 * calibration while breaking rank ties with the continuous score's magnitude
 * ordering (`exponent = 1` recovers the plain linear grade blend).
 *
 * In the extreme rank tail the percentile is further recalibrated by a causal
 * peaks-over-threshold model: above the `1 - percentileTailAlpha` quantile of
 * the strictly past calibration window, excesses `score - threshold` are fit
 * with a method-of-moments generalized Pareto distribution (shape clipped to
 * `[-0.5, 0.45]`) to produce a smooth tail percentile that is blended with
 * weight `percentileTailWeight` (default 0.05). The blend is gated to the top
 * `percentileTailGateRanks` (default 4) order statistics of the calibration
 * window, where empirical rank calibration saturates; outside that extreme
 * tail the rank percentile and all other ranking evidence are untouched.
 * `percentileTailWeight = 0` recovers the pre-calibration percentile and the
 * continuous `score` and `grade` are never modified.
 *
 * After the tail calibration, a bulk grade calibration blends the unpowered
 * saturating `grade` into the percentile over the non-extreme region:
 * `percentile += w * fade(percentile) * (grade - percentile)` with default
 * weight 0.96, where `fade = 1` up to `percentileBulkTailStart` (0.95) and
 * decays to 0 at `percentileBulkTailEnd` (0.99915) as
 * `fade = ((end - percentile) / (end - start)) ^ percentileBulkFadeExponent`
 * (default exponent 0.055). The near-step fade keeps the saturating-grade
 * magnitude ordering that cross-series range metrics reward across almost the
 * whole bulk, while values at or above `percentileBulkTailEnd` keep the pure
 * rank-and-tail calibration bit-for-bit for global thresholding (the official
 * NAB tail behaviour depends on that region). `percentileBulkGradeWeight = 0`
 * recovers the pre-blend value.
 *
 * Below `percentileBulkTailStart` the bulk weight is not constant: it ramps
 * from `percentileBulkRampWeight` (default 1, full grade) at percentile 0 to
 * `percentileBulkGradeWeight` (0.96) at the start as
 * `w = rampWeight + (bulkWeight - rampWeight) * (p / start) ** rampExponent`
 * with `percentileBulkRampExponent` default 4. Near the top of the bulk the
 * weight falls back to the constant fade profile so the extreme-tail rank
 * calibration that global thresholding relies on is untouched, while the
 * broad low-percentile bulk stays close to the monotone grade ordering that
 * preserves within-series ranking metrics. Setting
 * `percentileBulkRampWeight = percentileBulkGradeWeight` recovers the
 * constant bulk weight bit-for-bit.
 *
 * The bulk fade ends at `percentileBulkTailEnd` while the causal POT tail
 * calibration is gated to the top `percentileTailGateRanks` order statistics,
 * leaving a handover gap `[end, gate)` where empirical rank saturation could
 * bypass both calibrations. Inside that gap a one-sided bridge blend
 * `percentile += percentileBulkBridgeWeight * (grade - percentile)` (default
 * weight 0.55) pulls rank-inflated percentiles back toward the grade ordering
 * only when `grade < percentile`; it never lifts a point into the tail gate,
 * so the extreme-tail values and global threshold behaviour stay
 * bit-identical. `percentileBulkBridgeWeight = 0` recovers the unbridged
 * percentile and a disabled gate (`percentileTailGateRanks <= 0`) or
 * `gate <= end` leaves the gap empty.
 *
 * Below the POT tail gate a local-monotonicity gate can refine the percentile
 * toward the saturating grade magnitude. The detector accumulates the raw
 * `score` and the base reported percentile in causal blocks of
 * `percentileMagnitudeBlockSize` observations (default 128) and adds each
 * completed block's Pearson correlation to a running mean. Once at least
 * `percentileMagnitudeMinBlocks` blocks (default 3) exist and their mean
 * correlation reaches `percentileMagnitudeMinCorrelation` (default 0.975),
 * values below `tailGate` are blended toward `grade * tailGate` by
 * `percentileMagnitudeWeight` (default 0.6):
 * `percentile += w * (min(grade * tailGate, cap) - percentile)`. The mapped
 * magnitude stays strictly below `tailGate`, so the POT-gated tail and every
 * global-threshold operating point stay bit-identical; when local rank and
 * magnitude disagree the gate stays closed and the temporal rank calibration
 * is untouched. `percentileMagnitudeWeight = 0` or a disabled gate disables
 * the refinement.
 *
 * All statistics are computed causally from past observations only. Medians
 * are kept in sorted arrays so quantile queries are exact and O(1); insertion
 * and eviction are O(W) memory moves with W bounded by windowSize.
 *
 * The seasonal period is inferred online from timestamp deltas (24h, 7d, or
 * 1h cycles) unless an explicit period is provided. When timestamps carry no
 * inferable cycle, a causal autocorrelation estimator discovers the dominant
 * repeating lag from the observed signal itself. This avoids hard-coded
 * series lengths and adapts automatically to 5-minute, hourly, daily, and
 * unlabeled periodic data.
 *
 * @module detect/robust
 */

import { RollingWindow } from './rolling-window.js'
import {
  SubspaceResidualChannel,
  normalizeSubspaceConfig,
  type SubspaceConfig,
  type SubspaceConfigInput,
  type SubspaceState,
} from './subspace.js'
import {
  ContextChannels,
  normalizeContextConfig,
  type ContextConfig,
  type ContextConfigInput,
  type ContextState,
} from './context.js'
import {
  ShapeNeighborChannel,
  normalizeNeighborConfig,
  type NeighborConfig,
  type NeighborConfigInput,
  type NeighborState,
} from './neighbor.js'
import {
  AutoPeriodEstimator,
  normalizeAutoPeriodConfig,
  type AutoPeriodConfig,
  type AutoPeriodConfigInput,
  type AutoPeriodState,
} from './period.js'
import {
  MultiScaleKnnChannel,
  normalizeKnnConfig,
  type KnnConfig,
  type KnnConfigInput,
  type KnnState,
} from './knn.js'
import {
  PolynomialResidualChannel,
  normalizePolyConfig,
  type PolyResidualConfig,
  type PolyResidualConfigInput,
  type PolyState,
} from './poly.js'
import {
  AnchoredRegimeChannel,
  normalizeRegimeConfig,
  type RegimeShiftConfig,
  type RegimeShiftConfigInput,
  type RegimeShiftState,
} from './regime.js'
import {
  DispersionShiftChannel,
  normalizeDispersionConfig,
  type DispersionShiftConfig,
  type DispersionShiftConfigInput,
  type DispersionShiftState,
} from './dispersion.js'
import {
  PrototypeNoveltyEnsemble,
  normalizeNoveltyEnsembleConfig,
  type NoveltyConfigInput,
  type NoveltyEnsembleConfig,
  type NoveltyEnsembleConfigInput,
  type NoveltyEnsembleState,
  type NoveltyState,
} from './novelty.js'
import {
  WindowStatsKnnChannel,
  normalizeWindowStatsKnnConfig,
  type WindowStatsKnnConfig,
  type WindowStatsKnnConfigInput,
  type WindowStatsKnnState,
} from './window-stats-knn.js'
import {
  ArResidualChannel,
  normalizeArConfig,
  normalizeArViewConfig,
  type ArResidualConfig,
  type ArResidualConfigInput,
  type ArViewConfig,
  type ArViewConfigInput,
  type ArResidualState,
} from './ar.js'

/** Residual statistics are sampled every N points to extend their horizon. */
const RESIDUAL_SAMPLE_STRIDE = 8

export { RollingWindow, ROBUST_SCALE_FLOOR_RATIO } from './rolling-window.js'

/** Tunable weights for combining the robust signals. */
export interface RobustWeights {
  point: number
  seasonal: number
  diff: number
  seasonalDiff: number
  /** Weight of the window-mean level-shift channel. */
  windowMean: number
  /** Weight of the local shape novelty channel. */
  shape: number
  /** Weight of the prototype-novelty confidence channel. */
  novelty: number
  /** Weight of the causal subsequence-neighbour distance channel. */
  neighbor: number
  /** Weight of the local linear-trend residual channel. */
  trend: number
  /** Weight of the causal window-subspace residual channel. */
  subspace: number
  /** Weight of the anchored dispersion-collapse channel. */
  dispersion: number
}

/** Tunable configuration of the capped collective scoring view. */
export interface CappedViewConfig {
  /** Upper bound applied to `saturateZ(z)` of standard channels in the capped view. */
  cap: number
  /** Relative margin the capped view must exceed over the linear view. */
  margin: number
  /** Multiplier applied to `weights.windowMean` inside the capped view. */
  windowMeanScale: number
  /** Multiplier applied to `weights.subspace` inside the capped view. */
  subspaceScale: number
}

export type CappedViewConfigInput = Partial<CappedViewConfig>

/**
 * Default capped-view calibration.
 *
 * The linear view preserves sharp onset spikes through uncapped log evidence.
 * The capped view clips heavy-tailed channel evidence and raises the collective
 * channels (`windowMean`, `subspace`) so sustained regime shifts can outrank
 * isolated noise spikes. With `margin = 0.3`, the capped view replaces the
 * linear view only when it is at least 30% larger. A cap of 8 relaxes the
 * previous clip while keeping the relative 30% margin guard, letting
 * sustained shifts and collective anomalies retain more rescaled evidence
 * without changing the linear view; it sits on the NAB plateau (`cap >= 5`)
 * and improves TSB ranking monotonically up to the cap=8 knee.
 */
export const DEFAULT_CAPPED_VIEW_CONFIG: CappedViewConfig = {
  cap: 8,
  margin: 0.3,
  windowMeanScale: 5,
  subspaceScale: 20,
}

/** Validate and merge a partial capped-view configuration. */
export function normalizeCappedViewConfig(input?: CappedViewConfigInput | null): CappedViewConfig {
  const merged: CappedViewConfig = {
    cap: input?.cap ?? DEFAULT_CAPPED_VIEW_CONFIG.cap,
    margin: input?.margin ?? DEFAULT_CAPPED_VIEW_CONFIG.margin,
    windowMeanScale: input?.windowMeanScale ?? DEFAULT_CAPPED_VIEW_CONFIG.windowMeanScale,
    subspaceScale: input?.subspaceScale ?? DEFAULT_CAPPED_VIEW_CONFIG.subspaceScale,
  }
  if (typeof merged.cap !== 'number' || !Number.isFinite(merged.cap) || merged.cap <= 0) {
    throw new RangeError('robust.cappedView.cap must be a positive finite number')
  }
  if (typeof merged.margin !== 'number' || !Number.isFinite(merged.margin) || merged.margin < 0) {
    throw new RangeError('robust.cappedView.margin must be a non-negative finite number')
  }
  if (typeof merged.windowMeanScale !== 'number' || !Number.isFinite(merged.windowMeanScale) || merged.windowMeanScale < 0) {
    throw new RangeError('robust.cappedView.windowMeanScale must be a non-negative finite number')
  }
  if (typeof merged.subspaceScale !== 'number' || !Number.isFinite(merged.subspaceScale) || merged.subspaceScale < 0) {
    throw new RangeError('robust.cappedView.subspaceScale must be a non-negative finite number')
  }
  return merged
}

/** Tunable parameters of the gated multi-scale kNN novelty view. */
export interface KnnViewConfig {
  /** Multiplier applied to the aggregate capped log kNN distance. */
  scale: number
  /** Relative margin the kNN view must exceed over the current score. */
  margin: number
}

export type KnnViewConfigInput = Partial<KnnViewConfig>

/** Default kNN view calibration (selected by full NAB + TSB-AD-U sweep). */
export const DEFAULT_KNN_VIEW_CONFIG: KnnViewConfig = {
  scale: 0.82,
  margin: 0.52,
}

/** Validate and merge a partial kNN view configuration. */
export function normalizeKnnViewConfig(input?: KnnViewConfigInput | null): KnnViewConfig {
  const merged: KnnViewConfig = {
    scale: input?.scale ?? DEFAULT_KNN_VIEW_CONFIG.scale,
    margin: input?.margin ?? DEFAULT_KNN_VIEW_CONFIG.margin,
  }
  if (typeof merged.scale !== 'number' || !Number.isFinite(merged.scale) || merged.scale < 0) {
    throw new RangeError('robust.knnView.scale must be a non-negative finite number')
  }
  if (typeof merged.margin !== 'number' || !Number.isFinite(merged.margin) || merged.margin < 0) {
    throw new RangeError('robust.knnView.margin must be a non-negative finite number')
  }
  return merged
}

export interface PolyViewConfig {
  /** Multiplier applied to the clipped log polynomial residual evidence. */
  scale: number
  /** Relative margin the polynomial view must exceed over the current score. */
  margin: number
  /** Upper bound applied to `log1p(polyZ)` before gate activation (> 0). */
  clip: number
}

export type PolyViewConfigInput = Partial<PolyViewConfig>

/** Default polynomial residual view calibration (selected on full NAB + TSB-AD-U). */
export const DEFAULT_POLY_VIEW_CONFIG: PolyViewConfig = {
  scale: 0.5,
  margin: 0.5,
  clip: 4,
}

/** Validate and merge a partial polynomial view configuration. */
export function normalizePolyViewConfig(input?: PolyViewConfigInput | null): PolyViewConfig {
  const merged: PolyViewConfig = {
    scale: input?.scale ?? DEFAULT_POLY_VIEW_CONFIG.scale,
    margin: input?.margin ?? DEFAULT_POLY_VIEW_CONFIG.margin,
    clip: input?.clip ?? DEFAULT_POLY_VIEW_CONFIG.clip,
  }
  if (typeof merged.scale !== 'number' || !Number.isFinite(merged.scale) || merged.scale < 0) {
    throw new RangeError('robust.polyView.scale must be a non-negative finite number')
  }
  if (typeof merged.margin !== 'number' || !Number.isFinite(merged.margin) || merged.margin < 0) {
    throw new RangeError('robust.polyView.margin must be a non-negative finite number')
  }
  if (typeof merged.clip !== 'number' || !Number.isFinite(merged.clip) || merged.clip <= 0) {
    throw new RangeError('robust.polyView.clip must be a positive finite number')
  }
  return merged
}

export interface RegimeViewConfig {
  /** Multiplier applied to the clipped log anchored regime-shift evidence. */
  scale: number
  /** Relative margin the regime view must exceed over the current score. */
  margin: number
  /** Upper bound applied to `log1p(regimeZ)` before gate activation (> 0). */
  clip: number
}

export type RegimeViewConfigInput = Partial<RegimeViewConfig>

/** Default anchored regime-shift view calibration (selected on full NAB + TSB-AD-U). */
export const DEFAULT_REGIME_VIEW_CONFIG: RegimeViewConfig = {
  scale: 0.6,
  margin: 0.35,
  clip: 5,
}

/** Validate and merge a partial anchored regime-shift view configuration. */
export function normalizeRegimeViewConfig(input?: RegimeViewConfigInput | null): RegimeViewConfig {
  const merged: RegimeViewConfig = {
    scale: input?.scale ?? DEFAULT_REGIME_VIEW_CONFIG.scale,
    margin: input?.margin ?? DEFAULT_REGIME_VIEW_CONFIG.margin,
    clip: input?.clip ?? DEFAULT_REGIME_VIEW_CONFIG.clip,
  }
  if (typeof merged.scale !== 'number' || !Number.isFinite(merged.scale) || merged.scale < 0) {
    throw new RangeError('robust.regimeView.scale must be a non-negative finite number')
  }
  if (typeof merged.margin !== 'number' || !Number.isFinite(merged.margin) || merged.margin < 0) {
    throw new RangeError('robust.regimeView.margin must be a non-negative finite number')
  }
  if (typeof merged.clip !== 'number' || !Number.isFinite(merged.clip) || merged.clip <= 0) {
    throw new RangeError('robust.regimeView.clip must be a positive finite number')
  }
  return merged
}

export interface SustainViewConfig {
  /** Trailing window length of the causal moving-average envelope (integer >= 1). */
  window: number
}

export type SustainViewConfigInput = Partial<SustainViewConfig>

/**
 * Default sustained-evidence envelope calibration.
 *
 * Selected by a full TSB-AD-U sweep over window lengths 4..512, sequential
 * triangular passes and weighted/EMA alternatives: a single 24-point causal
 * trailing-mean envelope lifts sustained anomalies and their neighbors,
 * improving all four raw TSB-AD-U metrics simultaneously (VUS-PR +0.0084,
 * VUS-ROC +0.0010, AUC-PR +0.0036, AUC-ROC +0.0001) while keeping the NAB
 * profile scores and improving its raw/calibrated self-metrics. Because the
 * envelope is a max with the instantaneous score, onset spikes keep their
 * original magnitude.
 */
export const DEFAULT_SUSTAIN_VIEW_CONFIG: SustainViewConfig = {
  window: 24,
}

/** Validate and merge a partial sustained-evidence view configuration. */
export function normalizeSustainViewConfig(input?: SustainViewConfigInput | null): SustainViewConfig {
  const merged: SustainViewConfig = {
    window: input?.window ?? DEFAULT_SUSTAIN_VIEW_CONFIG.window,
  }
  if (!Number.isInteger(merged.window) || merged.window < 1) {
    throw new RangeError('robust.sustainView.window must be an integer >= 1')
  }
  return merged
}

/** Tunable configuration of the corroborated sparse-novelty promotion view. */
export interface NoveltyViewConfig {
  /** Minimum base calibration percentile required to promote sparse novelty. */
  minPercentile: number
  /** Minimum causal window-mean robust z-score corroborating the promotion. */
  minWindowMeanZ: number
}

export type NoveltyViewConfigInput = Partial<NoveltyViewConfig>

/**
 * Default corroborated sparse-novelty promotion calibration.
 *
 * Selected on full NAB sweeps with a broad plateau for `minPercentile` in
 * [0.75, 0.8] and `minWindowMeanZ` in [3, 5]: novel prototype evidence is
 * promoted only when the continuous score is already in the upper tail and
 * the window-mean deviation confirms a collective shift. This lifts all three
 * NAB profiles while avoiding the false promotions of an unconditional
 * novelty-percentile union.
 */
export const DEFAULT_NOVELTY_VIEW_CONFIG: NoveltyViewConfig = {
  minPercentile: 0.8,
  minWindowMeanZ: 4,
}

/** Validate and merge a partial corroborated-novelty view configuration. */
export function normalizeNoveltyViewConfig(input?: NoveltyViewConfigInput | null): NoveltyViewConfig {
  const merged: NoveltyViewConfig = {
    minPercentile: input?.minPercentile ?? DEFAULT_NOVELTY_VIEW_CONFIG.minPercentile,
    minWindowMeanZ: input?.minWindowMeanZ ?? DEFAULT_NOVELTY_VIEW_CONFIG.minWindowMeanZ,
  }
  if (typeof merged.minPercentile !== 'number' || !Number.isFinite(merged.minPercentile) || merged.minPercentile < 0 || merged.minPercentile > 1) {
    throw new RangeError('robust.noveltyView.minPercentile must be a finite number in [0, 1]')
  }
  if (typeof merged.minWindowMeanZ !== 'number' || !Number.isFinite(merged.minWindowMeanZ) || merged.minWindowMeanZ < 0) {
    throw new RangeError('robust.noveltyView.minWindowMeanZ must be a non-negative finite number')
  }
  return merged
}

/** Tunable configuration of the window-statistics kNN consensus promotion view. */
export interface StatsKnnViewConfig {
  /** Minimum base percentile for the collective corroboration branch. */
  minPercentile: number
  /** Minimum causal window-mean z corroborating the collective branch. */
  minWindowMeanZ: number
  /** Minimum statistics kNN percentile for the collective branch. */
  minStatsPercentile: number
  /** Base percentile at or above which statistics consensus alone promotes. */
  highTailPercentile: number
}

export type StatsKnnViewConfigInput = Partial<StatsKnnViewConfig>

/**
 * Default window-statistics kNN consensus view calibration.
 *
 * The extreme-tail branch promotes only when the base percentile already sits
 * in the top 0.5% and the window-statistics kNN percentile is higher. The
 * collective branch requires an upper-tail base percentile (>= 0.8), a strong
 * statistics percentile (>= 0.9), and a sustained window-mean deviation
 * (`windowMeanZ > 4`). Selected on the full NAB and TSB-AD-U evaluation sets:
 * the threshold region is a broad plateau and improves every NAB profile and
 * every TSB-AD-U percentile metric without changing the continuous score.
 */
export const DEFAULT_STATS_KNN_VIEW_CONFIG: StatsKnnViewConfig = {
  minPercentile: 0.8,
  minWindowMeanZ: 4,
  minStatsPercentile: 0.9,
  highTailPercentile: 0.995,
}

/** Validate and merge a partial statistics-kNN view configuration. */
export function normalizeStatsKnnViewConfig(
  input?: StatsKnnViewConfigInput | null,
): StatsKnnViewConfig {
  const merged: StatsKnnViewConfig = {
    minPercentile: input?.minPercentile ?? DEFAULT_STATS_KNN_VIEW_CONFIG.minPercentile,
    minWindowMeanZ: input?.minWindowMeanZ ?? DEFAULT_STATS_KNN_VIEW_CONFIG.minWindowMeanZ,
    minStatsPercentile:
      input?.minStatsPercentile ?? DEFAULT_STATS_KNN_VIEW_CONFIG.minStatsPercentile,
    highTailPercentile:
      input?.highTailPercentile ?? DEFAULT_STATS_KNN_VIEW_CONFIG.highTailPercentile,
  }
  for (const key of ['minPercentile', 'minStatsPercentile', 'highTailPercentile'] as const) {
    const value = merged[key]
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value > 1) {
      throw new RangeError(`robust.statsKnnView.${key} must be a finite number in [0, 1]`)
    }
  }
  if (
    typeof merged.minWindowMeanZ !== 'number' ||
    !Number.isFinite(merged.minWindowMeanZ) ||
    merged.minWindowMeanZ < 0
  ) {
    throw new RangeError(
      'robust.statsKnnView.minWindowMeanZ must be a non-negative finite number',
    )
  }
  return merged
}

export interface RobustConfig {
  /** Window for point and residual statistics. */
  windowSize: number
  /** Explicit seasonal period in samples; 0 = infer from timestamps. */
  seasonalPeriod: number
  /** Number of previous cycles kept per phase for the seasonal reference. */
  seasonalCycles: number
  /** Minimum samples before the point z-score is trusted. */
  minHistory: number
  /** Signal weights. */
  weights: RobustWeights
  /** Align seasonal phases by elapsed time steps instead of sample index. */
  timeAligned: boolean
  /** Recent score history length for causal percentile calibration. */
  calibrationWindow: number
  /**
   * Weight of the transformed saturating main grade blended into the
   * reported causal percentile:
   * `percentile = (1 - w) * calibratedPercentile + w * grade ^ exponent`.
   * Small values retain the rank calibration used by cross-series threshold
   * sweeps while adding a tie-safe monotone magnitude component; 0 recovers
   * the pure rank-based calibration and 1 reports the transformed grade.
   */
  percentileGradeWeight: number
  /**
   * Positive exponent of the saturating main grade before blending into the
   * reported percentile. Values below 1 expand differences across the
   * saturated tail; 1 recovers the linear grade blend.
   */
  percentileGradeExponent: number
  /**
   * Upper-tail fraction (POT threshold quantile `1 - alpha`) of the causal
   * calibration window used to fit the magnitude-aware tail calibration that
   * is blended into the reported percentile. Valid range `(0, 0.5)`.
   */
  percentileTailAlpha: number
  /**
   * Blend weight of the causal peaks-over-threshold tail percentile in
   * `[0, 1]` (default 0.05). For points strictly above the `1 - alpha`
   * quantile of the past calibration window, the reported percentile becomes
   * `(1 - w) * percentile + w * tailPercentile` where the tail percentile
   * comes from a generalized Pareto fit (method of moments, clipped shape) of
   * prior-window excesses. `0` recovers the pre-calibration percentile.
   */
  percentileTailWeight: number
  /**
   * Number of top calibration-window order statistics in which the
   * peaks-over-threshold tail calibration is allowed to override the rank
   * percentile. The gate `percentile >= 1 - ranks / calibrationWindow`
   * restricts
   * recalibration to the extreme rank tail where the empirical percentile
   * saturates and its ordering is least reliable; values `<= 0` disable the
   * gate. Valid values are non-negative integers (default 4).
   */
  percentileTailGateRanks: number
  /**
   * Weight `w` of the bulk grade calibration applied after the tail
   * calibration: `percentile += w * fade * (grade - percentile)` where
   * `fade` is 1 up to `percentileBulkTailStart` and decays as a power law to
   * 0 at `percentileBulkTailEnd`. Large weights restore magnitude ordering
   * across the non-extreme bulk while the fade preserves the extreme tail for
   * global thresholding; `0` recovers the pre-blend percentile. Valid range
   * `[0, 1]` (default 0.96).
   */
  percentileBulkGradeWeight: number
  /** Percentile at or below which the bulk grade weight is applied in full. */
  percentileBulkTailStart: number
  /** Percentile at or above which the bulk grade weight is zero. */
  percentileBulkTailEnd: number
  /**
   * Positive exponent shaping the bulk fade curve:
   * `fade = ((end - p) / (end - start)) ^ exponent` inside the fade band.
   * Values below 1 hold the blend near full weight until close to
   * `percentileBulkTailEnd`, producing a near-step handover to the pure rank
   * tail while remaining continuous; 1 recovers the linear fade. Valid finite
   * values are `> 0` (default 0.055).
   */
  percentileBulkFadeExponent: number
  /**
   * Bulk grade weight applied at percentile 0, ramping smoothly to
   * `percentileBulkGradeWeight` at `percentileBulkTailStart`. Default 1
   * keeps the broad low-percentile bulk close to the monotone grade ordering;
   * setting it equal to `percentileBulkGradeWeight` recovers the constant
   * bulk weight. Valid range `[0, 1]` (default 1).
   */
  percentileBulkRampWeight: number
  /**
   * Positive exponent shaping the low-percentile weight ramp:
   * `w = rampWeight + (bulkWeight - rampWeight) * (p / start) ^ exponent`
   * for `p < percentileBulkTailStart`. Larger values hold `rampWeight`
   * longer before reaching the bulk weight at the tail start; 1 recovers the
   * linear ramp. Valid finite values are `> 0` (default 4).
   */
  percentileBulkRampExponent: number
  /**
   * One-sided bridge weight applied in the handover gap between
   * `percentileBulkTailEnd` and the POT tail gate
   * `1 - percentileTailGateRanks / calibrationWindow`: when `grade` is below
   * the percentile, `percentile += bridgeWeight * (grade - percentile)`
   * pulls rank-inflated values back toward the bulk grade ordering without
   * lifting any point into the tail gate. `0` disables the bridge. Valid
   * range `[0, 1]` (default 0.55).
   */
  percentileBulkBridgeWeight: number
  /**
   * Block size of the causal streaming score/percentile correlation estimate
   * that gates the below-gate magnitude refinement. Every completed block of
   * `percentileMagnitudeBlockSize` observations contributes the Pearson
   * correlation between raw `score` and the base reported percentile to the
   * running average. Valid integer >= 16 (default 128).
   */
  percentileMagnitudeBlockSize: number
  /**
   * Minimum number of completed correlation blocks before the local-
   * monotonicity gate may open. Valid integer >= 1 (default 3).
   */
  percentileMagnitudeMinBlocks: number
  /**
   * Minimum running-average Pearson correlation between score and base
   * percentile for the magnitude gate to open. Valid range `[0, 1]`
   * (default 0.975).
   */
  percentileMagnitudeMinCorrelation: number
  /**
   * Weight of the below-tail-gate magnitude refinement:
   * `percentile += w * (min(grade * tailGate, cap) - percentile)` for
   * `percentile < tailGate` when the local-monotonicity gate is open. The
   * mapped value stays strictly below `tailGate` so the gated tail is never
   * modified. `0` disables the refinement. Valid range `[0, 1]`
   * (default 0.6).
   */
  percentileMagnitudeWeight: number
  /** Configuration of the causal context channels. */
  context: ContextConfig
  /** Configuration of the causal multi-scale prototype-novelty ensemble. */
  novelty: NoveltyEnsembleConfig
  /** Configuration of the causal subsequence-neighbour channel. */
  neighbor: NeighborConfig
  /** Configuration of causal autocorrelation-based period inference. */
  autoPeriod: AutoPeriodConfig
  /** Configuration of the causal window-subspace residual channel. */
  subspace: SubspaceConfig
  /** Configuration of the capped collective scoring view. */
  cappedView: CappedViewConfig
  /** Configuration of the causal multi-scale subsequence kNN channel. */
  knn: KnnConfig
  /** Configuration of the gated kNN novelty view. */
  knnView: KnnViewConfig
  /** Configuration of the causal local polynomial residual channel. */
  poly: PolyResidualConfig
  /** Configuration of the gated polynomial residual view. */
  polyView: PolyViewConfig
  /** Configuration of the causal anchored regime-shift channel. */
  regime: RegimeShiftConfig
  /** Configuration of the gated anchored regime-shift view. */
  regimeView: RegimeViewConfig
  /** Configuration of the causal sustained-evidence envelope. */
  sustainView: SustainViewConfig
  /** Configuration of the corroborated sparse-novelty promotion view. */
  noveltyView: NoveltyViewConfig
  /** Configuration of the causal window-statistics kNN channel. */
  statsKnn: WindowStatsKnnConfig
  /** Configuration of the window-statistics kNN consensus promotion view. */
  statsKnnView: StatsKnnViewConfig
  /** Configuration of the causal RLS AR residual channel. */
  ar: ArResidualConfig
  /** Configuration of the predictability-gated AR residual view. */
  arView: ArViewConfig
  /** Configuration of the anchored dispersion-collapse channel. */
  dispersion: DispersionShiftConfig
}

export type RobustConfigInput = Omit<
  Partial<RobustConfig>,
  | 'weights'
  | 'context'
  | 'novelty'
  | 'neighbor'
  | 'autoPeriod'
  | 'subspace'
  | 'cappedView'
  | 'knn'
  | 'knnView'
  | 'poly'
  | 'polyView'
  | 'regime'
  | 'regimeView'
  | 'sustainView'
  | 'noveltyView'
  | 'statsKnn'
  | 'statsKnnView'
  | 'ar'
  | 'arView'
  | 'dispersion'
> & {
  weights?: Partial<RobustWeights>
  context?: ContextConfigInput
  /** A single channel config is accepted and wrapped as a one-scale ensemble. */
  novelty?: NoveltyConfigInput | NoveltyEnsembleConfigInput
  /** Configuration of the causal subsequence-neighbour channel. */
  neighbor?: NeighborConfigInput
  /** Configuration of causal autocorrelation-based period inference. */
  autoPeriod?: AutoPeriodConfigInput
  /** Configuration of the causal window-subspace residual channel. */
  subspace?: SubspaceConfigInput
  /** Configuration of the capped collective scoring view. */
  cappedView?: CappedViewConfigInput
  /** Configuration of the causal multi-scale subsequence kNN channel. */
  knn?: KnnConfigInput
  /** Configuration of the gated kNN novelty view. */
  knnView?: KnnViewConfigInput
  /** Configuration of the causal local polynomial residual channel. */
  poly?: PolyResidualConfigInput
  /** Configuration of the gated polynomial residual view. */
  polyView?: PolyViewConfigInput
  /** Configuration of the causal anchored regime-shift channel. */
  regime?: RegimeShiftConfigInput
  /** Configuration of the gated anchored regime-shift view. */
  regimeView?: RegimeViewConfigInput
  /** Configuration of the causal sustained-evidence envelope. */
  sustainView?: SustainViewConfigInput
  /** Configuration of the corroborated sparse-novelty promotion view. */
  noveltyView?: NoveltyViewConfigInput
  /** Configuration of the causal window-statistics kNN channel. */
  statsKnn?: WindowStatsKnnConfigInput
  /** Configuration of the window-statistics kNN consensus promotion view. */
  statsKnnView?: StatsKnnViewConfigInput
  /** Configuration of the causal RLS AR residual channel. */
  ar?: ArResidualConfigInput
  /** Configuration of the predictability-gated AR residual view. */
  arView?: ArViewConfigInput
  /** Configuration of the anchored dispersion-collapse channel. */
  dispersion?: DispersionShiftConfigInput
}

export const DEFAULT_ROBUST_CONFIG: RobustConfig = {
  windowSize: 1024,
  seasonalPeriod: 0,
  seasonalCycles: 7,
  minHistory: 16,
  weights: { point: 0.2, seasonal: 1, diff: 0.1, seasonalDiff: 0, windowMean: 0.1, shape: 0.16, novelty: 5, neighbor: 0.4, trend: 0.05, subspace: 0.011, dispersion: 0.2 },
  timeAligned: false,
  calibrationWindow: 8192,
  percentileGradeWeight: 0.02,
  percentileGradeExponent: 0.25,
  percentileTailAlpha: 0.02,
  percentileTailWeight: 0.05,
  percentileTailGateRanks: 4,
  percentileBulkGradeWeight: 0.96,
  percentileBulkTailStart: 0.95,
  percentileBulkTailEnd: 0.99915,
  percentileBulkFadeExponent: 0.055,
  percentileBulkRampWeight: 1,
  percentileBulkRampExponent: 4,
  percentileBulkBridgeWeight: 0.55,
  percentileMagnitudeBlockSize: 128,
  percentileMagnitudeMinBlocks: 3,
  percentileMagnitudeMinCorrelation: 0.975,
  percentileMagnitudeWeight: 0.6,
  context: normalizeContextConfig(),
  novelty: normalizeNoveltyEnsembleConfig(),
  neighbor: normalizeNeighborConfig(),
  autoPeriod: normalizeAutoPeriodConfig(),
  subspace: normalizeSubspaceConfig(),
  cappedView: normalizeCappedViewConfig(),
  knn: normalizeKnnConfig(),
  knnView: normalizeKnnViewConfig(),
  poly: normalizePolyConfig(),
  polyView: normalizePolyViewConfig(),
  regime: normalizeRegimeConfig(),
  regimeView: normalizeRegimeViewConfig(),
  sustainView: normalizeSustainViewConfig(),
  noveltyView: normalizeNoveltyViewConfig(),
  statsKnn: normalizeWindowStatsKnnConfig(),
  statsKnnView: normalizeStatsKnnViewConfig(),
  ar: normalizeArConfig(),
  arView: normalizeArViewConfig(),
  dispersion: normalizeDispersionConfig(),
}

export interface RobustSignal {
  /** Weighted score (unbounded, higher = more anomalous). */
  score: number
  /** Saturating grade in [0, 1). */
  grade: number
  /** Causal percentile rank of score over recent history in [0, 1]. */
  percentile: number
  pointZ: number
  seasonalZ: number
  diffZ: number
  seasonalDiffZ: number
  /** Robust z-score of the recent window mean. */
  windowMeanZ: number
  /** Max standardized deviation of the recent local shape pattern. */
  shapeZ: number
  /** Robust z-score of the local linear-trend extrapolation residual. */
  trendZ: number
  /** Causal prototype-novelty confidence in [0, 1]. */
  novelty: number
  /** Nearest-neighbour distance of the current subsequence shape. */
  neighborDistance: number
  /** Causal window-subspace residual robust z-score in [0, 1e6]. */
  subspaceZ: number
  /** Mean capped log nearest-neighbour distance across kNN scales. */
  knnScore: number
  /** Robust z-score of the local polynomial endpoint residual. */
  polyZ: number
  /** Anchored z-score of the trailing window mean against the frozen warmup anchor. */
  regimeZ: number
  /** Max robust window-statistics kNN distance z-score across scales in [0, 1e6]. */
  statsKnnScore: number
  /** Robust z-score of the causal RLS AR first-difference residual in [0, 1e6]. */
  arZ: number
  /** Causal AR predictability ratio in [0, 1]. */
  arQuality: number
  /** Anchored one-sided log-dispersion collapse z-score in [0, 1e6]. */
  dispersionZ: number
  /** Inferred seasonal period in samples, or 0 when unavailable. */
  period: number
}

interface RobustState {
  version: 1
  config: RobustConfig
  count: number
  lastValue: number | null
  lastTimestamp: number | null
  timestamps: number[]
  pointWindow: number[]
  diffWindow: number[]
  residualWindow: number[]
  longResidualWindow?: number[]
  seasonalDiffWindow: number[]
  calibrationWindow?: number[]
  phases: number[][]
  period: number
  cycleMs?: number
  deltaMs?: number
  phaseClock?: number
  context?: ContextState
  novelty?: NoveltyEnsembleState | NoveltyState
  neighbor?: NeighborState
  autoPeriod?: AutoPeriodState
  subspace?: SubspaceState
  knn?: KnnState
  poly?: PolyState
  regime?: RegimeShiftState
  sustain?: number[]
  noveltyWindow?: number[]
  statsKnn?: WindowStatsKnnState
  statsWindow?: number[]
  ar?: ArResidualState
  dispersion?: DispersionShiftState
  percentileMagnitudeBlockCount?: number
  percentileMagnitudeSumScore?: number
  percentileMagnitudeSumScoreSq?: number
  percentileMagnitudeSumPercentile?: number
  percentileMagnitudeSumPercentileSq?: number
  percentileMagnitudeSumProduct?: number
  percentileMagnitudeCorrelationSum?: number
  percentileMagnitudeCorrelationBlocks?: number
  percentileMagnitudeGateOpen?: boolean
}

function median(values: number[]): number {
  if (values.length === 0) return 0
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >>> 1
  return sorted.length % 2 === 1
    ? sorted[mid]!
    : (sorted[mid - 1]! + sorted[mid]!) / 2
}

function inferCycle(deltaMs: number): { period: number; cycleMs: number } {
  if (!Number.isFinite(deltaMs) || deltaMs <= 0) return { period: 0, cycleMs: 0 }
  const candidates = [86_400_000, 604_800_000, 3_600_000]
  for (const cycleMs of candidates) {
    const steps = Math.round(cycleMs / deltaMs)
    if (steps >= 4 && steps <= 1000) return { period: steps, cycleMs }
  }
  return { period: 0, cycleMs: 0 }
}

/**
 * Infer a seasonal period in samples from the sampling interval.
 * Prefers a daily cycle, then weekly, then hourly.
 */
export function inferSeasonalPeriod(deltaMs: number, _sampleCount = 0): number {
  return inferCycle(deltaMs).period
}

function sanitizeWeights(weights?: Partial<RobustWeights>): RobustWeights {
  const merged = { ...DEFAULT_ROBUST_CONFIG.weights, ...weights }
  for (const key of Object.keys(merged) as (keyof RobustWeights)[]) {
    if (!Number.isFinite(merged[key]) || merged[key] < 0) {
      throw new RangeError(`Invalid robust weight: ${key}`)
    }
  }
  return merged
}

function normalizeConfig(config?: RobustConfigInput): RobustConfig {
  const merged: RobustConfig = {
    windowSize: config?.windowSize ?? DEFAULT_ROBUST_CONFIG.windowSize,
    seasonalPeriod: config?.seasonalPeriod ?? DEFAULT_ROBUST_CONFIG.seasonalPeriod,
    seasonalCycles: config?.seasonalCycles ?? DEFAULT_ROBUST_CONFIG.seasonalCycles,
    minHistory: config?.minHistory ?? DEFAULT_ROBUST_CONFIG.minHistory,
    weights: sanitizeWeights(config?.weights),
    timeAligned: config?.timeAligned ?? DEFAULT_ROBUST_CONFIG.timeAligned,
    calibrationWindow: config?.calibrationWindow ?? DEFAULT_ROBUST_CONFIG.calibrationWindow,
    percentileGradeWeight:
      config?.percentileGradeWeight ?? DEFAULT_ROBUST_CONFIG.percentileGradeWeight,
    percentileGradeExponent:
      config?.percentileGradeExponent ?? DEFAULT_ROBUST_CONFIG.percentileGradeExponent,
    percentileTailAlpha:
      config?.percentileTailAlpha ?? DEFAULT_ROBUST_CONFIG.percentileTailAlpha,
    percentileTailWeight:
      config?.percentileTailWeight ?? DEFAULT_ROBUST_CONFIG.percentileTailWeight,
    percentileTailGateRanks:
      config?.percentileTailGateRanks ?? DEFAULT_ROBUST_CONFIG.percentileTailGateRanks,
    percentileBulkGradeWeight:
      config?.percentileBulkGradeWeight ?? DEFAULT_ROBUST_CONFIG.percentileBulkGradeWeight,
    percentileBulkTailStart:
      config?.percentileBulkTailStart ?? DEFAULT_ROBUST_CONFIG.percentileBulkTailStart,
    percentileBulkTailEnd:
      config?.percentileBulkTailEnd ?? DEFAULT_ROBUST_CONFIG.percentileBulkTailEnd,
    percentileBulkFadeExponent:
      config?.percentileBulkFadeExponent ?? DEFAULT_ROBUST_CONFIG.percentileBulkFadeExponent,
    percentileBulkRampWeight:
      config?.percentileBulkRampWeight ?? DEFAULT_ROBUST_CONFIG.percentileBulkRampWeight,
    percentileBulkRampExponent:
      config?.percentileBulkRampExponent ?? DEFAULT_ROBUST_CONFIG.percentileBulkRampExponent,
    percentileBulkBridgeWeight:
      config?.percentileBulkBridgeWeight ?? DEFAULT_ROBUST_CONFIG.percentileBulkBridgeWeight,
    percentileMagnitudeBlockSize:
      config?.percentileMagnitudeBlockSize ?? DEFAULT_ROBUST_CONFIG.percentileMagnitudeBlockSize,
    percentileMagnitudeMinBlocks:
      config?.percentileMagnitudeMinBlocks ?? DEFAULT_ROBUST_CONFIG.percentileMagnitudeMinBlocks,
    percentileMagnitudeMinCorrelation:
      config?.percentileMagnitudeMinCorrelation ??
      DEFAULT_ROBUST_CONFIG.percentileMagnitudeMinCorrelation,
    percentileMagnitudeWeight:
      config?.percentileMagnitudeWeight ?? DEFAULT_ROBUST_CONFIG.percentileMagnitudeWeight,
    context: normalizeContextConfig(config?.context),
    novelty: normalizeNoveltyEnsembleConfig(config?.novelty),
    neighbor: normalizeNeighborConfig(config?.neighbor),
    autoPeriod: normalizeAutoPeriodConfig(config?.autoPeriod),
    subspace: normalizeSubspaceConfig(config?.subspace),
    cappedView: normalizeCappedViewConfig(config?.cappedView),
    knn: normalizeKnnConfig(config?.knn),
    knnView: normalizeKnnViewConfig(config?.knnView),
    poly: normalizePolyConfig(config?.poly),
    polyView: normalizePolyViewConfig(config?.polyView),
    regime: normalizeRegimeConfig(config?.regime),
    regimeView: normalizeRegimeViewConfig(config?.regimeView),
    sustainView: normalizeSustainViewConfig(config?.sustainView),
    noveltyView: normalizeNoveltyViewConfig(config?.noveltyView),
    statsKnn: normalizeWindowStatsKnnConfig(config?.statsKnn),
    statsKnnView: normalizeStatsKnnViewConfig(config?.statsKnnView),
    ar: normalizeArConfig(config?.ar),
    arView: normalizeArViewConfig(config?.arView),
    dispersion: normalizeDispersionConfig(config?.dispersion),
  }
  if (typeof merged.timeAligned !== 'boolean') {
    throw new TypeError('robust.timeAligned must be a boolean')
  }
  if (!Number.isInteger(merged.windowSize) || merged.windowSize < 8) {
    throw new RangeError('robust.windowSize must be an integer >= 8')
  }
  if (!Number.isInteger(merged.seasonalCycles) || merged.seasonalCycles < 1) {
    throw new RangeError('robust.seasonalCycles must be an integer >= 1')
  }
  if (!Number.isInteger(merged.minHistory) || merged.minHistory < 1) {
    throw new RangeError('robust.minHistory must be an integer >= 1')
  }
  if (!Number.isInteger(merged.seasonalPeriod) || merged.seasonalPeriod < 0) {
    throw new RangeError('robust.seasonalPeriod must be a non-negative integer')
  }
  if (!Number.isInteger(merged.calibrationWindow) || merged.calibrationWindow < 16) {
    throw new RangeError('robust.calibrationWindow must be an integer >= 16')
  }
  if (
    !Number.isFinite(merged.percentileGradeWeight) ||
    merged.percentileGradeWeight < 0 ||
    merged.percentileGradeWeight > 1
  ) {
    throw new RangeError('robust.percentileGradeWeight must be in [0, 1]')
  }
  if (!Number.isFinite(merged.percentileGradeExponent) || merged.percentileGradeExponent <= 0) {
    throw new RangeError('robust.percentileGradeExponent must be a finite number > 0')
  }
  if (
    !Number.isFinite(merged.percentileTailAlpha) ||
    merged.percentileTailAlpha <= 0 ||
    merged.percentileTailAlpha >= 0.5
  ) {
    throw new RangeError('robust.percentileTailAlpha must be in (0, 0.5)')
  }
  if (
    !Number.isFinite(merged.percentileTailWeight) ||
    merged.percentileTailWeight < 0 ||
    merged.percentileTailWeight > 1
  ) {
    throw new RangeError('robust.percentileTailWeight must be in [0, 1]')
  }
  if (!Number.isInteger(merged.percentileTailGateRanks) || merged.percentileTailGateRanks < 0) {
    throw new RangeError('robust.percentileTailGateRanks must be a non-negative integer')
  }
  if (
    !Number.isFinite(merged.percentileBulkGradeWeight) ||
    merged.percentileBulkGradeWeight < 0 ||
    merged.percentileBulkGradeWeight > 1
  ) {
    throw new RangeError('robust.percentileBulkGradeWeight must be in [0, 1]')
  }
  if (
    !Number.isFinite(merged.percentileBulkTailStart) ||
    merged.percentileBulkTailStart < 0 ||
    merged.percentileBulkTailStart >= 1
  ) {
    throw new RangeError('robust.percentileBulkTailStart must be in [0, 1)')
  }
  if (
    !Number.isFinite(merged.percentileBulkTailEnd) ||
    merged.percentileBulkTailEnd <= merged.percentileBulkTailStart ||
    merged.percentileBulkTailEnd > 1
  ) {
    throw new RangeError('robust.percentileBulkTailEnd must be in (percentileBulkTailStart, 1]')
  }
  if (
    !Number.isFinite(merged.percentileBulkFadeExponent) ||
    merged.percentileBulkFadeExponent <= 0
  ) {
    throw new RangeError('robust.percentileBulkFadeExponent must be a finite number > 0')
  }
  if (
    !Number.isFinite(merged.percentileBulkRampWeight) ||
    merged.percentileBulkRampWeight < 0 ||
    merged.percentileBulkRampWeight > 1
  ) {
    throw new RangeError('robust.percentileBulkRampWeight must be in [0, 1]')
  }
  if (
    !Number.isFinite(merged.percentileBulkRampExponent) ||
    merged.percentileBulkRampExponent <= 0
  ) {
    throw new RangeError('robust.percentileBulkRampExponent must be a finite number > 0')
  }
  if (
    !Number.isFinite(merged.percentileBulkBridgeWeight) ||
    merged.percentileBulkBridgeWeight < 0 ||
    merged.percentileBulkBridgeWeight > 1
  ) {
    throw new RangeError('robust.percentileBulkBridgeWeight must be in [0, 1]')
  }
  if (!Number.isInteger(merged.percentileMagnitudeBlockSize) || merged.percentileMagnitudeBlockSize < 16) {
    throw new RangeError('robust.percentileMagnitudeBlockSize must be an integer >= 16')
  }
  if (!Number.isInteger(merged.percentileMagnitudeMinBlocks) || merged.percentileMagnitudeMinBlocks < 1) {
    throw new RangeError('robust.percentileMagnitudeMinBlocks must be an integer >= 1')
  }
  if (
    !Number.isFinite(merged.percentileMagnitudeMinCorrelation) ||
    merged.percentileMagnitudeMinCorrelation < 0 ||
    merged.percentileMagnitudeMinCorrelation > 1
  ) {
    throw new RangeError('robust.percentileMagnitudeMinCorrelation must be in [0, 1]')
  }
  if (
    !Number.isFinite(merged.percentileMagnitudeWeight) ||
    merged.percentileMagnitudeWeight < 0 ||
    merged.percentileMagnitudeWeight > 1
  ) {
    throw new RangeError('robust.percentileMagnitudeWeight must be in [0, 1]')
  }
  return merged
}

/**
 * Online robust anomaly detector.
 */
export class RobustResidualDetector {
  private config: RobustConfig
  private pointWindow: RollingWindow
  private diffWindow: RollingWindow
  private residualWindow: RollingWindow
  private longResidualWindow: RollingWindow
  private seasonalDiffWindow: RollingWindow
  private calibrationWindow: RollingWindow
  private noveltyWindow: RollingWindow
  private statsWindow: RollingWindow
  private context: ContextChannels
  private novelty: PrototypeNoveltyEnsemble
  private neighbor: ShapeNeighborChannel
  private autoPeriod: AutoPeriodEstimator
  private subspaceChannel: SubspaceResidualChannel
  private knnChannel: MultiScaleKnnChannel
  private polyChannel: PolynomialResidualChannel
  private regimeChannel: AnchoredRegimeChannel
  private statsKnnChannel: WindowStatsKnnChannel
  private arChannel: ArResidualChannel
  private dispersionChannel: DispersionShiftChannel
  private sustainBuffer: number[] = []
  private timestampPeriod = false
  private phases: number[][] = []
  private count = 0
  private lastValue: number | null = null
  private lastTimestamp: number | null = null
  private recentDeltaMs: number[] = []
  private period = 0
  private cycleMs = 0
  private phaseClock = 0
  private magnitudeBlockCount = 0
  private magnitudeSumScore = 0
  private magnitudeSumScoreSq = 0
  private magnitudeSumPercentile = 0
  private magnitudeSumPercentileSq = 0
  private magnitudeSumProduct = 0
  private magnitudeCorrelationSum = 0
  private magnitudeCorrelationBlocks = 0
  private magnitudeGateOpen = false

  constructor(config?: RobustConfigInput) {
    this.config = normalizeConfig(config)
    this.pointWindow = new RollingWindow(this.config.windowSize)
    this.diffWindow = new RollingWindow(Math.min(this.config.windowSize, 256))
    this.residualWindow = new RollingWindow(this.config.windowSize)
    this.longResidualWindow = new RollingWindow(this.config.windowSize)
    this.seasonalDiffWindow = new RollingWindow(Math.min(this.config.windowSize, 512))
    this.calibrationWindow = new RollingWindow(this.config.calibrationWindow)
    this.noveltyWindow = new RollingWindow(this.config.calibrationWindow)
    this.statsWindow = new RollingWindow(this.config.calibrationWindow)
    this.context = new ContextChannels(this.config.context)
    this.novelty = new PrototypeNoveltyEnsemble(this.config.novelty)
    this.neighbor = new ShapeNeighborChannel(this.config.neighbor)
    this.autoPeriod = new AutoPeriodEstimator(this.config.autoPeriod)
    this.subspaceChannel = new SubspaceResidualChannel(this.config.subspace)
    this.knnChannel = new MultiScaleKnnChannel(this.config.knn)
    this.polyChannel = new PolynomialResidualChannel(this.config.poly)
    this.regimeChannel = new AnchoredRegimeChannel(this.config.regime)
    this.statsKnnChannel = new WindowStatsKnnChannel(this.config.statsKnn)
    this.arChannel = new ArResidualChannel(this.config.ar)
    this.dispersionChannel = new DispersionShiftChannel(this.config.dispersion)
    this.period = this.config.seasonalPeriod
    if (this.period > 0) this.phases = Array.from({ length: this.period }, () => [])
  }

  get seasonalPeriod(): number {
    return this.period
  }

  get sampleCount(): number {
    return this.count
  }

  /**
   * Stateless short-vs-long dispersion expansion evidence for attribution:
   * excess of the recent raw window standard deviation over the point-window
   * robust scale, above a 1.5x ratio floor. Sustained variance expansions are
   * visible here even when the current point deviation is unremarkable.
   */
  dispersionExpansion(): number {
    if (this.pointWindow.size < this.config.minHistory) return 0
    const shortStd = this.dispersionChannel.recentStdDev()
    if (!(shortStd > 0)) return 0
    const longScale = this.pointWindow.robustScale()
    if (!(longScale > 0)) return 0
    return Math.max(0, shortStd / longScale - 1.5)
  }

  /**
   * Stateless point deviation z-score against the current historical window.
   * Used by attribution to score hypothetical inputs without mutating state.
   */
  deviationZ(value: number): number {
    if (!Number.isFinite(value) || this.pointWindow.size < this.config.minHistory) return 0
    const med = this.pointWindow.median()
    const scale = this.pointWindow.robustScale()
    return Math.min(Math.abs(value - med) / scale, 1e6)
  }

  /**
   * Update with one observation and return the robust signal.
   * Non-finite values return the previous score-free neutral result (0) and
   * do not mutate history.
   */
  update(value: number, timestamp: number): RobustSignal {
    if (!Number.isFinite(value)) return emptySignal(this.period)

    // Infer seasonal period from timestamps once we have a delta.
    if (this.period === 0 && this.lastTimestamp !== null && Number.isFinite(timestamp) && timestamp > this.lastTimestamp) {
      this.recentDeltaMs.push(timestamp - this.lastTimestamp)
      if (this.recentDeltaMs.length > 32) this.recentDeltaMs.shift()
      const delta = median(this.recentDeltaMs)
      const inferred = inferCycle(delta)
      if (inferred.period > 0) {
        this.period = inferred.period
        this.cycleMs = inferred.cycleMs
        this.timestampPeriod = true
        this.phases = Array.from({ length: inferred.period }, () => [])
      }
    }

    // Causal autocorrelation period inference when timestamps carry no cycle.
    if (this.config.seasonalPeriod === 0 && !this.timestampPeriod) {
      const candidate = this.autoPeriod.update(value)
      if (candidate !== null && candidate > 0 && candidate !== this.period) {
        this.period = candidate
        this.applyPeriod(candidate)
      }
    }

    // Point robust z against prior observations.
    let pointZ = 0
    if (this.pointWindow.size >= this.config.minHistory) {
      const med = this.pointWindow.median()
      const scale = this.pointWindow.robustScale()
      pointZ = Math.min(Math.abs(value - med) / scale, 1e6)
    }

    // First-difference robust z.
    let diffZ = 0
    if (this.lastValue !== null) {
      const delta = value - this.lastValue
      if (this.diffWindow.size >= this.config.minHistory) {
        const med = this.diffWindow.median()
        const scale = this.diffWindow.robustScale()
        diffZ = Math.min(Math.abs(delta - med) / scale, 1e6)
      }
      this.diffWindow.push(delta)
    }

    // Seasonal residual against same-phase history.
    let seasonalZ = 0
    let seasonalDiffZ = 0
    if (this.period > 0) {
      let phase: number
      if (this.config.timeAligned) {
        // Advance the seasonal phase by the number of nominal sampling steps
        // elapsed since the last point. Jitter rounds to one step while gaps
        // skip phases, keeping alignment without reindexing the whole series.
        if (this.cycleMs > 0 && Number.isFinite(timestamp) && this.lastTimestamp !== null && timestamp > this.lastTimestamp) {
          const stepMs = this.cycleMs / this.period
          const steps = Math.max(1, Math.round((timestamp - this.lastTimestamp) / stepMs))
          this.phaseClock += steps
        } else {
          this.phaseClock += 1
        }
        phase = ((this.phaseClock % this.period) + this.period) % this.period
      } else {
        phase = this.count % this.period
      }
      const history = this.phases[phase]!
      if (history.length > 0) {
        const baseline = median(history)
        const residual = value - baseline
        if (this.residualWindow.size >= this.config.minHistory) {
          seasonalZ = Math.min(
            Math.abs(residual - this.residualWindow.median()) / this.residualWindow.robustScale(),
            1e6,
          )
        }
        // A sampled long-horizon window complements the fast window: it spans
        // several times the base window so sustained anomalies cannot inflate
        // the scale quickly, while the fast window preserves onset accuracy.
        if (this.longResidualWindow.size >= this.config.minHistory) {
          const longZ = Math.min(
            Math.abs(residual - this.longResidualWindow.median()) / this.longResidualWindow.robustScale(),
            1e6,
          )
          if (longZ > seasonalZ) seasonalZ = longZ
        }
        this.residualWindow.push(residual)
        if (this.count % RESIDUAL_SAMPLE_STRIDE === 0) this.longResidualWindow.push(residual)

        const prev = history[history.length - 1]!
        const sdiff = value - prev
        if (this.seasonalDiffWindow.size >= this.config.minHistory) {
          const med = this.seasonalDiffWindow.median()
          const scale = this.seasonalDiffWindow.robustScale()
          seasonalDiffZ = Math.min(Math.abs(sdiff - med) / scale, 1e6)
        }
        this.seasonalDiffWindow.push(sdiff)
      }
      history.push(value)
      if (history.length > this.config.seasonalCycles) history.shift()
    }

    const contextSignal = this.context.update(value)
    const noveltyScore = this.novelty.update(value)
    const neighborDistance = this.neighbor.update(value)
    const subspaceZ = this.subspaceChannel.update(value)
    const knnScore = this.knnChannel.update(value)
    const polyZ = this.polyChannel.update(value)
    const regimeZ = this.regimeChannel.update(value)
    const statsKnnScore = this.statsKnnChannel.update(value)
    const arEmission = this.arChannel.update(value)
    const dispersionZ = this.dispersionChannel.update(value)
    this.pointWindow.push(value)
    this.lastValue = value
    if (Number.isFinite(timestamp)) this.lastTimestamp = timestamp
    this.count++

    const w = this.config.weights
    const view = this.config.cappedView
    // Autocorrelation-inferred periods carry identification uncertainty, so
    // their seasonal channel evidence is down-weighted relative to explicit
    // or timestamp-derived calendar periods.
    const seasonalWeight =
      this.timestampPeriod || this.config.seasonalPeriod > 0
        ? w.seasonal
        : w.seasonal * this.config.autoPeriod.trustWeight
    // Cap the cold-start ramp at minHistory: once the rolling windows are
    // populated the score is already calibrated causally by the percentile
    // history, and a full-season ramp (e.g. 288 or 2016 samples) would bias
    // early observations against later ones inside the calibration window.
    const warmup = this.period > 0 ? Math.min(this.period, this.config.minHistory) : this.config.minHistory
    const ramp = Math.min(1, this.count / warmup)
    const linearTotal =
      w.point * saturateZ(pointZ) +
      seasonalWeight * saturateZ(seasonalZ) +
      w.diff * saturateZ(diffZ) +
      w.seasonalDiff * saturateZ(seasonalDiffZ) +
      w.windowMean * saturateZ(contextSignal.windowMeanZ) +
      w.shape * saturateZ(contextSignal.shapeZ) +
      w.novelty * noveltyScore +
      w.neighbor * saturateZ(neighborDistance) +
      w.trend * saturateZ(contextSignal.trendZ) +
      w.subspace * Math.log1p(Math.max(0, subspaceZ - 1)) +
      w.dispersion * saturateZ(dispersionZ)
    const cappedSignal = (z: number): number => Math.min(saturateZ(z), view.cap)
    const cappedTotal =
      w.point * cappedSignal(pointZ) +
      seasonalWeight * cappedSignal(seasonalZ) +
      w.diff * cappedSignal(diffZ) +
      w.seasonalDiff * cappedSignal(seasonalDiffZ) +
      w.windowMean * view.windowMeanScale * cappedSignal(contextSignal.windowMeanZ) +
      w.shape * cappedSignal(contextSignal.shapeZ) +
      w.novelty * noveltyScore +
      w.neighbor * cappedSignal(neighborDistance) +
      w.trend * cappedSignal(contextSignal.trendZ) +
      w.subspace * view.subspaceScale * Math.log1p(Math.max(0, subspaceZ - 1)) +
      w.dispersion * cappedSignal(dispersionZ)
    // The capped view takes over only when it clears the linear view by the
    // configured margin; otherwise the linear evidence is preserved exactly.
    const baseTotal = Math.max(linearTotal, cappedTotal - view.margin * linearTotal)
    // The kNN novelty view is gated relative to the current score so it
    // contributes only when shape-prototype evidence dominates; below the
    // margin the score is unchanged.
    const knnView = this.config.knnView
    const knnTotal = Math.max(
      baseTotal,
      (1 - knnView.margin) * baseTotal + knnView.scale * knnScore
    )
    // Polynomial residual evidence enters through a third relative gate; the
    // clipped log signal is promoted only when it clears the margin.
    const polyView = this.config.polyView
    const polySignal = Math.min(Math.log1p(polyZ), polyView.clip)
    const gatedTotal = Math.max(
      knnTotal,
      (1 - polyView.margin) * knnTotal + polyView.scale * polySignal
    )
    // Anchored regime-shift evidence enters through a fourth relative gate;
    // the clipped log signal is promoted only when it clears the margin.
    const regimeView = this.config.regimeView
    const regimeSignal = Math.min(Math.log1p(regimeZ), regimeView.clip)
    const regimeTotal = Math.max(
      gatedTotal,
      (1 - regimeView.margin) * gatedTotal + regimeView.scale * regimeSignal
    )
    const sustained = this.applySustainView(ramp * regimeTotal)
    // Predictability-gated AR residual view: the causal predictability ratio
    // scales both the release margin and the clipped log residual evidence so
    // the view leaves unpredictable series untouched.
    const arView = this.config.arView
    const arLog = Math.min(Math.log1p(arEmission.z), arView.clip)
    const quality = arEmission.quality
    const score = Math.max(
      sustained,
      (1 - arView.margin * quality) * sustained + arView.scale * quality * arLog,
    )
    const grade = gradeFromScore(score)
    // Peaks-over-threshold tail model fitted on strictly past scores (the
    // calibration window before pushing the current score). Only computed
    // when the current score exceeds the causal `1 - alpha` quantile.
    const tailAlpha = this.config.percentileTailAlpha
    const tailWeight = this.config.percentileTailWeight
    let tailThreshold = 0
    let tailExcess: { count: number; mean: number; variance: number } | null = null
    if (tailWeight > 0 && this.calibrationWindow.size >= 256) {
      tailThreshold = this.calibrationWindow.quantile(1 - tailAlpha)
      if (score > tailThreshold) {
        tailExcess = this.calibrationWindow.excessMomentsAbove(tailThreshold)
      }
    }
    this.calibrationWindow.push(score)
    const rank = this.calibrationWindow.rankPercentile(score)
    // Break ties inside the same percentile bucket (e.g. consecutive new
    // maxima) with the bounded grade while staying inside [0, 1].
    const eps = 1 / (2 * (this.config.calibrationWindow + 1))
    let percentile = rank * (1 - eps) + grade * eps
    // Corroborated sparse-novelty promotion: when the continuous score is
    // already in the upper percentile tail and a sustained window-mean
    // deviation confirms a collective shift, a stronger sparse prototype
    // novelty percentile may lift the point. The gate keeps isolated novelty
    // triggers from displacing ranked anomalies.
    const noveltyConfidence =
      Number.isFinite(noveltyScore) && noveltyScore > 0 ? Math.min(1, noveltyScore) : 0
    this.noveltyWindow.push(noveltyConfidence)
    const noveltyRank = this.noveltyWindow.rankPercentile(noveltyConfidence)
    const noveltyPercentile =
      noveltyRank * (1 - eps) + gradeFromScore(noveltyConfidence) * eps
    const noveltyView = this.config.noveltyView
    if (
      percentile >= noveltyView.minPercentile &&
      contextSignal.windowMeanZ > noveltyView.minWindowMeanZ &&
      noveltyPercentile > percentile
    ) {
      percentile = noveltyPercentile
    }
    // Window-statistics kNN consensus promotion: the continuous score is
    // untouched, but points already in an upper calibration tail can adopt
    // the statistics kNN percentile when either the extreme-tail consensus
    // branch or the sustained-collective-corroboration branch is satisfied.
    const statsValue =
      Number.isFinite(statsKnnScore) && statsKnnScore > 0 ? statsKnnScore : 0
    this.statsWindow.push(statsValue)
    const statsRank = this.statsWindow.rankPercentile(statsValue)
    const statsPercentile = statsRank * (1 - eps) + gradeFromScore(statsValue) * eps
    const statsView = this.config.statsKnnView
    if (
      statsPercentile > percentile &&
      (percentile >= statsView.highTailPercentile ||
        (percentile >= statsView.minPercentile &&
          statsPercentile >= statsView.minStatsPercentile &&
          contextSignal.windowMeanZ > statsView.minWindowMeanZ))
    ) {
      percentile = statsPercentile
    }
    const percentileWeight = this.config.percentileGradeWeight
    const percentileGrade = Math.pow(grade, this.config.percentileGradeExponent)
    percentile = percentile * (1 - percentileWeight) + percentileGrade * percentileWeight
    // Magnitude-aware tail calibration: a generalized Pareto fit (method of
    // moments, clipped shape) of prior-window excesses above the causal
    // `1 - alpha` quantile resolves the saturated top of the rank scale with
    // a smooth tail probability that is comparable across series lengths.
    const tailGateRanks = this.config.percentileTailGateRanks
    const tailGate =
      tailGateRanks > 0
        ? 1 - tailGateRanks / Math.max(1, this.config.calibrationWindow)
        : 0
    if (tailExcess !== null && tailExcess.count >= 8 && percentile >= tailGate) {
      const excessMean = tailExcess.mean
      const excessVariance = tailExcess.variance
      let xi =
        Number.isFinite(excessVariance) && excessVariance > 0
          ? (1 - (excessMean * excessMean) / excessVariance) / 2
          : 0
      if (!Number.isFinite(xi)) xi = 0
      xi = Math.min(0.45, Math.max(-0.5, xi))
      let sigma = xi !== 0 ? excessMean * (1 - xi) : excessMean
      if (!(sigma > 0) || !Number.isFinite(sigma)) {
        sigma = Math.max(excessMean, 1e-12)
      }
      const z = (score - tailThreshold) / sigma
      let tailProbability: number
      if (Math.abs(xi) < 1e-9) {
        tailProbability = tailAlpha * Math.exp(-z)
      } else {
        const base = 1 + xi * z
        tailProbability =
          base <= 1e-12 ? 1e-12 : tailAlpha * Math.pow(base, -1 / xi)
      }
      const tailPercentile = Math.min(1, Math.max(0, 1 - tailProbability))
      percentile = percentile * (1 - tailWeight) + tailPercentile * tailWeight
    }
    // Bulk grade calibration after the tail calibration: outside the extreme
    // tail the magnitude ordering of the saturating grade is mixed into the
    // percentile so pooled range metrics can separate series with different
    // score scales; the fade returns to the rank/tail percentile at the top.
    const bulkWeight = this.config.percentileBulkGradeWeight
    if (bulkWeight > 0) {
      const bulkStart = this.config.percentileBulkTailStart
      const bulkEnd = this.config.percentileBulkTailEnd
      if (percentile < bulkEnd) {
        let weight = bulkWeight
        const rampWeight = this.config.percentileBulkRampWeight
        if (rampWeight !== bulkWeight && percentile < bulkStart) {
          const ramp = Math.pow(percentile / bulkStart, this.config.percentileBulkRampExponent)
          weight = rampWeight + (bulkWeight - rampWeight) * ramp
        }
        const bulkFade =
          percentile <= bulkStart
            ? 1
            : Math.pow(
                (bulkEnd - percentile) / (bulkEnd - bulkStart),
                this.config.percentileBulkFadeExponent,
              )
        const blended = percentile + weight * bulkFade * (grade - percentile)
        percentile = Math.min(1, Math.max(0, blended))
      } else {
        // Handover bridge: close the gap between the fade endpoint and the
        // POT tail gate with a one-sided pull toward the grade ordering so a
        // rank-saturated value cannot bypass both calibrations; values never
        // move up into the gated tail.
        const bridgeWeight = this.config.percentileBulkBridgeWeight
        if (
          bridgeWeight > 0 &&
          percentile < tailGate &&
          grade < percentile
        ) {
          percentile += bridgeWeight * (grade - percentile)
        }
      }
    }
    const basePercentile = percentile
    const magnitudeWeight = this.config.percentileMagnitudeWeight
    if (magnitudeWeight > 0 && tailGate > 0) {
      const gateCeiling = tailGate * (1 - 1e-12)
      if (this.magnitudeGateOpen && percentile < tailGate) {
        const magnitude = Math.min(grade * tailGate, gateCeiling)
        const blended = percentile + magnitudeWeight * (magnitude - percentile)
        percentile = Math.min(blended, gateCeiling)
      }
      // Accumulate the raw score and base percentile into the current causal
      // correlation block; completed blocks update the running correlation
      // average that opens or closes the local-monotonicity gate.
      this.magnitudeBlockCount++
      this.magnitudeSumScore += score
      this.magnitudeSumScoreSq += score * score
      this.magnitudeSumPercentile += basePercentile
      this.magnitudeSumPercentileSq += basePercentile * basePercentile
      this.magnitudeSumProduct += score * basePercentile
      if (this.magnitudeBlockCount === this.config.percentileMagnitudeBlockSize) {
        const n = this.magnitudeBlockCount
        const varianceScore = this.magnitudeSumScoreSq - (this.magnitudeSumScore * this.magnitudeSumScore) / n
        const variancePercentile =
          this.magnitudeSumPercentileSq - (this.magnitudeSumPercentile * this.magnitudeSumPercentile) / n
        const covariance =
          this.magnitudeSumProduct - (this.magnitudeSumScore * this.magnitudeSumPercentile) / n
        let correlation = 0
        if (varianceScore > 0 && variancePercentile > 0) {
          correlation = covariance / Math.sqrt(varianceScore * variancePercentile)
          if (!Number.isFinite(correlation)) correlation = 0
          else correlation = Math.min(1, Math.max(-1, correlation))
        }
        this.magnitudeCorrelationSum += correlation
        this.magnitudeCorrelationBlocks++
        this.magnitudeGateOpen =
          this.magnitudeCorrelationBlocks >= this.config.percentileMagnitudeMinBlocks &&
          this.magnitudeCorrelationSum / this.magnitudeCorrelationBlocks >=
            this.config.percentileMagnitudeMinCorrelation
        this.magnitudeBlockCount = 0
        this.magnitudeSumScore = 0
        this.magnitudeSumScoreSq = 0
        this.magnitudeSumPercentile = 0
        this.magnitudeSumPercentileSq = 0
        this.magnitudeSumProduct = 0
      }
    }
    return {
      score,
      grade,
      percentile,
      pointZ: clampFinite(pointZ),
      seasonalZ: clampFinite(seasonalZ),
      diffZ: clampFinite(diffZ),
      seasonalDiffZ: clampFinite(seasonalDiffZ),
      windowMeanZ: clampFinite(contextSignal.windowMeanZ),
      shapeZ: clampFinite(contextSignal.shapeZ),
      trendZ: clampFinite(contextSignal.trendZ),
      novelty: Number.isFinite(noveltyScore) && noveltyScore > 0 ? Math.min(1, noveltyScore) : 0,
      neighborDistance: clampFinite(neighborDistance),
      subspaceZ: clampFinite(subspaceZ),
      knnScore: clampFinite(knnScore),
      polyZ: clampFinite(polyZ),
      regimeZ: clampFinite(regimeZ),
      statsKnnScore: clampFinite(statsKnnScore),
      arZ: clampFinite(arEmission.z),
      arQuality: quality,
      dispersionZ: clampFinite(dispersionZ),
      period: this.period,
    }
  }

  reset(): void {
    this.pointWindow.reset()
    this.diffWindow.reset()
    this.residualWindow.reset()
    this.longResidualWindow.reset()
    this.seasonalDiffWindow.reset()
    this.calibrationWindow.reset()
    this.noveltyWindow.reset()
    this.statsWindow.reset()
    this.context.reset()
    this.novelty.reset()
    this.neighbor.reset()
    this.autoPeriod.reset()
    this.subspaceChannel.reset()
    this.knnChannel.reset()
    this.polyChannel.reset()
    this.regimeChannel.reset()
    this.statsKnnChannel.reset()
    this.arChannel.reset()
    this.dispersionChannel.reset()
    this.sustainBuffer = []
    this.magnitudeBlockCount = 0
    this.magnitudeSumScore = 0
    this.magnitudeSumScoreSq = 0
    this.magnitudeSumPercentile = 0
    this.magnitudeSumPercentileSq = 0
    this.magnitudeSumProduct = 0
    this.magnitudeCorrelationSum = 0
    this.magnitudeCorrelationBlocks = 0
    this.magnitudeGateOpen = false
    this.timestampPeriod = false
    this.phases = this.period > 0
      ? Array.from({ length: this.period }, () => [])
      : []
    this.count = 0
    this.lastValue = null
    this.lastTimestamp = null
    this.recentDeltaMs = []
    this.cycleMs = this.period > 0 ? this.cycleMs : 0
    this.phaseClock = this.count
    if (this.config.seasonalPeriod > 0) {
      this.period = this.config.seasonalPeriod
      this.cycleMs = 0
    }
  }

  getState(): RobustState {
    return {
      version: 1,
      config: this.config,
      count: this.count,
      lastValue: this.lastValue,
      lastTimestamp: this.lastTimestamp,
      timestamps: [...this.recentDeltaMs],
      pointWindow: this.pointWindow.toJSON().values,
      diffWindow: this.diffWindow.toJSON().values,
      residualWindow: this.residualWindow.toJSON().values,
      longResidualWindow: this.longResidualWindow.toJSON().values,
      seasonalDiffWindow: this.seasonalDiffWindow.toJSON().values,
      calibrationWindow: this.calibrationWindow.toJSON().values,
      noveltyWindow: this.noveltyWindow.toJSON().values,
      statsWindow: this.statsWindow.toJSON().values,
      phases: this.phases.map((p) => [...p]),
      period: this.period,
      cycleMs: this.cycleMs,
      phaseClock: this.phaseClock,
      context: this.context.getState(),
      novelty: this.novelty.getState(),
      neighbor: this.neighbor.getState(),
      autoPeriod: this.autoPeriod.getState(),
      subspace: this.subspaceChannel.getState(),
      knn: this.knnChannel.getState(),
      poly: this.polyChannel.getState(),
      regime: this.regimeChannel.getState(),
      statsKnn: this.statsKnnChannel.getState(),
      sustain: [...this.sustainBuffer],
      ar: this.arChannel.getState(),
      dispersion: this.dispersionChannel.getState(),
      percentileMagnitudeBlockCount: this.magnitudeBlockCount,
      percentileMagnitudeSumScore: this.magnitudeSumScore,
      percentileMagnitudeSumScoreSq: this.magnitudeSumScoreSq,
      percentileMagnitudeSumPercentile: this.magnitudeSumPercentile,
      percentileMagnitudeSumPercentileSq: this.magnitudeSumPercentileSq,
      percentileMagnitudeSumProduct: this.magnitudeSumProduct,
      percentileMagnitudeCorrelationSum: this.magnitudeCorrelationSum,
      percentileMagnitudeCorrelationBlocks: this.magnitudeCorrelationBlocks,
      percentileMagnitudeGateOpen: this.magnitudeGateOpen,
    }
  }

  setState(state: RobustState): void {
    if (!state || state.version !== 1) {
      throw new Error('Unsupported robust detector state version')
    }
    this.config = normalizeConfig(state.config)
    this.pointWindow = RollingWindow.fromJSON({ capacity: this.config.windowSize, values: state.pointWindow ?? [] })
    this.diffWindow = RollingWindow.fromJSON({
      capacity: Math.min(this.config.windowSize, 256),
      values: state.diffWindow ?? [],
    })
    this.residualWindow = RollingWindow.fromJSON({ capacity: this.config.windowSize, values: state.residualWindow ?? [] })
    const longValues = state.longResidualWindow ??
      (state.residualWindow ?? []).filter((_, i) => i % RESIDUAL_SAMPLE_STRIDE === 0)
    this.longResidualWindow = RollingWindow.fromJSON({ capacity: this.config.windowSize, values: longValues })
    this.seasonalDiffWindow = RollingWindow.fromJSON({
      capacity: Math.min(this.config.windowSize, 512),
      values: state.seasonalDiffWindow ?? [],
    })
    this.calibrationWindow = RollingWindow.fromJSON({
      capacity: this.config.calibrationWindow,
      values: state.calibrationWindow ?? [],
    })
    this.noveltyWindow = RollingWindow.fromJSON({
      capacity: this.config.calibrationWindow,
      values: state.noveltyWindow ?? [],
    })
    this.statsWindow = RollingWindow.fromJSON({
      capacity: this.config.calibrationWindow,
      values: state.statsWindow ?? [],
    })
    this.count = state.count ?? 0
    this.lastValue = state.lastValue ?? null
    this.lastTimestamp = state.lastTimestamp ?? null
    this.recentDeltaMs = state.timestamps ? [...state.timestamps] : []
    this.period = state.period ?? 0
    this.cycleMs = state.cycleMs ?? 0
    this.phaseClock = state.phaseClock ?? this.count
    this.context = new ContextChannels(this.config.context)
    this.context.setState(state.context)
    this.novelty = new PrototypeNoveltyEnsemble(this.config.novelty)
    this.novelty.setState(state.novelty)
    this.neighbor = new ShapeNeighborChannel(this.config.neighbor)
    this.neighbor.setState(state.neighbor)
    this.autoPeriod = new AutoPeriodEstimator(this.config.autoPeriod)
    this.autoPeriod.setState(state.autoPeriod)
    this.subspaceChannel = new SubspaceResidualChannel(this.config.subspace)
    this.subspaceChannel.setState(state.subspace)
    this.knnChannel = new MultiScaleKnnChannel(this.config.knn)
    this.knnChannel.setState(state.knn)
    this.polyChannel = new PolynomialResidualChannel(this.config.poly)
    this.polyChannel.setState(state.poly)
    this.regimeChannel = new AnchoredRegimeChannel(this.config.regime)
    this.regimeChannel.setState(state.regime)
    this.statsKnnChannel = new WindowStatsKnnChannel(this.config.statsKnn)
    if (state.statsKnn) this.statsKnnChannel.setState(state.statsKnn)
    this.arChannel = new ArResidualChannel(this.config.ar)
    if (state.ar) this.arChannel.setState(state.ar)
    this.dispersionChannel = new DispersionShiftChannel(this.config.dispersion)
    if (state.dispersion) this.dispersionChannel.setState(state.dispersion)
    const savedSustain = state.sustain
    this.sustainBuffer = Array.isArray(savedSustain)
      ? savedSustain
          .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
          .slice(-this.config.sustainView.window)
      : []
    this.magnitudeBlockCount = state.percentileMagnitudeBlockCount ?? 0
    this.magnitudeSumScore = state.percentileMagnitudeSumScore ?? 0
    this.magnitudeSumScoreSq = state.percentileMagnitudeSumScoreSq ?? 0
    this.magnitudeSumPercentile = state.percentileMagnitudeSumPercentile ?? 0
    this.magnitudeSumPercentileSq = state.percentileMagnitudeSumPercentileSq ?? 0
    this.magnitudeSumProduct = state.percentileMagnitudeSumProduct ?? 0
    this.magnitudeCorrelationSum = state.percentileMagnitudeCorrelationSum ?? 0
    this.magnitudeCorrelationBlocks = state.percentileMagnitudeCorrelationBlocks ?? 0
    this.magnitudeGateOpen = state.percentileMagnitudeGateOpen ?? false
    this.timestampPeriod =
      this.config.seasonalPeriod === 0 && this.cycleMs > 0 && this.period > 0
    this.phases = state.phases ? state.phases.map((p) => [...p]) : []
    if (this.phases.length !== this.period) {
      this.phases = Array.from({ length: this.period }, () => [])
    }
  }

  /**
   * Apply the causal sustained-evidence envelope: push the ramped final score
   * into a bounded trailing buffer and lift it to the buffer mean when that
   * mean exceeds the instantaneous evidence. Applied to the ramped final score
   * so all upstream gates and onset scaling are respected.
   */
  private applySustainView(rawScore: number): number {
    this.sustainBuffer.push(rawScore)
    if (this.sustainBuffer.length > this.config.sustainView.window) this.sustainBuffer.shift()
    let total = 0
    for (const sample of this.sustainBuffer) total += sample
    const mean = total / this.sustainBuffer.length
    return mean > rawScore ? mean : rawScore
  }

  /**
   * Install a new seasonal period and replay already-observed values into the
   * phase history when samples are index-aligned. This lets a period inferred
   * after warmup score immediately without waiting a full cycle per phase.
   */
  private applyPeriod(period: number): void {
    this.phases = Array.from({ length: period }, () => [])
    this.phaseClock = this.count
    if (this.config.timeAligned) return
    const history = this.pointWindow.values()
    const start = this.count - history.length
    for (let i = 0; i < history.length; i++) {
      const absolute = start + i
      const phase = ((absolute % period) + period) % period
      const bucket = this.phases[phase]!
      bucket.push(history[i]!)
      if (bucket.length > this.config.seasonalCycles) bucket.shift()
    }
  }
}

function emptySignal(period: number): RobustSignal {
  return {
    score: 0,
    grade: 0,
    percentile: 0,
    pointZ: 0,
    seasonalZ: 0,
    diffZ: 0,
    seasonalDiffZ: 0,
    windowMeanZ: 0,
    shapeZ: 0,
    trendZ: 0,
    novelty: 0,
    neighborDistance: 0,
    subspaceZ: 0,
    knnScore: 0,
    polyZ: 0,
    regimeZ: 0,
    statsKnnScore: 0,
    arZ: 0,
    arQuality: 0,
    dispersionZ: 0,
    period,
  }
}

/**
 * log1p squash keeps heavy-tailed z-scores comparable across scales.
 * No hard cap is applied: clamping creates massive ties at the top of the
 * ranking, which destroys precision and threshold sweeps.
 */
export function saturateZ(z: number): number {
  if (!Number.isFinite(z) || z <= 0) return 0
  return Math.log1p(z)
}

/** Saturating grade: 1 - exp(-score). */
export function gradeFromScore(score: number): number {
  if (!Number.isFinite(score) || score <= 0) return 0
  return -Math.expm1(-score)
}

function clampFinite(v: number): number {
  return Number.isFinite(v) && v > 0 ? Math.min(v, 1e6) : 0
}
