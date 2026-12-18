/**
 * JointConfidenceCalibrator — weighted evidence fusion.
 *
 * jointConfidence = w_grade * grade
 *                 + w_spread * residualEvidence
 *                 + w_hitRate * hitRate
 *                 + w_drift * (driftDetected ? -1 : 0)
 *
 * All components are bounded in [0, 1] (drift is a penalty) and the result is
 * clamped to [0, 1]. Unlike the previous implementation, a narrow forecast
 * interval no longer raises confidence on its own; only actual residual
 * evidence contributes.
 *
 * @module calibrate/joint
 */

import type {
  ICalibrator,
  DetectionResult,
  ForecastResult,
  DataPoint,
  CalibrationResult,
  CalibrationMode,
} from '../types.js'
import { HitRateTracker, clamp, evaluateResidual, residualEvidence } from './forecast-guided.js'

export interface JointWeights { grade: number; spread: number; hitRate: number; drift: number }

const DEFAULT_WEIGHTS: JointWeights = { grade: 0.4, spread: 0.3, hitRate: 0.2, drift: 0.1 }

export class JointConfidenceCalibrator implements ICalibrator {
  readonly mode: CalibrationMode = 'joint'
  private weights: JointWeights
  private hitTracker = new HitRateTracker()

  constructor(weights?: Partial<JointWeights>) {
    this.weights = { ...DEFAULT_WEIGHTS, ...weights }
    for (const key of Object.keys(this.weights) as (keyof JointWeights)[]) {
      const value = this.weights[key]
      if (!Number.isFinite(value) || value < 0) {
        throw new RangeError(`Invalid joint weight: ${key}`)
      }
    }
  }

  calibrate(detection: DetectionResult, forecast: ForecastResult, currentPoint: DataPoint): CalibrationResult {
    const evaluation = evaluateResidual(forecast, currentPoint)
    const evidence = residualEvidence(evaluation)
    const grade = clamp(detection.grade, 0, 1)
    const hitRate = this.hitTracker.getHitRate()
    const driftPenalty = detection.driftDetected ? -1 : 0

    const joint =
      this.weights.grade * grade +
      this.weights.spread * evidence +
      this.weights.hitRate * hitRate +
      this.weights.drift * driftPenalty

    const jointConfidence = clamp(joint, 0, 1)
    this.hitTracker.record(jointConfidence > 0.7, jointConfidence)

    return {
      mode: 'joint',
      residual: evaluation.residual,
      jointConfidence,
      intervalBreached: evaluation.intervalBreached,
    }
  }

  reset(): void {
    this.hitTracker.reset()
  }

  getCalibrationParams(): Record<string, number> {
    return { hitRate: this.hitTracker.getHitRate() }
  }

  setCalibrationParams(params: Record<string, number>): void {
    if (typeof params.hitRate === 'number') this.hitTracker.reset(params.hitRate)
  }
}
