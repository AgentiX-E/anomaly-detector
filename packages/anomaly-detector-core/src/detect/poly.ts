/**
 * Causal local polynomial residual channel.
 *
 * For every observation the trailing `windowLength` samples (including the
 * current one) are fitted by a least-squares polynomial of `degree` in the
 * scaled position coordinate `s = (j - (L - 1)) / L` in `[-1, 0]`, and the
 * observation is compared with the fitted value at `s = 0`. The residual is
 * robustly standardised against the causal rolling distribution (median and
 * IQR-based scale) of strictly previous residuals and clamped to `[0, 1e6]`.
 *
 * The predictor weights depend only on `windowLength` and `degree` and are
 * obtained once from the normal equations of the Vandermonde design; each
 * update evaluates the dot product in O(windowLength) over a fixed ring
 * buffer. All statistics use past and current observations only and the
 * channel state is fully serialisable.
 *
 * @module detect/poly
 */

import { RollingWindow } from './rolling-window.js'

export interface PolyResidualConfig {
  /** Number of raw samples in the fitted trailing window (>= 4). */
  windowLength: number
  /** Polynomial degree (>= 1 and < windowLength). */
  degree: number
  /** Capacity of the rolling residual history used for robust scaling (>= 4). */
  scaleWindow: number
  /** Minimum past residuals required before a score is emitted (>= 1). */
  minHistory: number
}

export type PolyResidualConfigInput = Partial<PolyResidualConfig>

/** Default polynomial residual channel: quadratic endpoint fit over 64 samples. */
export const DEFAULT_POLY_CONFIG: PolyResidualConfig = {
  windowLength: 64,
  degree: 2,
  scaleWindow: 512,
  minHistory: 32,
}

/** Serializable state of the polynomial residual channel. */
export interface PolyState {
  config: PolyResidualConfig
  count: number
  /** Chronological tail of the most recent raw observations (<= windowLength). */
  values: number[]
  /** Chronological recent residuals used for robust scaling (<= scaleWindow). */
  residuals: number[]
  lastZ: number
}

function cloneConfig(config: PolyResidualConfig): PolyResidualConfig {
  return {
    windowLength: config.windowLength,
    degree: config.degree,
    scaleWindow: config.scaleWindow,
    minHistory: config.minHistory,
  }
}

/** Validate and merge a partial polynomial residual configuration. */
export function normalizePolyConfig(input?: PolyResidualConfigInput | null): PolyResidualConfig {
  const merged: PolyResidualConfig = {
    windowLength: input?.windowLength ?? DEFAULT_POLY_CONFIG.windowLength,
    degree: input?.degree ?? DEFAULT_POLY_CONFIG.degree,
    scaleWindow: input?.scaleWindow ?? DEFAULT_POLY_CONFIG.scaleWindow,
    minHistory: input?.minHistory ?? DEFAULT_POLY_CONFIG.minHistory,
  }
  if (!Number.isInteger(merged.windowLength) || merged.windowLength < 4) {
    throw new RangeError('poly.windowLength must be an integer >= 4')
  }
  if (
    !Number.isInteger(merged.degree) ||
    merged.degree < 1 ||
    merged.degree >= merged.windowLength
  ) {
    throw new RangeError('poly.degree must be an integer in [1, windowLength - 1]')
  }
  if (!Number.isInteger(merged.scaleWindow) || merged.scaleWindow < 4) {
    throw new RangeError('poly.scaleWindow must be an integer >= 4')
  }
  if (!Number.isInteger(merged.minHistory) || merged.minHistory < 1) {
    throw new RangeError('poly.minHistory must be a positive integer')
  }
  return merged
}

/** Solve a small dense linear system with partial pivoting. */
function solveLinear(matrix: number[][], rhs: number[]): number[] {
  const n = rhs.length
  const a = matrix.map((row, i) => [...row, rhs[i]!])
  for (let col = 0; col < n; col++) {
    let pivot = col
    for (let row = col + 1; row < n; row++) {
      if (Math.abs(a[row]![col]!) > Math.abs(a[pivot]![col]!)) pivot = row
    }
    const pivotRow = a[pivot]!
    a[pivot] = a[col]!
    a[col] = pivotRow
    const diag = a[col]![col]!
    for (let row = col + 1; row < n; row++) {
      const factor = a[row]![col]! / diag
      for (let c = col; c <= n; c++) {
        a[row]![c] = a[row]![c]! - factor * a[col]![c]!
      }
    }
  }
  const x = new Array<number>(n).fill(0)
  for (let row = n - 1; row >= 0; row--) {
    let sum = a[row]![n]!
    for (let c = row + 1; c < n; c++) sum -= a[row]![c]! * x[c]!
    x[row] = sum / a[row]![row]!
  }
  return x
}

/**
 * Weights `w` such that `sum_j w[j] * x[j]` is the least-squares polynomial
 * fit of degree `degree` evaluated at the last sample position `s = 0`.
 */
function computeSmoothWeights(windowLength: number, degree: number): number[] {
  const columns = degree + 1
  const positions = new Array<number>(windowLength)
  for (let j = 0; j < windowLength; j++) {
    positions[j] = (j - (windowLength - 1)) / windowLength
  }
  const powers = new Array<number>(2 * degree + 1).fill(0)
  for (const s of positions) {
    let power = 1
    for (let k = 0; k <= 2 * degree; k++) {
      powers[k]! += power
      power *= s
    }
  }
  const normal: number[][] = []
  for (let p = 0; p < columns; p++) {
    const row: number[] = []
    for (let q = 0; q < columns; q++) row.push(powers[p + q]!)
    normal.push(row)
  }
  const rhs = new Array<number>(columns).fill(0)
  rhs[0] = 1
  const v = solveLinear(normal, rhs)
  const weights = new Array<number>(windowLength).fill(0)
  for (let j = 0; j < windowLength; j++) {
    let value = 0
    let power = 1
    const s = positions[j]!
    for (let k = 0; k < columns; k++) {
      value += v[k]! * power
      power *= s
    }
    weights[j] = value
  }
  return weights
}

/**
 * Causal local polynomial residual channel.
 */
export class PolynomialResidualChannel {
  private config: PolyResidualConfig
  private weights: number[]
  private ring: number[]
  private head = 0
  private filled = 0
  private residuals: RollingWindow
  private count = 0
  private lastZ = 0

  constructor(input?: PolyResidualConfigInput) {
    this.config = normalizePolyConfig(input)
    this.weights = computeSmoothWeights(this.config.windowLength, this.config.degree)
    this.ring = new Array<number>(this.config.windowLength).fill(0)
    this.residuals = new RollingWindow(this.config.scaleWindow)
  }

  /** Current configuration (read-only copy). */
  getConfig(): PolyResidualConfig {
    return cloneConfig(this.config)
  }

  /**
   * Feed one observation and return the robust z-score of its polynomial
   * endpoint residual. Non-finite inputs hold the last emitted value without
   * mutating state.
   */
  update(value: number): number {
    if (!Number.isFinite(value)) return this.lastZ
    this.count++
    const length = this.config.windowLength
    if (this.filled < length) {
      this.ring[(this.head + this.filled) % length] = value
      this.filled++
      if (this.filled < length) return this.lastZ
    } else {
      this.ring[this.head] = value
      this.head = (this.head + 1) % length
    }
    let prediction = 0
    for (let j = 0; j < length; j++) {
      prediction += this.weights[j]! * this.ring[(this.head + j) % length]!
    }
    const residual = value - prediction
    let z = 0
    if (this.residuals.size >= this.config.minHistory) {
      const center = this.residuals.median()
      const scale = Math.max(
        this.residuals.robustScale(),
        1e-9 * Math.max(1, Math.abs(center)),
      )
      const deviation = Math.abs(residual - center) / scale
      if (Number.isFinite(deviation) && deviation > 0) {
        z = Math.min(deviation, 1e6)
      }
    }
    this.residuals.push(residual)
    this.lastZ = z
    return z
  }

  /** Clear raw history, residual history and held score. */
  reset(): void {
    this.ring = new Array<number>(this.config.windowLength).fill(0)
    this.head = 0
    this.filled = 0
    this.residuals.reset()
    this.count = 0
    this.lastZ = 0
  }

  /** Serialisable snapshot of the channel state. */
  getState(): PolyState {
    const values: number[] = []
    for (let i = 0; i < this.filled; i++) {
      values.push(this.ring[(this.head + i) % this.config.windowLength]!)
    }
    return {
      config: cloneConfig(this.config),
      count: this.count,
      values,
      residuals: this.residuals.values(),
      lastZ: this.lastZ,
    }
  }

  /** Restore a snapshot, tolerating missing or malformed fields. */
  setState(state?: Partial<PolyState> | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    let config: PolyResidualConfig
    try {
      config = normalizePolyConfig(state.config ?? this.config)
    } catch {
      this.reset()
      return
    }
    this.config = config
    this.weights = computeSmoothWeights(config.windowLength, config.degree)
    this.ring = new Array<number>(config.windowLength).fill(0)
    this.head = 0
    this.filled = 0
    this.residuals = new RollingWindow(config.scaleWindow)
    this.count = 0
    this.lastZ = 0
    if (typeof state.count === 'number' && Number.isFinite(state.count) && state.count >= 0) {
      this.count = Math.trunc(state.count)
    }
    let values: number[] = []
    if (Array.isArray(state.values)) {
      let valid = true
      for (const value of state.values) {
        if (typeof value !== 'number' || !Number.isFinite(value)) {
          valid = false
          break
        }
        values.push(value)
      }
      if (!valid) values = []
    }
    if (values.length > config.windowLength) {
      values = values.slice(values.length - config.windowLength)
    }
    if (this.count < values.length) this.count = values.length
    for (let i = 0; i < values.length; i++) this.ring[i] = values[i]!
    this.filled = values.length
    if (Array.isArray(state.residuals)) {
      for (const value of state.residuals) {
        if (typeof value === 'number' && Number.isFinite(value)) {
          this.residuals.push(value)
        }
      }
    }
    if (typeof state.lastZ === 'number' && Number.isFinite(state.lastZ) && state.lastZ > 0) {
      this.lastZ = Math.min(state.lastZ, 1e6)
    }
  }
}
