/**
 * TrcfDetector — streaming anomaly detector combining Random Cut Forest with
 * robust seasonal/point residual signals.
 *
 * The RRCF component (@beshu-tech/trcf-ts) provides multivariate correlation
 * detection; the robust residual detector adds contextual and seasonal
 * sensitivity with causal, distribution-free statistics. Attribution for
 * multivariate points is computed without mutating detector state.
 *
 * @module detect/trcf-detector
 */

import {
  createTimeSeriesDetector,
  createMultiVariateDetector,
} from '@beshu-tech/trcf-ts'
import type { AnomalyDetector } from '@beshu-tech/trcf-ts'
import { SeededAnomalyDetector } from './deterministic-forest.js'
import type {
  DataPoint,
  DetectionResult,
  DimensionAttribution,
  IDetector,
} from '../types.js'
import { DimensionAttributor, contextDisplacementEvidence } from './attribution.js'
import { DriftDetector, type DriftConfig } from './drift.js'
import {
  RollingWindow,
  RobustResidualDetector,
  gradeFromScore,
  saturateZ,
  type RobustConfigInput,
  type RobustSignal,
} from './robust.js'
import {
  MultivariateEnvelopeChannel,
  type EnvelopeConfigInput,
  type EnvelopeState,
} from './envelope.js'
import { DimensionReliability, type DimensionReliabilityState } from './reliability.js'
import {
  MultivariateSurgeChannel,
  type MultivariateSurgeState,
  type MultivariateSurgeConfigInput,
} from './surge.js'
import {
  PooledWindowStatsKnnChannel,
  type PooledWindowStatsKnnConfigInput,
  type PooledWindowStatsKnnState,
} from './pooled-window-stats-knn.js'
import {
  AnchoredWindowStatsKnnChannel,
  type AnchoredWindowStatsKnnConfigInput,
  type AnchoredWindowStatsKnnState,
} from './anchored-window-stats-knn.js'
import {
  fuseMultivariateBaseScore,
  normalizeMultivariateFusionConfig,
  type MultivariateFusionConfig,
  type MultivariateFusionConfigInput,
} from './multivariate-fusion.js'

export interface TrcfDetectorConfig {
  windowSize: number
  anomalyRate: number
  numberOfTrees: number
  normalize: boolean
  attributionEnabled: boolean
  /**
   * Number of recent multivariate points retained as the causal attribution
   * context for leave-one-out dimension means (integer >= 1, default 256).
   */
  attributionContextSize: number
  driftEnabled: boolean
  driftDetector: 'adwin' | 'kswin'
  driftConfig?: Partial<DriftConfig>
  /** Enable the robust seasonal/point residual signals (default true). */
  robust: boolean
  /** Robust detector tuning. */
  robustConfig?: RobustConfigInput
  /** Cross-channel warmup-envelope fusion tuning for multivariate points. */
  envelope?: EnvelopeConfigInput
  /** Cross-channel causal surge-evidence tuning for multivariate points. */
  surge?: MultivariateSurgeConfigInput
  /** Causal pooled window-statistics kNN evidence for multivariate points. */
  pooledStatsKnn?: PooledWindowStatsKnnConfigInput
  /** Causal anchored window-statistics kNN evidence for multivariate points. */
  anchoredStatsKnn?: AnchoredWindowStatsKnnConfigInput
  /** Per-timestamp max/mean dimension-score fusion tuning. */
  fusion?: MultivariateFusionConfigInput
  /**
   * Deterministic mode (default false). Seeds the Random Cut Forest with
   * `randomSeed` and derives emitted `detectedAt` timestamps from the input
   * point timestamp instead of `Date.now()`, so identical streams produce
   * identical detection results across processes.
   */
  deterministic: boolean
  /**
   * Positive integer seed shared by the threshold predictor and the Random
   * Cut Forest when `deterministic` is true (default 42).
   */
  randomSeed: number
}

const DEFAULT_CONFIG: TrcfDetectorConfig = {
  windowSize: 256,
  anomalyRate: 0.005,
  numberOfTrees: 30,
  normalize: true,
  attributionEnabled: true,
  attributionContextSize: 256,
  driftEnabled: true,
  driftDetector: 'adwin',
  robust: true,
  deterministic: false,
  randomSeed: 42,
}

interface SerializedState {
  version?: number
  config: Partial<TrcfDetectorConfig>
  isMultivariate?: boolean
  dimensionNames?: string[]
  trcfState?: unknown
  driftState?: unknown
  robustState?: unknown
  robustStates?: Record<string, unknown>
  reliabilityStates?: Record<string, DimensionReliabilityState> | null
  envelopeState?: Partial<EnvelopeState> | null
  surgeState?: Partial<MultivariateSurgeState> | null
  pooledStatsKnnState?: Partial<PooledWindowStatsKnnState> | null
  anchoredStatsKnnState?: Partial<AnchoredWindowStatsKnnState> | null
  scoreHistory?: number[]
  lastProcessedTimestamp?: number | null
  /** Bounded multivariate attribution context (most recent points last). */
  recentDimensionPoints?: DataPoint[]
}

function validateConfig(config: TrcfDetectorConfig): void {
  if (!Number.isInteger(config.windowSize) || config.windowSize < 4) {
    throw new RangeError('windowSize must be an integer >= 4')
  }
  if (!Number.isFinite(config.anomalyRate) || config.anomalyRate <= 0 || config.anomalyRate >= 1) {
    throw new RangeError('anomalyRate must be in (0, 1)')
  }
  if (!Number.isInteger(config.numberOfTrees) || config.numberOfTrees < 1) {
    throw new RangeError('numberOfTrees must be a positive integer')
  }
  if (config.driftDetector !== 'adwin' && config.driftDetector !== 'kswin') {
    throw new RangeError('driftDetector must be "adwin" or "kswin"')
  }
  if (!Number.isInteger(config.attributionContextSize) || config.attributionContextSize < 1) {
    throw new RangeError('attributionContextSize must be a positive integer')
  }
  if (!Number.isInteger(config.randomSeed) || config.randomSeed < 1) {
    throw new RangeError('randomSeed must be a positive integer')
  }
}

export class TrcfDetector implements IDetector {
  private detector: Pick<AnomalyDetector, 'detect' | 'getState'>
  private config: TrcfDetectorConfig
  private attributor: DimensionAttributor | null
  private driftDetector: DriftDetector | null
  private dimensionNames: string[] = []
  private isMultivariate = false
  private robustDetector: RobustResidualDetector
  private robustByDimension = new Map<string, RobustResidualDetector>()
  private reliabilityByDimension = new Map<string, DimensionReliability>()
  private envelopeFusion: MultivariateEnvelopeChannel
  private surgeFusion: MultivariateSurgeChannel
  private pooledStatsKnn: PooledWindowStatsKnnChannel
  private anchoredStatsKnn: AnchoredWindowStatsKnnChannel
  private fusion: MultivariateFusionConfig
  private scoreHistory = new RollingWindow(512)
  private lastProcessedTimestamp: number | null = null
  private recentDimensionPoints: DataPoint[] = []

  constructor(config?: Partial<TrcfDetectorConfig>) {
    this.config = { ...DEFAULT_CONFIG, ...config }
    validateConfig(this.config)
    this.detector = this.createDetector()
    this.attributor = this.config.attributionEnabled ? new DimensionAttributor() : null
    this.driftDetector = this.config.driftEnabled
      ? new DriftDetector(this.config.driftDetector, this.config.driftConfig)
      : null
    this.robustDetector = new RobustResidualDetector(this.config.robustConfig)
    this.envelopeFusion = new MultivariateEnvelopeChannel(this.config.envelope)
    this.surgeFusion = new MultivariateSurgeChannel(this.config.surge)
    this.pooledStatsKnn = new PooledWindowStatsKnnChannel(this.config.pooledStatsKnn)
    this.anchoredStatsKnn = new AnchoredWindowStatsKnnChannel(this.config.anchoredStatsKnn)
    this.fusion = normalizeMultivariateFusionConfig(this.config.fusion)
  }

  detect(point: DataPoint, context: DataPoint[] = []): DetectionResult {
    this.ingestContext(point, context)
    return this.processPoint(point)
  }

  getState(): Uint8Array {
    const robustStates: Record<string, unknown> = {}
    for (const [name, det] of this.robustByDimension) robustStates[name] = det.getState()
    const reliabilityStates: Record<string, DimensionReliabilityState> = {}
    for (const [name, tracker] of this.reliabilityByDimension) {
      reliabilityStates[name] = tracker.getState()
    }
    const state: SerializedState = {
      version: 2,
      config: this.config,
      isMultivariate: this.isMultivariate,
      dimensionNames: this.dimensionNames,
      trcfState: this.detector.getState(),
      driftState: this.driftDetector?.getState() ?? null,
      robustState: this.robustDetector.getState(),
      robustStates,
      reliabilityStates,
      envelopeState: this.envelopeFusion.getState(),
      surgeState: this.surgeFusion.getState(),
      pooledStatsKnnState: this.pooledStatsKnn.getState(),
      anchoredStatsKnnState: this.anchoredStatsKnn.getState(),
      scoreHistory: this.scoreHistory.values(),
      lastProcessedTimestamp: this.lastProcessedTimestamp,
      recentDimensionPoints: this.recentDimensionPoints.map((point) => ({
        value: point.value,
        timestamp: point.timestamp,
        dimensions: point.dimensions,
      })),
    }
    return new TextEncoder().encode(JSON.stringify(state))
  }

  setState(state: Uint8Array): void {
    let parsed: SerializedState
    try {
      parsed = JSON.parse(new TextDecoder().decode(state)) as SerializedState
    } catch {
      throw new Error('Invalid detector state: expected JSON-encoded Uint8Array')
    }
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Invalid detector state: expected an object')
    }
    if (parsed.version !== undefined && parsed.version !== 2 && parsed.version !== 1) {
      throw new Error(`Unsupported detector state version: ${parsed.version}`)
    }
    this.config = { ...DEFAULT_CONFIG, ...(parsed.config ?? {}) }
    validateConfig(this.config)
    this.fusion = normalizeMultivariateFusionConfig(this.config.fusion)
    this.isMultivariate = parsed.isMultivariate ?? false
    this.dimensionNames = Array.isArray(parsed.dimensionNames) ? parsed.dimensionNames : []
    this.attributor = this.config.attributionEnabled ? new DimensionAttributor() : null
    this.recreateDetector()
    this.driftDetector = this.config.driftEnabled
      ? (parsed.driftState ? DriftDetector.fromState(parsed.driftState as Record<string, unknown>) : new DriftDetector(this.config.driftDetector, this.config.driftConfig))
      : null
    this.robustDetector = new RobustResidualDetector(this.config.robustConfig)
    if (parsed.robustState) {
      this.robustDetector.setState(parsed.robustState as ReturnType<RobustResidualDetector['getState']>)
    }
    this.robustByDimension.clear()
    this.reliabilityByDimension.clear()
    if (this.isMultivariate && parsed.robustStates) {
      for (const name of this.dimensionNames) {
        const dimState = parsed.robustStates[name]
        if (dimState) {
          const det = new RobustResidualDetector(this.config.robustConfig)
          det.setState(dimState as ReturnType<RobustResidualDetector['getState']>)
          this.robustByDimension.set(name, det)
        }
      }
    }
    if (this.isMultivariate && parsed.reliabilityStates) {
      for (const [name, stored] of Object.entries(parsed.reliabilityStates)) {
        const tracker = new DimensionReliability()
        tracker.setState(stored)
        this.reliabilityByDimension.set(name, tracker)
      }
    }
    this.envelopeFusion = new MultivariateEnvelopeChannel(this.config.envelope)
    if (parsed.envelopeState) {
      this.envelopeFusion.setState(parsed.envelopeState)
    }
    this.surgeFusion = new MultivariateSurgeChannel(this.config.surge)
    if (parsed.surgeState) {
      this.surgeFusion.setState(parsed.surgeState)
    }
    this.pooledStatsKnn = new PooledWindowStatsKnnChannel(this.config.pooledStatsKnn)
    if (parsed.pooledStatsKnnState) {
      this.pooledStatsKnn.setState(parsed.pooledStatsKnnState)
    }
    this.anchoredStatsKnn = new AnchoredWindowStatsKnnChannel(this.config.anchoredStatsKnn)
    if (parsed.anchoredStatsKnnState) {
      this.anchoredStatsKnn.setState(parsed.anchoredStatsKnnState)
    }
    this.scoreHistory.reset()
    for (const score of parsed.scoreHistory ?? []) this.scoreHistory.push(score)
    this.lastProcessedTimestamp = parsed.lastProcessedTimestamp ?? null
    const restoredContext: DataPoint[] = []
    if (Array.isArray(parsed.recentDimensionPoints)) {
      for (const item of parsed.recentDimensionPoints) {
        if (!item || typeof item !== 'object') continue
        if (!Number.isFinite(item.value) || !Number.isFinite(item.timestamp)) continue
        restoredContext.push({
          value: item.value,
          timestamp: item.timestamp,
          dimensions: item.dimensions,
        })
        if (restoredContext.length > this.config.attributionContextSize) restoredContext.shift()
      }
    }
    this.recentDimensionPoints = restoredContext
  }

  reset(): void {
    this.isMultivariate = false
    this.dimensionNames = []
    this.recreateDetector()
    this.driftDetector?.reset()
    this.attributor = this.config.attributionEnabled ? new DimensionAttributor() : null
    this.robustDetector = new RobustResidualDetector(this.config.robustConfig)
    this.robustByDimension.clear()
    this.reliabilityByDimension.clear()
    this.envelopeFusion = new MultivariateEnvelopeChannel(this.config.envelope)
    this.surgeFusion = new MultivariateSurgeChannel(this.config.surge)
    this.pooledStatsKnn = new PooledWindowStatsKnnChannel(this.config.pooledStatsKnn)
    this.anchoredStatsKnn = new AnchoredWindowStatsKnnChannel(this.config.anchoredStatsKnn)
    this.scoreHistory.reset()
    this.lastProcessedTimestamp = null
    this.recentDimensionPoints = []
  }

  private trcfOptions() {
    return {
      anomalyRate: this.config.anomalyRate,
      windowSize: this.config.windowSize,
      numberOfTrees: this.config.numberOfTrees,
      normalize: this.config.normalize,
    }
  }

  private createDetector(): Pick<AnomalyDetector, 'detect' | 'getState'> {
    if (this.config.deterministic) {
      if (this.isMultivariate && this.dimensionNames.length > 0) {
        return new SeededAnomalyDetector({
          windowSize: this.config.windowSize,
          anomalyRate: this.config.anomalyRate,
          numberOfTrees: 30,
          normalize: true,
          shingleSize: 1,
          randomSeed: this.config.randomSeed,
        })
      }
      return new SeededAnomalyDetector({
        windowSize: this.config.windowSize,
        anomalyRate: this.config.anomalyRate,
        numberOfTrees: this.config.numberOfTrees,
        normalize: true,
        shingleSize: 4,
        randomSeed: this.config.randomSeed,
      })
    }
    if (this.isMultivariate && this.dimensionNames.length > 0) {
      return createMultiVariateDetector(this.trcfOptions())
    }
    return createTimeSeriesDetector(this.trcfOptions())
  }

  private recreateDetector(): void {
    this.detector = this.createDetector()
  }

  /**
   * Warm the detector from historical context, skipping points already
   * processed or at/after the timestamp of the current point.
   */
  private ingestContext(point: DataPoint, context: DataPoint[]): void {
    if (!Array.isArray(context) || context.length === 0) return
    const targetTs = Number.isFinite(point.timestamp) ? point.timestamp : Infinity
    const fresh: DataPoint[] = []
    for (let i = context.length - 1; i >= 0; i--) {
      const candidate = context[i]!
      if (!candidate || !Number.isFinite(candidate.value) || !Number.isFinite(candidate.timestamp)) continue
      if (candidate.timestamp >= targetTs) continue
      if (this.lastProcessedTimestamp !== null && candidate.timestamp <= this.lastProcessedTimestamp) {
        // Context is normally sorted ascending; stop scanning once history is reached.
        if (i === context.length - 1 || context[i + 1]!.timestamp >= candidate.timestamp) break
        continue
      }
      fresh.push(candidate)
    }
    fresh.reverse()
    for (const historical of fresh) {
      this.ensureDetectorType(historical)
      this.processPoint(historical, false)
    }
  }

  private ensureDetectorType(point: DataPoint): void {
    const dims = point.dimensions
    const hasDims = dims !== undefined && Object.keys(dims).length > 0
    if (hasDims && !this.isMultivariate) {
      this.dimensionNames = Object.keys(dims)
      this.isMultivariate = true
      this.recreateDetector()
      this.robustByDimension.clear()
      this.reliabilityByDimension.clear()
      this.envelopeFusion = new MultivariateEnvelopeChannel(this.config.envelope)
      this.surgeFusion = new MultivariateSurgeChannel(this.config.surge)
      this.pooledStatsKnn = new PooledWindowStatsKnnChannel(this.config.pooledStatsKnn)
      this.anchoredStatsKnn = new AnchoredWindowStatsKnnChannel(this.config.anchoredStatsKnn)
      for (const name of this.dimensionNames) {
        this.robustByDimension.set(name, new RobustResidualDetector(this.config.robustConfig))
      }
    }
  }

  private toInputArray(point: DataPoint): number[] {
    if (!this.isMultivariate || this.dimensionNames.length === 0) return [point.value]
    return this.dimensionNames.map((name) => {
      const val = point.dimensions?.[name]
      return typeof val === 'number' && Number.isFinite(val) ? val : 0
    })
  }

  private processPoint(point: DataPoint, emit = true): DetectionResult {
    this.ensureDetectorType(point)
    const inputArray = this.toInputArray(point)
    const raw = this.detector.detect(inputArray, point.timestamp)

    let driftResult: { detected: boolean; info?: import('../types.js').DriftInfo } = { detected: false }
    if (this.driftDetector) {
      driftResult = this.driftDetector.update(point.value, point.timestamp)
    }

    let robustSignal: RobustSignal = { score: 0, grade: 0, percentile: 0, pointZ: 0, seasonalZ: 0, diffZ: 0, seasonalDiffZ: 0, windowMeanZ: 0, shapeZ: 0, trendZ: 0, novelty: 0, neighborDistance: 0, subspaceZ: 0, knnScore: 0, polyZ: 0, regimeZ: 0, statsKnnScore: 0, arZ: 0, arQuality: 0, dispersionZ: 0, period: 0 }
    let attribution: DimensionAttribution[] = []

    if (this.config.robust) {
      if (this.isMultivariate) {
        robustSignal = this.processMultivariateRobust(point)
        attribution = this.computeAttribution(point, inputArray)
      } else {
        robustSignal = this.robustDetector.update(point.value, point.timestamp)
      }
    } else if (this.isMultivariate) {
      attribution = this.computeAttribution(point, inputArray)
    }

    if (this.isMultivariate) {
      this.recentDimensionPoints.push(point)
      const contextSize = this.config.attributionContextSize
      while (this.recentDimensionPoints.length > contextSize) this.recentDimensionPoints.shift()
    }

    this.lastProcessedTimestamp = Number.isFinite(point.timestamp)
      ? Math.max(this.lastProcessedTimestamp ?? -Infinity, point.timestamp)
      : this.lastProcessedTimestamp

    // Adaptive threshold on the robust grade. Warm-up contract: the first 32
    // processed points use a fixed 0.8 threshold; from the 33rd point onward
    // the threshold is max(0.5, quantile(1 - anomalyRate)) over the trailing
    // grades (rolling window 512). Only the robust path pushes grades, so with
    // robust disabled the threshold stays at 0.8. Feed a baseline of at least
    // 32 points before evaluating anomalies.
    const threshold = this.scoreHistory.size >= 32
      ? Math.max(0.5, this.scoreHistory.quantile(1 - this.config.anomalyRate))
      : 0.8
    const grade = this.config.robust ? robustSignal.grade : raw.grade
    const isAnomaly = this.config.robust
      ? (grade > threshold && grade > 0) || (this.isMultivariate && raw.isAnomaly)
      : raw.isAnomaly
    // Deterministic mode excludes the RNG-derived RCF confidence from the
    // emitted blend (robust path) and uses the seeded RCF grade otherwise.
    const confidence = this.config.robust
      ? this.config.deterministic
        ? Math.max(grade, grade > threshold ? 1 : 0)
        : Math.max(grade, grade > threshold ? 1 : 0, raw.confidence * 0.5)
      : this.config.deterministic
        ? raw.grade
        : raw.confidence

    if (this.config.robust) this.scoreHistory.push(grade)

    const percentile = this.config.robust ? robustSignal.percentile : raw.grade
    if (!emit) return {
      isAnomaly,
      grade,
      score: this.config.robust ? robustSignal.score : raw.score,
      percentile,
      threshold,
      confidence: Math.min(1, confidence),
      attribution: [],
      driftDetected: driftResult.detected,
      driftDetails: driftResult.detected ? driftResult.info : undefined,
      detectedAt: this.config.deterministic
        ? Number.isFinite(point.timestamp) ? point.timestamp : 0
        : Number.isFinite(point.timestamp) ? point.timestamp : Date.now(),
    }

    return {
      isAnomaly,
      grade,
      score: this.config.robust ? robustSignal.score : raw.score,
      percentile,
      threshold,
      confidence: Math.min(1, confidence),
      attribution,
      driftDetected: driftResult.detected,
      driftDetails: driftResult.detected ? driftResult.info : undefined,
      detectedAt: this.config.deterministic && Number.isFinite(point.timestamp)
        ? point.timestamp
        : Date.now(),
      metadata: this.config.robust
        ? {
            trcfScore: raw.score,
            trcfGrade: raw.grade,
            robustScore: robustSignal.score,
            pointZ: robustSignal.pointZ,
            seasonalZ: robustSignal.seasonalZ,
            diffZ: robustSignal.diffZ,
            seasonalDiffZ: robustSignal.seasonalDiffZ,
            seasonalPeriod: robustSignal.period,
          }
        : undefined,
    }
  }

  private processMultivariateRobust(point: DataPoint): RobustSignal {
    let maxScore = 0
    let maxGrade = 0
    let maxPercentile = 0
    let maxWindowMeanZ = 0
    let maxShapeZ = 0
    let maxTrendZ = 0
    let maxNovelty = 0
    let maxNeighborDistance = 0
    let maxSubspaceZ = 0
    let maxKnnScore = 0
    let maxStatsKnnScore = 0
    let maxArZ = 0
    let maxDispersionZ = 0
    let maxArQuality = 0
    let maxPolyZ = 0
    let maxRegimeZ = 0
    let maxPointZ = 0
    let maxSeasonalZ = 0
    let maxDiffZ = 0
    let maxSeasonalDiffZ = 0
    let period = 0
    const scores: number[] = []
    const dimensionValues: number[] = []
    for (const name of this.dimensionNames) {
      const value = point.dimensions?.[name]
      if (typeof value !== 'number' || !Number.isFinite(value)) {
        dimensionValues.push(0)
        continue
      }
      let det = this.robustByDimension.get(name)
      if (!det) {
        det = new RobustResidualDetector(this.config.robustConfig)
        this.robustByDimension.set(name, det)
      }
      dimensionValues.push(value)
      const signal = det.update(value, point.timestamp)
      let reliability = this.reliabilityByDimension.get(name)
      if (!reliability) {
        reliability = new DimensionReliability()
        this.reliabilityByDimension.set(name, reliability)
      }
      const weightedScore = signal.score * reliability.update(value)
      scores.push(weightedScore)
      if (weightedScore > maxScore) {
        maxScore = weightedScore
        maxGrade = gradeFromScore(weightedScore)
      }
      maxPercentile = Math.max(maxPercentile, signal.percentile)
      maxWindowMeanZ = Math.max(maxWindowMeanZ, signal.windowMeanZ)
      maxShapeZ = Math.max(maxShapeZ, signal.shapeZ)
      maxTrendZ = Math.max(maxTrendZ, signal.trendZ)
      maxNovelty = Math.max(maxNovelty, signal.novelty)
      maxNeighborDistance = Math.max(maxNeighborDistance, signal.neighborDistance)
      maxSubspaceZ = Math.max(maxSubspaceZ, signal.subspaceZ)
      maxKnnScore = Math.max(maxKnnScore, signal.knnScore)
      maxPolyZ = Math.max(maxPolyZ, signal.polyZ)
      maxRegimeZ = Math.max(maxRegimeZ, signal.regimeZ)
      maxStatsKnnScore = Math.max(maxStatsKnnScore, signal.statsKnnScore)
      maxArZ = Math.max(maxArZ, signal.arZ)
      maxDispersionZ = Math.max(maxDispersionZ, signal.dispersionZ)
      maxArQuality = Math.max(maxArQuality, signal.arQuality)
      maxPointZ = Math.max(maxPointZ, signal.pointZ)
      maxSeasonalZ = Math.max(maxSeasonalZ, signal.seasonalZ)
      maxDiffZ = Math.max(maxDiffZ, signal.diffZ)
      maxSeasonalDiffZ = Math.max(maxSeasonalDiffZ, signal.seasonalDiffZ)
      period = Math.max(period, signal.period)
    }
    if (scores.length === 0) {
      return { score: 0, grade: 0, percentile: 0, pointZ: 0, seasonalZ: 0, diffZ: 0, seasonalDiffZ: 0, windowMeanZ: 0, shapeZ: 0, trendZ: 0, novelty: 0, neighborDistance: 0, subspaceZ: 0, knnScore: 0, polyZ: 0, regimeZ: 0, statsKnnScore: 0, arZ: 0, arQuality: 0, dispersionZ: 0, period }
    }
    const meanScore = scores.reduce((a, b) => a + b, 0) / scores.length
    const baseCombined = fuseMultivariateBaseScore(maxScore, meanScore, this.fusion)
    const surge = this.surgeFusion.update(dimensionValues)
    const pooledEvidence = this.pooledStatsKnn.update(dimensionValues)
    const anchoredEvidence = this.anchoredStatsKnn.update(dimensionValues)
    const updated = this.envelopeFusion.updateWithPercentile(
      dimensionValues,
      baseCombined,
      maxPercentile,
      surge.evidence,
      pooledEvidence,
      anchoredEvidence,
    )
    return {
      score: updated.score,
      grade: Math.max(maxGrade, gradeFromScore(updated.score)),
      percentile: updated.percentile,
      pointZ: maxPointZ,
      seasonalZ: maxSeasonalZ,
      diffZ: maxDiffZ,
      seasonalDiffZ: maxSeasonalDiffZ,
      windowMeanZ: maxWindowMeanZ,
      shapeZ: maxShapeZ,
      trendZ: maxTrendZ,
      novelty: maxNovelty,
      neighborDistance: maxNeighborDistance,
      subspaceZ: maxSubspaceZ,
      knnScore: maxKnnScore,
      polyZ: maxPolyZ,
      regimeZ: maxRegimeZ,
      statsKnnScore: maxStatsKnnScore,
      arZ: maxArZ,
      arQuality: maxArQuality,
      dispersionZ: maxDispersionZ,
      period,
    }
  }

  private computeAttribution(
    point: DataPoint,
    inputArray: number[]
  ): DimensionAttribution[] {
    if (!this.attributor || !this.isMultivariate) return []
    const context = this.recentDimensionPoints
    // Stateless score over rolling robust deviations; masking a dimension
    // therefore cannot mutate the RRCF forest or any online statistics.
    const scoreFn = (values: number[]): number => {
      let score = 0
      for (let i = 0; i < this.dimensionNames.length; i++) {
        const name = this.dimensionNames[i]!
        const det = this.robustByDimension.get(name)
        if (!det) continue
        score += saturateZ(det.deviationZ(values[i]!))
      }
      return score
    }
    const baseline = scoreFn(inputArray)
    const displacement = contextDisplacementEvidence(this.dimensionNames, context)
    const evidence = this.dimensionNames.map((name, index) => {
      const det = this.robustByDimension.get(name)
      const expansion = det ? det.dispersionExpansion() : 0
      const direct = expansion + displacement[index]!
      if (direct <= 0) return 0
      const reliability = this.reliabilityByDimension.get(name)
      return reliability ? direct * reliability.weight() : direct
    })
    return this.attributor.compute(
      point,
      context,
      inputArray,
      baseline,
      (arr) => scoreFn(arr),
      evidence
    )
  }
}
