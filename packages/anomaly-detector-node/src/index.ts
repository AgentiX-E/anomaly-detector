export { createDetector } from '@agentix-e/anomaly-detector-core'
export { TimesfmNodeAdapter } from './adapter.js'
export type {
  TimesfmConfig,
  TimesfmModelLike,
  TimesfmForecastOutputLike,
  TimesfmNodeExecutionProvider,
  TimesfmModelFamily,
  ChronosModelLike,
} from './adapter.js'
export type * from '@agentix-e/anomaly-detector-core'

import { createDetector } from '@agentix-e/anomaly-detector-core'
import { TimesfmNodeAdapter } from './adapter.js'
import type { IAnomalyDetector, DetectorConfig } from '@agentix-e/anomaly-detector-core'

/**
 * Create a Node.js anomaly detector. When `forecaster.type` is `"timesfm"`,
 * the TimesFM adapter is wired into the core detector via the official
 * `forecaster.adapter` dependency-injection point.
 */
export function createNodeDetector(config?: DetectorConfig): IAnomalyDetector {
  if (config?.forecaster?.type === 'timesfm') {
    const adapter = config.forecaster.adapter ?? new TimesfmNodeAdapter(config.forecaster.timesfm as import('./adapter.js').TimesfmConfig)
    return createDetector({
      ...config,
      forecaster: { ...config.forecaster, adapter },
    })
  }
  return createDetector(config)
}
