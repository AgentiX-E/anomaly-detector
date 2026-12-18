/**
 * AnomalyGuidedCalibrator — marks contamination windows and penalises confidence.
 *
 * When `contaminationThreshold` consecutive anomalies are observed, the window
 * is marked as contaminated (the forecast baseline may be polluted). While
 * contaminated, confidence is discounted by 30%. A single normal observation
 * clears the contamination state.
 *
 * @module calibrate/anomaly-guided
 */

import type {
  ICalibrator,
  DetectionResult,
  ForecastResult,
  DataPoint,
  CalibrationResult,
  CalibrationMode,
} from '../types.js'
import { clamp, evaluateResidual } from './forecast-guided.js'

export interface AnomalyGuidedOptions {
  /** Consecutive anomalies required to mark the window contaminated (default 3). */
  contaminationThreshold?: number
}

export class AnomalyGuidedCalibrator implements ICalibrator {
  readonly mode: CalibrationMode = 'anomaly-guided'
  private contaminated = false
  private consecutiveAnomalies = 0
  private readonly threshold: number

  constructor(options?: AnomalyGuidedOptions) {
    const threshold = options?.contaminationThreshold ?? 3
    if (!Number.isInteger(threshold) || threshold < 1) {
      throw new RangeError('contaminationThreshold must be an integer >= 1')
    }
    this.threshold = threshold
  }

  calibrate(detection: DetectionResult, forecast: ForecastResult, currentPoint: DataPoint): CalibrationResult {
    const evaluation = evaluateResidual(forecast, currentPoint)

    if (detection.isAnomaly) {
      this.consecutiveAnomalies++
    } else {
      this.consecutiveAnomalies = 0
      this.contaminated = false
    }

    if (this.consecutiveAnomalies >= this.threshold) {
      this.contaminated = true
    }

    const contaminationPenalty = this.contaminated ? 0.3 : 0
    const jointConfidence = clamp(detection.confidence - contaminationPenalty, 0, 1)

    return {
      mode: 'anomaly-guided',
      residual: evaluation.residual,
      jointConfidence,
      intervalBreached: evaluation.intervalBreached,
      isContaminated: this.contaminated,
    }
  }

  reset(): void {
    this.contaminated = false
    this.consecutiveAnomalies = 0
  }

  getCalibrationParams(): Record<string, number> {
    return { consecutiveAnomalies: this.consecutiveAnomalies, contaminated: this.contaminated ? 1 : 0 }
  }

  setCalibrationParams(params: Record<string, number>): void {
    if (typeof params.consecutiveAnomalies === 'number') {
      this.consecutiveAnomalies = Math.max(0, Math.floor(params.consecutiveAnomalies))
    }
    if (typeof params.contaminated === 'number') {
      this.contaminated = params.contaminated > 0
    }
  }
}
