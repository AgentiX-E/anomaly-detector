/**
 * Deterministic Random Cut Forest wrapper.
 *
 * Mirrors the upstream `AnomalyDetector` ergonomics from `@beshu-tech/trcf-ts`
 * but passes an explicit positive `randomSeed` to both the
 * `ThresholdedRandomCutForest` threshold predictor and its `OptimizedRCF`
 * forest. Upstream defaults both seeds to `Date.now()`, so independent
 * processes fed the same stream can emit slightly different RCF confidence
 * and diagnostic scores. Seeding both components with a fixed integer makes
 * every RCF output a pure function of `(stream, seed, config)` while keeping
 * the forest configuration identical to `createTimeSeriesDetector` /
 * `createMultiVariateDetector`.
 *
 * @module detect/deterministic-forest
 */

import {
  ForestMode,
  OptimizedRCF,
  ScoringStrategy,
  ThresholdedRandomCutForest,
  TransformMethod,
  type AnomalyDescriptor,
  type AnomalyResult,
} from '@beshu-tech/trcf-ts'

/** Effective RCF configuration used by the seeded wrapper. */
export interface SeededDetectorConfig {
  /** Sliding window size (forest sample size), integer >= 4. */
  windowSize: number
  /** Expected anomaly rate in (0, 1). */
  anomalyRate: number
  /** Number of trees in the forest, positive integer. */
  numberOfTrees: number
  /** Kept for parity with upstream wrappers; normalisation is always enabled. */
  normalize: boolean
  /** Effective shingle size (4 for univariate time series, 1 for multivariate). */
  shingleSize: number
  /** Fixed seed shared by the threshold predictor and the RCF forest. */
  randomSeed: number
}

/**
 * Seeded drop-in for the upstream `AnomalyDetector` class.
 *
 * The input dimension is inferred from the first data point, exactly like
 * upstream. Once initialised, the dimension is fixed and mismatched inputs
 * throw.
 */
export class SeededAnomalyDetector {
  private trcf: ThresholdedRandomCutForest | null = null
  private dimensions = 0
  private readonly config: SeededDetectorConfig

  constructor(config: SeededDetectorConfig) {
    this.config = config
  }

  /** Detect one point; the first call lazily initialises the forest. */
  detect(dataPoint: number[], timestamp?: number): AnomalyResult {
    if (!this.trcf) this.initialize(dataPoint)
    if (dataPoint.length !== this.dimensions) {
      throw new Error(`Expected ${this.dimensions} dimensions, got ${dataPoint.length}`)
    }
    const descriptor = this.trcf!.process(dataPoint, timestamp ?? 0)
    return {
      score: descriptor.anomalyScore,
      grade: descriptor.anomalyGrade,
      isAnomaly: descriptor.anomalyGrade > 0,
      confidence: descriptor.confidence || descriptor.anomalyGrade,
      threshold: descriptor.threshold,
      expectedValues: descriptor.expectedRCFPoint || undefined,
    }
  }

  /** Last descriptor (null before the first point), matching upstream `getState`. */
  getState(): AnomalyDescriptor | null {
    return this.trcf ? this.trcf.getLastAnomalyDescriptor() : null
  }

  private initialize(firstDataPoint: number[]): void {
    this.dimensions = firstDataPoint.length
    const { windowSize, anomalyRate, numberOfTrees, shingleSize, normalize, randomSeed } =
      this.config
    const totalDimensions = this.dimensions * shingleSize
    this.trcf = new ThresholdedRandomCutForest({
      dimensions: totalDimensions,
      shingleSize,
      anomalyRate,
      forestMode: ForestMode.STANDARD,
      transformMethod: normalize ? TransformMethod.NORMALIZE : TransformMethod.NONE,
      scoringStrategy: ScoringStrategy.EXPECTED_INVERSE_DEPTH,
      autoAdjust: true,
      outputAfterFraction: 0.1,
      zFactor: 2.0,
      absoluteThreshold: 0.5,
      randomSeed,
    })
    const forest = new OptimizedRCF({
      dimensions: totalDimensions,
      shingleSize: 1,
      numberOfTrees,
      sampleSize: windowSize,
      timeDecay: 0.001,
      randomSeed,
    })
    this.trcf.setForest(forest)
  }
}
