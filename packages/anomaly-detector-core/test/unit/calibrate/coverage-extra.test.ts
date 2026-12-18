/**
 * Remaining coverage for calibrators: validation, parameter persistence, helpers.
 */
import { describe, it, expect } from 'vitest'
import {
  ForecastGuidedCalibrator,
  HitRateTracker,
  evaluateResidual,
  residualEvidence,
  clamp,
} from '../../../src/calibrate/forecast-guided.js'
import { AnomalyGuidedCalibrator } from '../../../src/calibrate/anomaly-guided.js'
import { JointConfidenceCalibrator } from '../../../src/calibrate/joint.js'
import type { DetectionResult, ForecastResult } from '../../../src/types.js'

function forecast(overrides: Partial<ForecastResult> = {}): ForecastResult {
  return {
    predicted: [50],
    q10: [45],
    q90: [55],
    horizon: 1,
    modelName: 'test',
    predictedAt: 1,
    ...overrides,
  }
}

function detection(overrides: Partial<DetectionResult> = {}): DetectionResult {
  return {
    isAnomaly: false,
    grade: 0,
    score: 0,
    threshold: 0.8,
    confidence: 0.5,
    attribution: [],
    driftDetected: false,
    detectedAt: 1,
    ...overrides,
  }
}

describe('AnomalyGuidedCalibrator — validation and state', () => {
  it('validates contaminationThreshold', () => {
    expect(() => new AnomalyGuidedCalibrator({ contaminationThreshold: 0 })).toThrow(RangeError)
    expect(() => new AnomalyGuidedCalibrator({ contaminationThreshold: 1.5 })).toThrow(RangeError)
  })

  it('exports, restores and resets calibration parameters', () => {
    const cal = new AnomalyGuidedCalibrator({ contaminationThreshold: 2 })
    const anomaly = detection({ isAnomaly: true, confidence: 0.9 })
    cal.calibrate(anomaly, forecast(), { value: 50, timestamp: 1 })
    cal.calibrate(anomaly, forecast(), { value: 50, timestamp: 2 })
    const params = cal.getCalibrationParams()
    expect(params).toEqual({ consecutiveAnomalies: 2, contaminated: 1 })

    const restored = new AnomalyGuidedCalibrator({ contaminationThreshold: 5 })
    restored.setCalibrationParams(params)
    expect(restored.getCalibrationParams()).toEqual({ consecutiveAnomalies: 2, contaminated: 1 })
    restored.setCalibrationParams({ consecutiveAnomalies: -3, contaminated: 0 })
    expect(restored.getCalibrationParams()).toEqual({ consecutiveAnomalies: 0, contaminated: 0 })
    restored.setCalibrationParams({})
    expect(restored.getCalibrationParams().contaminated).toBe(0)
    cal.reset()
    expect(cal.getCalibrationParams()).toEqual({ consecutiveAnomalies: 0, contaminated: 0 })
  })
})

describe('ForecastGuidedCalibrator and shared helpers', () => {
  it('handles missing intervals, missing predictions and boundary residuals', () => {
    const noPrediction = evaluateResidual(forecast({ predicted: [], q10: [], q90: [] }), { value: 10, timestamp: 1 })
    expect(noPrediction.predicted).toBe(10)
    expect(noPrediction.residual).toBe(0)
    const noInterval = evaluateResidual(forecast({ predicted: [5], q10: [], q90: [] }), { value: 10, timestamp: 1 })
    expect(noInterval.hasInterval).toBe(false)
    expect(noInterval.residual).toBe(5)

    const inverted = evaluateResidual(forecast({ q10: [60], q90: [40] }), { value: 50, timestamp: 1 })
    expect(inverted.hasInterval).toBe(false)
    expect(residualEvidence(noInterval)).toBeGreaterThan(0)
    expect(residualEvidence(inverted)).toBeGreaterThanOrEqual(0)

    const zeroSpread = evaluateResidual(forecast({ q10: [50], q90: [50] }), { value: 60, timestamp: 1 })
    expect(zeroSpread.hasInterval).toBe(true)
    expect(zeroSpread.residual).toBe(10)

    const nanValue = evaluateResidual(forecast(), { value: Number.NaN, timestamp: 1 })
    expect(Number.isFinite(nanValue.residual)).toBe(true)
    const overflow = evaluateResidual(
      forecast({ predicted: [Number.MAX_VALUE], q10: [], q90: [] }),
      { value: -Number.MAX_VALUE, timestamp: 1 }
    )
    expect(overflow.residual).toBe(1e6)
    expect(evaluateResidual(forecast({ predicted: [Number.NaN] }), { value: 5, timestamp: 1 }).predicted).toBe(5)
    expect(evaluateResidual(forecast({ q10: [Number.NaN], q90: [5] }), { value: 5, timestamp: 1 }).q10).toBeNull()
  })

  it('tracks hit rate across a bounded history and seeds from parameters', () => {
    const tracker = new HitRateTracker(0.8)
    expect(tracker.getHitRate()).toBeCloseTo(0.8, 5)
    for (let i = 0; i < 120; i++) tracker.record(i % 2 === 0, i)
    expect(tracker.getHitRate()).toBeCloseTo(0.5, 5)
    tracker.reset(Number.NaN)
    expect(tracker.getHitRate()).toBe(0.5)
    expect(clamp(Number.NaN, 0, 1)).toBe(0)
    expect(clamp(2, 0, 1)).toBe(1)

    const cal = new ForecastGuidedCalibrator()
    cal.setCalibrationParams({ hitRate: 0.9 })
    expect(cal.getCalibrationParams().hitRate).toBeCloseTo(0.9, 5)
    cal.setCalibrationParams({})
    expect(cal.getCalibrationParams().hitRate).toBeCloseTo(0.9, 5)
    cal.reset()
    expect(cal.getCalibrationParams().hitRate).toBe(0.5)
  })
})

describe('JointConfidenceCalibrator — validation and state', () => {
  it('rejects invalid weights and persists parameters', () => {
    expect(() => new JointConfidenceCalibrator({ grade: -1 })).toThrow(RangeError)
    expect(() => new JointConfidenceCalibrator({ spread: Number.NaN })).toThrow(RangeError)
    const cal = new JointConfidenceCalibrator()
    cal.setCalibrationParams({ hitRate: 0.7 })
    expect(cal.getCalibrationParams()).toEqual({ hitRate: 0.7 })
    cal.setCalibrationParams({})
    expect(cal.getCalibrationParams()).toEqual({ hitRate: 0.7 })
    cal.reset()
    expect(cal.getCalibrationParams().hitRate).toBe(0.5)
    const r = cal.calibrate(detection({ driftDetected: true }), forecast(), { value: 500, timestamp: 1 })
    expect(r.intervalBreached).toBe(true)
  })
})
