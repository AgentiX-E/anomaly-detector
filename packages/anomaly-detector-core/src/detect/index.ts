/**
 * Detect module — anomaly detection, attribution, and drift.
 *
 * @module detect
 */

export { TrcfDetector } from './trcf-detector.js'
export type { TrcfDetectorConfig } from './trcf-detector.js'
export { DimensionAttributor } from './attribution.js'
export { DriftDetector, computeKs } from './drift.js'
export type { DriftUpdateResult, DriftConfig, DriftState } from './drift.js'
export { RobustResidualDetector, RollingWindow, inferSeasonalPeriod } from './robust.js'
export type { RobustConfig, RobustWeights, RobustSignal } from './robust.js'
