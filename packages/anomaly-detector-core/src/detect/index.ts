/**
 * Detect module — anomaly detection, attribution, and drift.
 *
 * @module detect
 */

export { TrcfDetector } from './trcf-detector.js'
export type { TrcfDetectorConfig } from './trcf-detector.js'
export {
  DEFAULT_MULTIVARIATE_FUSION_CONFIG,
  normalizeMultivariateFusionConfig,
  fuseMultivariateBaseScore,
} from './multivariate-fusion.js'
export type {
  MultivariateFusionConfig,
  MultivariateFusionConfigInput,
} from './multivariate-fusion.js'
export { DimensionAttributor } from './attribution.js'
export { DimensionReliability, BINARY_CHATTER_TAU } from './reliability.js'
export type { DimensionReliabilityState } from './reliability.js'
export { DriftDetector, computeKs } from './drift.js'
export type { DriftUpdateResult, DriftConfig, DriftState } from './drift.js'
export { RobustResidualDetector, RollingWindow, ROBUST_SCALE_FLOOR_RATIO, inferSeasonalPeriod } from './robust.js'
export {
  normalizeCappedViewConfig,
  DEFAULT_CAPPED_VIEW_CONFIG,
  normalizeKnnViewConfig,
  DEFAULT_KNN_VIEW_CONFIG,
  normalizePolyViewConfig,
  DEFAULT_POLY_VIEW_CONFIG,
  normalizeRegimeViewConfig,
  DEFAULT_REGIME_VIEW_CONFIG,
  normalizeSustainViewConfig,
  DEFAULT_SUSTAIN_VIEW_CONFIG,
  normalizeNoveltyViewConfig,
  DEFAULT_NOVELTY_VIEW_CONFIG,
  normalizeStatsKnnViewConfig,
  DEFAULT_STATS_KNN_VIEW_CONFIG,
} from './robust.js'
export type {
  ArResidualConfig,
  ArResidualConfigInput,
  ArViewConfig,
  ArViewConfigInput,
  ArResidualSignal,
  ArResidualState,
} from './ar.js'
export {
  ArResidualChannel,
  normalizeArConfig,
  normalizeArViewConfig,
  DEFAULT_AR_CONFIG,
  DEFAULT_AR_VIEW_CONFIG,
} from './ar.js'
export type {
  CappedViewConfig,
  CappedViewConfigInput,
  KnnViewConfig,
  KnnViewConfigInput,
  PolyViewConfig,
  PolyViewConfigInput,
  RegimeViewConfig,
  RegimeViewConfigInput,
  SustainViewConfig,
  SustainViewConfigInput,
  NoveltyViewConfig,
  NoveltyViewConfigInput,
  StatsKnnViewConfig,
  StatsKnnViewConfigInput,
  RobustConfig,
  RobustWeights,
  RobustSignal,
} from './robust.js'
export { ContextChannels, normalizeContextConfig } from './context.js'
export type { ContextConfig, ContextConfigInput, ContextSignal, ContextState } from './context.js'
export {
  ShapeNeighborChannel,
  normalizeNeighborConfig,
} from './neighbor.js'
export type { NeighborConfig, NeighborConfigInput, NeighborState } from './neighbor.js'
export {
  MultiScaleKnnChannel,
  normalizeKnnConfig,
  DEFAULT_KNN_CONFIG,
} from './knn.js'
export type { KnnConfig, KnnConfigInput, KnnScaleConfig, KnnState } from './knn.js'
export {
  PolynomialResidualChannel,
  normalizePolyConfig,
  DEFAULT_POLY_CONFIG,
} from './poly.js'
export type {
  PolyResidualConfig,
  PolyResidualConfigInput,
  PolyState,
} from './poly.js'
export {
  AnchoredRegimeChannel,
  normalizeRegimeConfig,
  DEFAULT_REGIME_CONFIG,
} from './regime.js'
export type {
  RegimeShiftConfig,
  RegimeShiftConfigInput,
  RegimeShiftState,
} from './regime.js'
export {
  DispersionShiftChannel,
  normalizeDispersionConfig,
  DEFAULT_DISPERSION_CONFIG,
} from './dispersion.js'
export type {
  DispersionShiftConfig,
  DispersionShiftConfigInput,
  DispersionShiftState,
} from './dispersion.js'
export {
  MultivariateEnvelopeChannel,
  normalizeEnvelopeConfig,
  DEFAULT_ENVELOPE_CONFIG,
} from './envelope.js'
export {
  MultivariateSurgeChannel,
  normalizeSurgeConfig,
  DEFAULT_SURGE_CONFIG,
} from './surge.js'
export type {
  MultivariateSurgeConfig,
  MultivariateSurgeConfigInput,
  SurgeDimensionState,
  MultivariateSurgeState,
  SurgeEvidence,
} from './surge.js'
export type {
  EnvelopeConfig,
  EnvelopeConfigInput,
  EnvelopeState,
  EnvelopeUpdate,
} from './envelope.js'
export {
  AutoPeriodEstimator,
  normalizeAutoPeriodConfig,
} from './period.js'
export type {
  AutoPeriodConfig,
  AutoPeriodConfigInput,
  AutoPeriodState,
} from './period.js'
export {
  SubspaceResidualChannel,
  normalizeSubspaceConfig,
  symmetricEigen,
} from './subspace.js'
export type { SubspaceConfig, SubspaceConfigInput, SubspaceState } from './subspace.js'
export {
  PrototypeNoveltyChannel,
  PrototypeNoveltyEnsemble,
  normalizeNoveltyConfig,
  normalizeNoveltyEnsembleConfig,
} from './novelty.js'
export {
  WindowStatsKnnChannel,
  normalizeWindowStatsKnnConfig,
  DEFAULT_WINDOW_STATS_KNN_CONFIG,
} from './window-stats-knn.js'
export type {
  WindowStatsKnnConfig,
  WindowStatsKnnConfigInput,
  WindowStatsKnnScaleConfig,
  WindowStatsKnnScaleState,
  WindowStatsKnnState,
} from './window-stats-knn.js'
export {
  AnchoredWindowStatsKnnChannel,
  normalizeAnchoredWindowStatsKnnConfig,
  DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG,
} from './anchored-window-stats-knn.js'
export type {
  AnchoredWindowStatsKnnConfig,
  AnchoredWindowStatsKnnConfigInput,
  AnchoredWindowStatsKnnScaleConfig,
  AnchoredWindowStatsKnnScaleState,
  AnchoredWindowStatsKnnState,
} from './anchored-window-stats-knn.js'
export {
  PooledWindowStatsKnnChannel,
  normalizePooledWindowStatsKnnConfig,
  DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG,
} from './pooled-window-stats-knn.js'
export type {
  PooledWindowStatsKnnConfig,
  PooledWindowStatsKnnConfigInput,
  PooledWindowStatsKnnScaleConfig,
  PooledWindowStatsKnnScaleState,
  PooledWindowStatsKnnState,
} from './pooled-window-stats-knn.js'
export type {
  NoveltyConfig,
  NoveltyConfigInput,
  NoveltyEnsembleConfig,
  NoveltyEnsembleConfigInput,
  NoveltyEnsembleState,
  NoveltyScaleConfig,
  NoveltyState,
} from './novelty.js'

export {
  SeededAnomalyDetector,
  type SeededDetectorConfig,
} from './deterministic-forest.js'
