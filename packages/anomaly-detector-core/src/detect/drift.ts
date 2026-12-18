/**
 * DriftDetector — concept drift detection for streaming numerical data.
 *
 * Implements:
 * - ADWIN: adaptive windowing with a Bernstein-bound split test.
 * - KSWIN: Kolmogorov–Smirnov test between a reference window and a sliding
 *   test window.
 *
 * Both detectors are stateful and support serialization via getState() /
 * fromState() so that detector state survives hot reloads.
 *
 * @module detect/drift
 */

import type { DriftInfo } from '../types.js'

/** Result from drift detection update. */
export interface DriftUpdateResult {
  /** Whether drift was detected on this update. */
  detected: boolean
  /** Drift information if detected. */
  info?: DriftInfo
}

/** Configuration for DriftDetector. */
export interface DriftConfig {
  /** Minimum window size before drift detection is active. */
  minWindowSize: number
  /** ADWIN delta (confidence bound). */
  delta: number
  /** KSWIN alpha (significance level). */
  alpha: number
  /** KSWIN window size for reference/test distributions. */
  windowSize: number
  /** Maximum ADWIN window length (bounds memory and CPU). */
  maxWindowSize: number
}

const DEFAULT_DRIFT_CONFIG: DriftConfig = {
  minWindowSize: 100,
  delta: 0.002,
  alpha: 0.005,
  windowSize: 100,
  maxWindowSize: 1024,
}

export interface DriftState {
  type: 'adwin' | 'kswin'
  config: DriftConfig
  preDriftMean: number
  postDriftMean: number
  lastDetectionAt: number
  driftCount: number
  window?: number[]
  refWindow?: number[]
  testWindow?: number[]
}

function validateDriftConfig(config: DriftConfig): void {
  if (!Number.isInteger(config.minWindowSize) || config.minWindowSize < 2) {
    throw new RangeError('minWindowSize must be an integer >= 2')
  }
  if (!Number.isFinite(config.delta) || config.delta <= 0 || config.delta >= 1) {
    throw new RangeError('delta must be in (0, 1)')
  }
  if (!Number.isFinite(config.alpha) || config.alpha <= 0 || config.alpha >= 1) {
    throw new RangeError('alpha must be in (0, 1)')
  }
  if (!Number.isInteger(config.windowSize) || config.windowSize < 2) {
    throw new RangeError('windowSize must be an integer >= 2')
  }
  if (!Number.isInteger(config.maxWindowSize) || config.maxWindowSize < config.minWindowSize) {
    throw new RangeError('maxWindowSize must be an integer >= minWindowSize')
  }
}

/**
 * DriftDetector — detects concept drift in streaming numerical data.
 */
export class DriftDetector {
  private type: 'adwin' | 'kswin'
  private config: DriftConfig

  // ADWIN state
  private window: number[] = []
  private total = 0
  private totalSquares = 0

  // KSWIN state
  private refWindow: number[] = []
  private testWindow: number[] = []

  // Shared state
  private preDriftMean = 0
  private postDriftMean = 0
  private lastDetectionAt = 0
  private driftCount = 0

  constructor(type: 'adwin' | 'kswin' = 'adwin', config?: Partial<DriftConfig>) {
    if (type !== 'adwin' && type !== 'kswin') {
      throw new RangeError('Drift detector type must be "adwin" or "kswin"')
    }
    this.type = type
    this.config = { ...DEFAULT_DRIFT_CONFIG, ...config }
    validateDriftConfig(this.config)
  }

  /**
   * Update the drift detector with a new value.
   * @param value - observation
   * @param timestamp - optional observation timestamp (defaults to Date.now())
   */
  update(value: number, timestamp?: number): DriftUpdateResult {
    if (!Number.isFinite(value)) return { detected: false }
    const ts = timestamp !== undefined && Number.isFinite(timestamp) ? timestamp : Date.now()
    if (this.type === 'adwin') return this.updateAdwin(value, ts)
    return this.updateKswin(value, ts)
  }

  /** Reset detector state. */
  reset(): void {
    this.window = []
    this.total = 0
    this.totalSquares = 0
    this.refWindow = []
    this.testWindow = []
    this.driftCount = 0
    this.preDriftMean = 0
    this.postDriftMean = 0
    this.lastDetectionAt = 0
  }

  /** Export state for serialization. */
  getState(): DriftState {
    const state: DriftState = {
      type: this.type,
      config: { ...this.config },
      preDriftMean: this.preDriftMean,
      postDriftMean: this.postDriftMean,
      lastDetectionAt: this.lastDetectionAt,
      driftCount: this.driftCount,
    }
    if (this.type === 'adwin') state.window = [...this.window]
    else {
      state.refWindow = [...this.refWindow]
      state.testWindow = [...this.testWindow]
    }
    return state
  }

  /** Restore from serialized state. */
  static fromState(state: Record<string, unknown>): DriftDetector {
    const s = state as Partial<DriftState>
    const d = new DriftDetector(
      (s.type === 'kswin' ? 'kswin' : 'adwin'),
      s.config ?? {}
    )
    d.preDriftMean = typeof s.preDriftMean === 'number' ? s.preDriftMean : 0
    d.postDriftMean = typeof s.postDriftMean === 'number' ? s.postDriftMean : 0
    d.lastDetectionAt = typeof s.lastDetectionAt === 'number' ? s.lastDetectionAt : 0
    d.driftCount = typeof s.driftCount === 'number' ? s.driftCount : 0
    if (d.type === 'adwin') {
      for (const v of s.window ?? []) d.pushAdwin(v)
    } else {
      d.refWindow = Array.isArray(s.refWindow) ? [...s.refWindow] : []
      d.testWindow = Array.isArray(s.testWindow) ? [...s.testWindow] : []
    }
    return d
  }

  // ── ADWIN implementation ──

  private pushAdwin(value: number): void {
    if (!Number.isFinite(value)) return
    this.window.push(value)
    this.total += value
    this.totalSquares += value * value
    if (this.window.length > this.config.maxWindowSize) {
      const old = this.window.shift()!
      this.total -= old
      this.totalSquares -= old * old
    }
  }

  private updateAdwin(value: number, timestamp: number): DriftUpdateResult {
    this.pushAdwin(value)
    const n = this.window.length
    if (n < this.config.minWindowSize) return { detected: false }

    const mean = this.total / n
    const variance = Math.max(0, this.totalSquares / n - mean * mean)
    const logTerm = Math.log(2 / this.config.delta)
    const minSub = Math.max(5, Math.min(32, Math.floor(n * 0.1)))

    let bestCut = -1
    let bestDiff = 0
    let bestN0 = 0
    let bestN1 = 0
    let leftTotal = 0

    for (let i = 0; i < n - 1; i++) {
      leftTotal += this.window[i]!
      const n0 = i + 1
      const n1 = n - n0
      if (n0 < minSub || n1 < minSub) continue
      const leftMean = leftTotal / n0
      const rightMean = (this.total - leftTotal) / n1
      const diff = Math.abs(leftMean - rightMean)
      const harmonic = 1 / (1 / n0 + 1 / n1)
      const epsilon =
        Math.sqrt((2 * variance * logTerm) / harmonic) +
        (2 / 3) * (logTerm / harmonic)
      if (diff > epsilon && diff > bestDiff) {
        bestDiff = diff
        bestCut = i
        bestN0 = n0
        bestN1 = n1
      }
    }

    if (bestCut >= 0) {
      const leftValues = this.window.slice(0, bestCut + 1)
      const rightValues = this.window.slice(bestCut + 1)
      const preMean = leftValues.reduce((a, b) => a + b, 0) / bestN0
      const postMean = rightValues.reduce((a, b) => a + b, 0) / bestN1
      this.preDriftMean = preMean
      this.postDriftMean = postMean
      this.lastDetectionAt = timestamp
      this.driftCount++
      this.window = rightValues
      this.total = this.total - leftTotal
      this.totalSquares = rightValues.reduce((s, v) => s + v * v, 0)

      return {
        detected: true,
        info: {
          detector: 'adwin',
          detectedAt: this.lastDetectionAt,
          preDriftMean: preMean,
          postDriftMean: postMean,
          magnitude: Math.abs(postMean - preMean) / (Math.sqrt(variance) || 1),
        },
      }
    }

    return { detected: false }
  }

  // ── KSWIN implementation ──

  private updateKswin(value: number, timestamp: number): DriftUpdateResult {
    if (this.refWindow.length < this.config.windowSize) {
      this.refWindow.push(value)
      return { detected: false }
    }

    this.testWindow.push(value)
    if (this.testWindow.length < this.config.windowSize) {
      return { detected: false }
    }

    const ksStat = computeKs(this.refWindow, this.testWindow)
    const threshold = Math.sqrt(-0.5 * Math.log(this.config.alpha / 2)) *
      Math.sqrt(2 / this.config.windowSize)

    if (ksStat > threshold) {
      const preMean = mean(this.refWindow)
      const postMean = mean(this.testWindow)
      const preVar = variance(this.refWindow)
      const postVar = variance(this.testWindow)

      this.preDriftMean = preMean
      this.postDriftMean = postMean
      this.lastDetectionAt = timestamp
      this.driftCount++

      this.refWindow = [...this.testWindow]
      this.testWindow = []

      return {
        detected: true,
        info: {
          detector: 'kswin',
          detectedAt: this.lastDetectionAt,
          preDriftMean: preMean,
          postDriftMean: postMean,
          magnitude: Math.abs(postMean - preMean) / (Math.sqrt((preVar + postVar) / 2) || 1),
        },
      }
    }

    this.refWindow.shift()
    this.refWindow.push(this.testWindow.shift()!)
    return { detected: false }
  }
}

/** Two-sample Kolmogorov–Smirnov statistic in O((n+m) log(n+m)). */
export function computeKs(a: number[], b: number[]): number {
  if (a.length === 0 || b.length === 0) return 0
  const sa = [...a].sort((x, y) => x - y)
  const sb = [...b].sort((x, y) => x - y)
  const n = sa.length
  const m = sb.length
  let i = 0
  let j = 0
  let maxDiff = 0
  while (i < n && j < m) {
    const x = Math.min(sa[i]!, sb[j]!)
    while (i < n && sa[i]! <= x) i++
    while (j < m && sb[j]! <= x) j++
    const diff = Math.abs(i / n - j / m)
    if (diff > maxDiff) maxDiff = diff
  }
  return maxDiff
}

/** Compute sample mean. */
function mean(values: number[]): number {
  if (values.length === 0) return 0
  return values.reduce((a, b) => a + b, 0) / values.length
}

/** Compute sample variance. */
function variance(values: number[]): number {
  if (values.length < 2) return 0
  const m = mean(values)
  return values.reduce((s, v) => s + (v - m) ** 2, 0) / (values.length - 1)
}
