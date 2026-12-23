/**
 * Factory — creates an IAnomalyDetector with default implementations.
 *
 * Architecture:
 *   IDetector    → TrcfDetector (RRCF + robust residual signals)
 *   IForecaster  → AnofoxForecaster / BrowserAnofoxForecaster (lazy)
 *   ICalibrator  → ForecastGuided | AnomalyGuided | JointConfidence
 *
 * All components are replaceable via DI through DetectorConfig.
 *
 * @module engine
 */

import { TrcfDetector } from './detect/trcf-detector.js'
import { ForecastGuidedCalibrator } from './calibrate/forecast-guided.js'
import { JointConfidenceCalibrator } from './calibrate/joint.js'
import { AnomalyGuidedCalibrator } from './calibrate/anomaly-guided.js'
import type {
  IAnomalyDetector,
  ICalibrator,
  IForecaster,
  DetectorConfig,
  AnalyzerState,
  AnalyzedPoint,
  DataPoint,
  DetectionResult,
  ForecastResult,
  CalibrationMode,
} from './types.js'

const WARMUP_POINTS = 32
const STATE_VERSION = 2

function validatePoint(point: DataPoint): void {
  if (!point || typeof point !== 'object') {
    throw new TypeError('DataPoint must be an object')
  }
  if (typeof point.value !== 'number' || !Number.isFinite(point.value)) {
    throw new RangeError('DataPoint.value must be a finite number')
  }
  if (typeof point.timestamp !== 'number' || !Number.isFinite(point.timestamp)) {
    throw new RangeError('DataPoint.timestamp must be a finite number')
  }
}

function sanitizeContext(context: DataPoint[]): DataPoint[] {
  if (!Array.isArray(context)) return []
  return context.filter(
    (p) => p && typeof p === 'object' && Number.isFinite(p.value) && Number.isFinite(p.timestamp)
  )
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const error = new Error('Analysis aborted')
    error.name = 'AbortError'
    throw error
  }
}

function createCalibrator(
  mode: CalibrationMode | undefined,
  weights?: { grade?: number; spread?: number; hitRate?: number; drift?: number },
  contaminationThreshold?: number
): ICalibrator {
  switch (mode) {
    case undefined:
    case 'forecast-guided':
      return new ForecastGuidedCalibrator()
    case 'joint':
      return new JointConfidenceCalibrator(weights)
    case 'anomaly-guided':
      return new AnomalyGuidedCalibrator({ contaminationThreshold })
    default:
      throw new RangeError(`Unknown calibration mode: ${String(mode)}`)
  }
}

/**
 * Create an anomaly detector with sensible defaults.
 *
 * @param config - Optional detector configuration (all fields optional)
 * @returns A fully configured IAnomalyDetector
 */
export function createDetector(config?: DetectorConfig): IAnomalyDetector {
  const deterministic = config?.deterministic === true
  const trcfConfig = config?.detector?.trcf
  const driftConfig = config?.detector?.drift
  const attributionConfig = config?.detector?.attribution
  const forecasterConfig = config?.forecaster

  if (trcfConfig?.robustConfig) {
    const weights = trcfConfig.robustConfig.weights
    if (weights) {
      for (const [name, value] of Object.entries(weights)) {
        if (value !== undefined && (!Number.isFinite(value) || value < 0)) {
          throw new RangeError(`Invalid robust weight: ${name}`)
        }
      }
    }
  }

  const detector = new TrcfDetector({
    windowSize: trcfConfig?.windowSize ?? 256,
    anomalyRate: trcfConfig?.anomalyRate ?? 0.005,
    numberOfTrees: trcfConfig?.numberOfTrees ?? 30,
    normalize: trcfConfig?.normalize ?? true,
    attributionEnabled: attributionConfig?.enabled ?? true,
    attributionContextSize: attributionConfig?.contextSize ?? 256,
    driftEnabled: driftConfig?.enabled ?? true,
    driftDetector: driftConfig?.detector ?? 'adwin',
    driftConfig: driftConfig?.config,
    robust: trcfConfig?.robust ?? true,
    robustConfig: trcfConfig?.robustConfig,
    envelope: trcfConfig?.envelope,
    surge: trcfConfig?.surge,
    pooledStatsKnn: trcfConfig?.pooledStatsKnn,
    anchoredStatsKnn: trcfConfig?.anchoredStatsKnn,
    fusion: trcfConfig?.fusion,
    deterministic,
    randomSeed: trcfConfig?.randomSeed ?? 42,
  })

  const hooks = config?.hooks
  if (forecasterConfig?.type === 'custom' && !forecasterConfig?.adapter) {
    throw new Error('forecaster.type "custom" requires forecaster.adapter')
  }
  const customForecaster = forecasterConfig?.adapter
  let cachedForecaster: IForecaster | null = null

  async function getForecaster(): Promise<IForecaster> {
    if (cachedForecaster) return cachedForecaster
    if (customForecaster) {
      cachedForecaster = customForecaster
      return cachedForecaster
    }
    const anofox = forecasterConfig?.anofox
    const selectorOptions = {
      forceModel: anofox?.forceModel,
      seasonalPeriod: anofox?.seasonalPeriod,
    }
    if (typeof window !== 'undefined' && typeof document !== 'undefined') {
      const { BrowserAnofoxForecaster } = await import('./forecast/browser-adapter.js')
      cachedForecaster = new BrowserAnofoxForecaster(anofox?.autoSelect ?? true, selectorOptions)
    } else {
      const { AnofoxForecaster } = await import('./forecast/anofox-adapter.js')
      cachedForecaster = new AnofoxForecaster(anofox?.autoSelect ?? true, selectorOptions)
    }
    return cachedForecaster
  }

  const calibrator = createCalibrator(
    config?.calibrator?.mode,
    config?.calibrator?.jointWeights,
    config?.calibrator?.contaminationThreshold
  )

  function notifyError(error: unknown, context: Record<string, unknown>): void {
    if (!hooks?.onError) return
    try {
      hooks.onError(error instanceof Error ? error : new Error(String(error)), context)
    } catch {
      // Observability hooks must never mask the original error.
    }
  }

  return {
    async analyze(
      point: DataPoint,
      context: DataPoint[],
      opts?: { signal?: AbortSignal; includeTimestamps?: boolean }
    ): Promise<AnalyzedPoint> {
      const t0 = Date.now()
      let stage = 'validate'
      try {
        validatePoint(point)
        throwIfAborted(opts?.signal)
        const safeContext = sanitizeContext(context)
        const originalContext = Array.isArray(context) ? context : []

        stage = 'detect'
        const detectionResult: DetectionResult = detector.detect(point, originalContext)
        throwIfAborted(opts?.signal)
        const t1 = Date.now()

        stage = 'forecast'
        let forecastResult: ForecastResult
        if (safeContext.length >= 2) {
          const horizon = Math.max(1, Math.min(32, Math.floor(safeContext.length / 4)))
          const forecaster = await getForecaster()
          throwIfAborted(opts?.signal)
          forecastResult = await forecaster.forecast(safeContext, horizon)
          throwIfAborted(opts?.signal)
        } else {
          forecastResult = {
            predicted: [point.value],
            q10: [],
            q90: [],
            horizon: 0,
            modelName: 'none',
            predictedAt: Date.now(),
          }
        }
        const t2 = Date.now()

        stage = 'calibrate'
        const calibration = calibrator.calibrate(detectionResult, forecastResult, point)
        const t3 = Date.now()

        const result: AnalyzedPoint = {
          isAnomaly: detectionResult.isAnomaly,
          grade: detectionResult.grade,
          score: detectionResult.score,
          scorePercentile: detectionResult.percentile,
          threshold: detectionResult.threshold,
          detectionConfidence: detectionResult.confidence,
          attribution: detectionResult.attribution,
          driftDetected: detectionResult.driftDetected,
          driftDetails: detectionResult.driftDetails,
          predicted: forecastResult.predicted,
          q10: forecastResult.q10,
          q90: forecastResult.q90,
          horizon: forecastResult.horizon,
          jointConfidence: calibration.jointConfidence,
          residual: calibration.residual,
          intervalBreached: calibration.intervalBreached,
          calibrationMode: calibration.mode,
          analyzedAt:
            opts?.includeTimestamps === false
              ? 0
              : deterministic
                ? point.timestamp
                : Date.now(),
          forecasterUsed: forecastResult.modelName,
          metadata: { ...(point.metadata ?? {}) },
        }

        try {
          hooks?.onAnalyze?.({
            input: { point, contextLength: originalContext.length },
            output: result,
            duration: {
              detect: t1 - t0,
              forecast: t2 - t1,
              calibrate: t3 - t2,
              total: Date.now() - t0,
            },
            forecasterUsed: result.forecasterUsed,
          })
          if (result.isAnomaly) hooks?.onAnomaly?.(result)
          if (result.driftDetected && result.driftDetails) hooks?.onDrift?.(result.driftDetails)
        } catch (hookError) {
          notifyError(hookError, { stage: 'hook', point, contextLength: originalContext.length })
        }

        return result
      } catch (error) {
        notifyError(error, { stage, point, contextLength: Array.isArray(context) ? context.length : 0 })
        throw error
      }
    },

    detect(point: DataPoint, context: DataPoint[]): DetectionResult {
      validatePoint(point)
      return detector.detect(point, sanitizeContext(context))
    },

    async forecast(context: DataPoint[], horizon: number): Promise<ForecastResult> {
      const safeContext = sanitizeContext(context)
      if (safeContext.length < 2) {
        throw new RangeError('Forecast requires at least 2 finite context points')
      }
      if (!Number.isInteger(horizon) || horizon < 1) {
        throw new RangeError('Forecast horizon must be an integer >= 1')
      }
      const forecaster = await getForecaster()
      const forecast = await forecaster.forecast(safeContext, horizon)
      if (!deterministic) return forecast
      return { ...forecast, predictedAt: safeContext[safeContext.length - 1]!.timestamp }
    },

    async warmup(): Promise<number> {
      const t0 = Date.now()
      const points: DataPoint[] = Array.from({ length: WARMUP_POINTS }, (_, i) => ({
        value: 50 + Math.sin(i / 4) * 5,
        timestamp: t0 - (WARMUP_POINTS - i) * 60_000,
      }))
      detector.detect(points[WARMUP_POINTS - 1]!, points.slice(0, -1))
      const forecaster = await getForecaster()
      await forecaster.forecast(points, 4)
      const duration = Date.now() - t0
      try {
        hooks?.onWasmReady?.(duration)
      } catch (hookError) {
        notifyError(hookError, { stage: 'warmup-hook' })
      }
      return duration
    },

    reset(): void {
      detector.reset()
      calibrator.reset?.()
    },

    getState(): AnalyzerState {
      return {
        version: STATE_VERSION,
        createdAt: Date.now(),
        detectorState: detector.getState(),
        calibrationParams: calibrator.getCalibrationParams?.() ?? {},
      }
    },

    setState(state: AnalyzerState): void {
      if (!state || typeof state !== 'object') {
        throw new TypeError('AnalyzerState must be an object')
      }
      if (!Number.isInteger(state.version) || state.version < 1 || state.version > STATE_VERSION) {
        throw new Error(`Unsupported analyzer state version: ${String(state.version)}`)
      }
      if (!(state.detectorState instanceof Uint8Array)) {
        throw new TypeError('AnalyzerState.detectorState must be a Uint8Array')
      }
      detector.setState(state.detectorState)
      if (state.calibrationParams && typeof state.calibrationParams === 'object') {
        calibrator.setCalibrationParams?.(state.calibrationParams)
      }
    },
  }
}
