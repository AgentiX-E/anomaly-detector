/**
 * ForecastGuidedCalibrator — default calibration mode.
 *
 * Measures how far the actual value deviates from the prediction interval and
 * fuses that evidence with the detector confidence without ever exceeding the
 * [0, 1] confidence range:
 *
 *   residual = |value - predicted| / (intervalWidth / 2)
 *   evidence = 1 - exp(-residual / 3)
 *   jointConfidence = 1 - (1 - detectionConfidence) * (1 - 0.7 * evidence)
 *
 * When the forecast provides no interval, the residual is the absolute error
 * and evidence uses a scale-free relative error so that the no-interval case
 * does not inflate confidence unboundedly.
 *
 * @module calibrate/forecast-guided
 */

import type {
  ICalibrator,
  DetectionResult,
  ForecastResult,
  DataPoint,
  CalibrationResult,
  CalibrationMode,
} from '../types.js'

export interface ResidualEvaluation {
  predicted: number
  q10: number | null
  q90: number | null
  hasInterval: boolean
  residual: number
  intervalBreached: boolean
}

function finiteOrNull(value: number | undefined): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null
}

/** Compute the normalised residual shared by all calibrators. */
export function evaluateResidual(forecast: ForecastResult, point: DataPoint): ResidualEvaluation {
  const current = Number.isFinite(point.value) ? point.value : 0
  const predicted = finiteOrNull(forecast.predicted[0]) ?? current
  const q10 = finiteOrNull(forecast.q10[0])
  const q90 = finiteOrNull(forecast.q90[0])
  const hasInterval = q10 !== null && q90 !== null && q90 >= q10
  const spread = hasInterval ? q90 - q10 : 0

  let residual: number
  if (hasInterval && spread > 1e-10) {
    residual = Math.abs(current - predicted) / (spread / 2)
  } else {
    residual = Math.abs(current - predicted)
  }
  if (!Number.isFinite(residual)) residual = 1e6

  return {
    predicted,
    q10,
    q90,
    hasInterval,
    residual: Math.min(residual, 1e6),
    intervalBreached: q10 !== null && q90 !== null && (current < q10 || current > q90),
  }
}

/** Convert a residual into bounded anomaly evidence in [0, 1). */
export function residualEvidence(evaluation: ResidualEvaluation): number {
  const effective = evaluation.hasInterval
    ? evaluation.residual
    : evaluation.residual / Math.max(1, Math.abs(evaluation.predicted) * 0.05)
  return -Math.expm1(-Math.min(effective, 100) / 3)
}

export class ForecastGuidedCalibrator implements ICalibrator {
  readonly mode: CalibrationMode = 'forecast-guided'
  private hitRateTracker = new HitRateTracker()

  calibrate(detection: DetectionResult, forecast: ForecastResult, currentPoint: DataPoint): CalibrationResult {
    const evaluation = evaluateResidual(forecast, currentPoint)
    const evidence = residualEvidence(evaluation)
    const base = clamp(detection.confidence, 0, 1)
    // Probabilistic OR: independent channels cannot both miss.
    const jointConfidence = clamp(1 - (1 - base) * (1 - 0.7 * evidence), 0, 1)

    this.hitRateTracker.record(jointConfidence > 0.7, jointConfidence)

    return {
      mode: 'forecast-guided',
      residual: evaluation.residual,
      jointConfidence,
      intervalBreached: evaluation.intervalBreached,
    }
  }

  reset(): void {
    this.hitRateTracker.reset()
  }

  getCalibrationParams(): Record<string, number> {
    return { hitRate: this.hitRateTracker.getHitRate() }
  }

  setCalibrationParams(params: Record<string, number>): void {
    if (typeof params.hitRate === 'number') {
      this.hitRateTracker.reset(params.hitRate)
    }
  }
}

/** Rolling hit-rate tracker for calibration feedback. */
export class HitRateTracker {
  private history: boolean[] = []
  private readonly maxSize = 100

  constructor(initialRate?: number) {
    if (initialRate !== undefined) this.reset(initialRate)
  }

  record(isHit: boolean, _score: number): void {
    this.history.push(isHit)
    if (this.history.length > this.maxSize) this.history.shift()
  }

  getHitRate(): number {
    if (this.history.length === 0) return 0.5
    const hits = this.history.reduce((sum, hit) => sum + (hit ? 1 : 0), 0)
    return hits / this.history.length
  }

  reset(initialRate?: number): void {
    this.history = []
    if (initialRate !== undefined && Number.isFinite(initialRate)) {
      const rate = clamp(initialRate, 0, 1)
      // Seed with 100 deterministic outcomes representing the restored rate.
      const hits = Math.round(rate * this.maxSize)
      this.history = Array.from({ length: this.maxSize }, (_, i) => i < hits)
    }
  }
}

export function clamp(v: number, min: number, max: number): number {
  if (!Number.isFinite(v)) return min
  return Math.max(min, Math.min(max, v))
}
