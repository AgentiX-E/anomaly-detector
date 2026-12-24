export { TimesfmWebAdapter } from './adapter.js'
export type {
  TimesfmWebConfig,
  TimesfmModelLike,
  TimesfmForecastOutputLike,
  TimesfmWebExecutionProvider,
  TimesfmModelFamily,
  ChronosModelLike,
} from './adapter.js'
export type { DataPoint, ForecastResult, ForecasterType, IForecaster } from './adapter.js'

export { createDetector } from '@agentix-e/anomaly-detector-core'
export type {
  AnalyzedPoint,
  DetectionResult,
  CalibrationResult,
  DimensionAttribution,
  DriftInfo,
  DetectorConfig,
  IAnomalyDetector,
} from '@agentix-e/anomaly-detector-core'

import { createDetector } from '@agentix-e/anomaly-detector-core'
import { TimesfmWebAdapter } from './adapter.js'
import type { IAnomalyDetector, DetectorConfig } from '@agentix-e/anomaly-detector-core'

/**
 * Create a browser anomaly detector. When `forecaster.type` is `"timesfm"`,
 * the Web TimesFM adapter is wired through the official `forecaster.adapter`
 * dependency-injection point.
 */
export function createWebDetector(config?: DetectorConfig): IAnomalyDetector {
  if (config?.forecaster?.type === 'timesfm') {
    const adapter = config.forecaster.adapter ?? new TimesfmWebAdapter(config.forecaster.timesfm as import('./adapter.js').TimesfmWebConfig)
    return createDetector({
      ...config,
      forecaster: { ...config.forecaster, adapter },
    })
  }
  return createDetector(config)
}
