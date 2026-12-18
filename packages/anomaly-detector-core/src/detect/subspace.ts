/**
 * Causal streaming subspace-residual channel.
 *
 * Every `stride` samples a fixed-length window of the causally normalised
 * signal is embedded into R^windowLength. Over a bounded ring of the most
 * recent `history` embeddings the channel maintains the dominant
 * `components`-dimensional eigenspace of the window covariance (refreshed
 * every `rebuild` embeddings). Each new embedding is scored by the energy of
 * its residual outside that subspace, standardised against the causal rolling
 * distribution of previous residuals.
 *
 * Normalisation is strictly causal: while fewer than `warmupSize` samples
 * have been observed the median and IQR scale are recomputed from the prefix
 * observed so far; once the warmup is complete those statistics are frozen.
 * Only past observations ever influence the embedding, subspace basis or
 * residual scale.
 *
 * The returned value is the forward-filled robust residual z-score in
 * `[0, 1e6]` (0 before `minEmbeddings` embeddings are available). The
 * detector weights its excess over one robust scale so that ordinary
 * in-subspace windows contribute exactly zero.
 *
 * @module detect/subspace
 */

import { RollingWindow } from './rolling-window.js'

export interface SubspaceConfig {
  /** Number of raw samples in one embedding window (>= 8). */
  windowLength: number
  /** Number of samples between embeddings (>= 1). */
  stride: number
  /** Maximum number of recent embeddings in the covariance ring (>= 8). */
  history: number
  /** Number of embeddings between covariance/eigenspace refreshes (>= 1). */
  rebuild: number
  /** Number of dominant principal directions excluded from the residual (>= 1). */
  components: number
  /** Number of leading samples whose prefix statistics normalise the stream (>= 8). */
  warmupSize: number
  /** Minimum number of embeddings before residuals are emitted (>= 1). */
  minEmbeddings: number
}

export const DEFAULT_SUBSPACE_CONFIG: SubspaceConfig = {
  windowLength: 128,
  stride: 8,
  history: 512,
  rebuild: 128,
  components: 8,
  warmupSize: 512,
  minEmbeddings: 32,
}

export type SubspaceConfigInput = Partial<SubspaceConfig>

/** Serializable state of the subspace-residual channel. */
export interface SubspaceState {
  config: SubspaceConfig
  count: number
  warmupSorted: number[]
  normFrozen: boolean
  normMedian: number
  normScale: number
  /** Chronological tail of the causally normalised stream. */
  stream: number[]
  embeddingCount: number
  /** Rolling residual window values in chronological order. */
  residual: number[]
  /** Row-major dominant subspace basis (components x windowLength). */
  basis: number[]
  /** Component-wise mean of the covariance ring embeddings. */
  mu: number[]
  hasBasis: boolean
  lastZ: number
}

export function normalizeSubspaceConfig(input?: SubspaceConfigInput): SubspaceConfig {
  const merged: SubspaceConfig = {
    windowLength: input?.windowLength ?? DEFAULT_SUBSPACE_CONFIG.windowLength,
    stride: input?.stride ?? DEFAULT_SUBSPACE_CONFIG.stride,
    history: input?.history ?? DEFAULT_SUBSPACE_CONFIG.history,
    rebuild: input?.rebuild ?? DEFAULT_SUBSPACE_CONFIG.rebuild,
    components: input?.components ?? DEFAULT_SUBSPACE_CONFIG.components,
    warmupSize: input?.warmupSize ?? DEFAULT_SUBSPACE_CONFIG.warmupSize,
    minEmbeddings: input?.minEmbeddings ?? DEFAULT_SUBSPACE_CONFIG.minEmbeddings,
  }
  if (!Number.isInteger(merged.windowLength) || merged.windowLength < 8) {
    throw new RangeError('subspace.windowLength must be an integer >= 8')
  }
  if (!Number.isInteger(merged.stride) || merged.stride < 1) {
    throw new RangeError('subspace.stride must be a positive integer')
  }
  if (!Number.isInteger(merged.history) || merged.history < 8) {
    throw new RangeError('subspace.history must be an integer >= 8')
  }
  if (!Number.isInteger(merged.rebuild) || merged.rebuild < 1) {
    throw new RangeError('subspace.rebuild must be a positive integer')
  }
  if (
    !Number.isInteger(merged.components) ||
    merged.components < 1 ||
    merged.components >= merged.windowLength
  ) {
    throw new RangeError('subspace.components must be an integer in [1, windowLength - 1]')
  }
  if (!Number.isInteger(merged.warmupSize) || merged.warmupSize < 8) {
    throw new RangeError('subspace.warmupSize must be an integer >= 8')
  }
  if (!Number.isInteger(merged.minEmbeddings) || merged.minEmbeddings < 1) {
    throw new RangeError('subspace.minEmbeddings must be a positive integer')
  }
  return merged
}

/** Linear-interpolated quantile over an ascending sorted array. */
function sortedQuantile(sorted: number[], q: number): number {
  const pos = q * (sorted.length - 1)
  const lo = Math.floor(pos)
  const hi = Math.ceil(pos)
  if (lo === hi) return sorted[lo]!
  const frac = pos - lo
  return sorted[lo]! * (1 - frac) + sorted[hi]! * frac
}

function insertSorted(sorted: number[], value: number): void {
  let lo = 0
  let hi = sorted.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (sorted[mid]! < value) lo = mid + 1
    else hi = mid
  }
  sorted.splice(lo, 0, value)
}

/**
 * Streaming causal subspace-residual channel.
 */
export class SubspaceResidualChannel {
  private config: SubspaceConfig
  private count = 0
  private warmupSorted: number[] = []
  private normFrozen = false
  private normMedian = 0
  private normScale = 1
  private stream: Float64Array
  private residualWindow: RollingWindow
  private residualRing: Float64Array
  private residualHead = 0
  private residualCount = 0
  private residualSum = 0
  private residualSumSq = 0
  private embeddingCount = 0
  private basis: Float64Array
  private eigMatrix: Float64Array
  private eigValues: Float64Array
  private eigOffDiagonal: Float64Array
  private mu: Float64Array
  private hasBasis = false
  private lastZ = 0
  private temp: Float64Array
  private gram: Float64Array
  private minPeriods: number
  private selected: Int32Array

  constructor(input?: SubspaceConfigInput) {
    this.config = normalizeSubspaceConfig(input)
    const { windowLength, stride, history, components } = this.config
    this.stream = new Float64Array(history * stride + windowLength)
    this.residualWindow = new RollingWindow(history)
    this.residualRing = new Float64Array(history)
    this.temp = new Float64Array(windowLength)
    this.gram = new Float64Array(windowLength * windowLength)
    this.basis = new Float64Array(components * windowLength)
    this.eigMatrix = new Float64Array(windowLength * windowLength)
    this.eigValues = new Float64Array(windowLength)
    this.eigOffDiagonal = new Float64Array(windowLength)
    this.mu = new Float64Array(windowLength)
    this.minPeriods = Math.min(32, history)
    this.selected = new Int32Array(components)
  }

  getConfig(): SubspaceConfig {
    return { ...this.config }
  }

  /**
   * Feed one observation and return the held robust residual z-score.
   * Non-finite inputs leave state untouched and return the held value.
   */
  update(value: number): number {
    if (!Number.isFinite(value)) return this.lastZ
    const { windowLength, stride } = this.config
    const normalized = this.normalizeSample(value)
    const cap = this.stream.length
    this.stream[this.count % cap] = normalized
    this.count += 1
    if (this.count >= windowLength && (this.count - windowLength) % stride === 0) {
      const embedding = (this.count - windowLength) / stride
      this.processEmbedding(embedding)
    }
    return this.lastZ
  }

  private normalizeSample(value: number): number {
    if (this.normFrozen) {
      return (value - this.normMedian) / this.normScale
    }
    insertSorted(this.warmupSorted, value)
    const n = this.warmupSorted.length
    let center: number
    let iqrScale: number
    if (n >= 8) {
      center = sortedQuantile(this.warmupSorted, 0.5)
      const q75 = sortedQuantile(this.warmupSorted, 0.75)
      const q25 = sortedQuantile(this.warmupSorted, 0.25)
      iqrScale = (q75 - q25) / 1.349
    } else {
      let sum = 0
      for (let i = 0; i < n; i++) sum += this.warmupSorted[i]!
      center = sum / n
      let varSum = 0
      for (let i = 0; i < n; i++) {
        const d = this.warmupSorted[i]! - center
        varSum += d * d
      }
      iqrScale = Math.sqrt(varSum / n)
    }
    if (!Number.isFinite(center)) center = 0
    const warmupScale = Number.isFinite(iqrScale) && iqrScale >= 1e-12 ? iqrScale : 1
    if (n >= this.config.warmupSize) {
      // Freeze an affine normaliser once the warmup is complete. When the IQR
      // collapses (mostly-constant prefixes) fall back to the prefix standard
      // deviation, matching the validated reference implementation.
      let frozenScale = iqrScale
      if (!Number.isFinite(frozenScale) || frozenScale < 1e-12) {
        let sum = 0
        for (let i = 0; i < n; i++) sum += this.warmupSorted[i]!
        const mean = sum / n
        let varSum = 0
        for (let i = 0; i < n; i++) {
          const d = this.warmupSorted[i]! - mean
          varSum += d * d
        }
        const sd = Math.sqrt(varSum / n)
        frozenScale = sd > 1e-12 ? sd : 1
      }
      this.normFrozen = true
      this.normMedian = center
      this.normScale = frozenScale
      this.warmupSorted = []
    }
    return (value - center) / warmupScale
  }

  private readStream(sample: number): number {
    const cap = this.stream.length
    return this.stream[((sample % cap) + cap) % cap]!
  }

  private processEmbedding(embedding: number): void {
    const { windowLength, stride, rebuild, components, minEmbeddings } = this.config
    if (embedding < minEmbeddings) {
      this.pushResidual(0)
      this.lastZ = 0
      return
    }
    if ((embedding - minEmbeddings) % rebuild === 0) {
      this.rebuildBasis(embedding)
    }
    const start = embedding * stride
    let normSq = 0
    for (let i = 0; i < windowLength; i++) {
      const b = this.readStream(start + i) - this.mu[i]!
      this.temp[i] = b
      normSq += b * b
    }
    let residual = normSq
    for (let c = 0; c < components; c++) {
      const offset = c * windowLength
      let dot = 0
      for (let i = 0; i < windowLength; i++) dot += this.temp[i]! * this.basis[offset + i]!
      residual -= dot * dot
    }
    if (!Number.isFinite(residual) || residual < 0) residual = 0
    this.pushResidual(residual)
    if (this.residualWindow.size < this.minPeriods) {
      this.lastZ = 0
      return
    }
    const med = this.residualWindow.median()
    const q75 = this.residualWindow.quantile(0.75)
    const q25 = this.residualWindow.quantile(0.25)
    const iqr = (q75 - q25) / 1.349
    // Residuals are only scored once the rolling window holds at least
    // `minPeriods >= 8` samples, so `n - 1 >= 7` always holds here.
    const n = this.residualCount
    const variance = (this.residualSumSq - (this.residualSum * this.residualSum) / n) / (n - 1)
    const sd = variance > 0 ? Math.sqrt(variance) : 0
    const scale = Math.max(iqr, 0.2 * sd, 1e-9)
    let z = (residual - med) / scale
    if (z <= 0) z = 0
    else if (z > 1e6) z = 1e6
    this.lastZ = z
  }

  private pushResidual(value: number): void {
    const history = this.config.history
    if (this.residualCount === history) {
      const old = this.residualRing[this.residualHead]!
      this.residualSum -= old
      this.residualSumSq -= old * old
    } else {
      this.residualCount += 1
    }
    this.residualRing[this.residualHead] = value
    this.residualHead = (this.residualHead + 1) % history
    this.residualSum += value
    this.residualSumSq += value * value
    this.residualSumSq = Math.max(0, this.residualSumSq)
    this.residualWindow.push(value)
  }

  private rebuildBasis(embedding: number): void {
    const { windowLength, stride, history, components } = this.config
    const first = Math.max(0, embedding - history)
    const count = embedding - first
    this.embeddingCount = embedding + 1
    // Component-wise mean of the covariance ring embeddings.
    this.mu.fill(0)
    for (let e = first; e < embedding; e++) {
      const start = e * stride
      for (let i = 0; i < windowLength; i++) {
        this.mu[i] = this.mu[i]! + this.readStream(start + i)
      }
    }
    const invCount = 1 / count
    for (let i = 0; i < windowLength; i++) this.mu[i] = this.mu[i]! * invCount
    // Symmetric Gram matrix Xc^T Xc of mean-centred embeddings.
    this.gram.fill(0)
    for (let e = first; e < embedding; e++) {
      const start = e * stride
      for (let i = 0; i < windowLength; i++) {
        this.temp[i] = this.readStream(start + i) - this.mu[i]!
      }
      for (let i = 0; i < windowLength; i++) {
        const ai = this.temp[i]!
        if (ai === 0) continue
        const row = i * windowLength
        for (let j = i; j < windowLength; j++) {
          this.gram[row + j] = this.gram[row + j]! + ai * this.temp[j]!
        }
      }
    }
    for (let i = 0; i < windowLength; i++) {
      for (let j = 0; j < i; j++) {
        this.gram[i * windowLength + j] = this.gram[j * windowLength + i]!
      }
    }
    this.solveEigenspace(windowLength, components)
    this.hasBasis = true
  }

  /**
   * Symmetric eigendecomposition of the covariance Gram matrix (Householder
   * tridiagonalisation followed by implicit QL rotations) and selection of
   * the `components` largest eigenvectors as the residual-excluded subspace.
   */
  private solveEigenspace(dim: number, k: number): void {
    this.eigMatrix.set(this.gram)
    tridiagonalize(this.eigMatrix, dim, this.eigValues, this.eigOffDiagonal)
    implicitQl(this.eigMatrix, dim, this.eigValues, this.eigOffDiagonal)
    for (let c = 0; c < k; c++) {
      let best = 0
      let bestValue = -Number.POSITIVE_INFINITY
      for (let i = 0; i < dim; i++) {
        const value = this.eigValues[i]!
        if (value >= bestValue) {
          bestValue = value
          best = i
        }
      }
      this.selected[c] = best
      this.eigValues[best] = -Number.POSITIVE_INFINITY
    }
    for (let c = 0; c < k; c++) {
      const column = this.selected[c]!
      const offset = c * dim
      for (let i = 0; i < dim; i++) this.basis[offset + i] = this.eigMatrix[i * dim + column]!
    }
  }

  reset(): void {
    const { windowLength, history, components } = this.config
    this.count = 0
    this.warmupSorted = []
    this.normFrozen = false
    this.normMedian = 0
    this.normScale = 1
    this.stream.fill(0)
    this.residualWindow.reset()
    this.residualRing.fill(0)
    this.residualHead = 0
    this.residualCount = 0
    this.residualSum = 0
    this.residualSumSq = 0
    this.embeddingCount = 0
    this.temp = new Float64Array(windowLength)
    this.gram = new Float64Array(windowLength * windowLength)
    this.basis = new Float64Array(components * windowLength)
    this.eigMatrix = new Float64Array(windowLength * windowLength)
    this.eigValues = new Float64Array(windowLength)
    this.eigOffDiagonal = new Float64Array(windowLength)
    this.mu = new Float64Array(windowLength)
    this.hasBasis = false
    this.lastZ = 0
    this.minPeriods = Math.min(32, history)
  }

  getState(): SubspaceState {
    const cap = this.stream.length
    const streamLen = Math.min(this.count, cap)
    const streamStart = this.count - streamLen
    const stream = new Array<number>(streamLen)
    for (let i = 0; i < streamLen; i++) stream[i] = this.readStream(streamStart + i)
    const residual = this.residualWindow.values()
    return {
      config: { ...this.config },
      count: this.count,
      warmupSorted: [...this.warmupSorted],
      normFrozen: this.normFrozen,
      normMedian: this.normMedian,
      normScale: this.normScale,
      stream,
      embeddingCount: this.embeddingCount,
      residual,
      basis: Array.from(this.basis),
      mu: Array.from(this.mu),
      hasBasis: this.hasBasis,
      lastZ: this.lastZ,
    }
  }

  setState(state?: Partial<SubspaceState> | null): void {
    this.reset()
    if (!state || typeof state !== 'object') return
    let config: SubspaceConfig
    try {
      config = normalizeSubspaceConfig(state.config ?? this.config)
    } catch {
      return
    }
    this.config = config
    const { windowLength, stride, history, components } = config
    this.stream = new Float64Array(history * stride + windowLength)
    this.residualWindow = new RollingWindow(history)
    this.residualRing = new Float64Array(history)
    this.temp = new Float64Array(windowLength)
    this.gram = new Float64Array(windowLength * windowLength)
    this.basis = new Float64Array(components * windowLength)
    this.eigMatrix = new Float64Array(windowLength * windowLength)
    this.eigValues = new Float64Array(windowLength)
    this.eigOffDiagonal = new Float64Array(windowLength)
    this.mu = new Float64Array(windowLength)
    this.minPeriods = Math.min(32, history)
    const count =
      typeof state.count === 'number' && Number.isFinite(state.count) && state.count >= 0
        ? Math.trunc(state.count)
        : 0
    this.count = count
    if (Array.isArray(state.warmupSorted)) {
      const clean = state.warmupSorted.filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
      clean.sort((a, b) => a - b)
      this.warmupSorted = clean.slice(-config.warmupSize)
    }
    this.normFrozen = state.normFrozen === true
    if (typeof state.normMedian === 'number' && Number.isFinite(state.normMedian)) {
      this.normMedian = state.normMedian
    }
    if (typeof state.normScale === 'number' && Number.isFinite(state.normScale) && state.normScale > 0) {
      this.normScale = state.normScale
    }
    if (Array.isArray(state.stream)) {
      const tail = state.stream
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        .slice(-this.stream.length)
      const start = count - tail.length
      const cap = this.stream.length
      for (let i = 0; i < tail.length; i++) {
        const sample = start + i
        if (sample >= 0) this.stream[((sample % cap) + cap) % cap] = tail[i]!
      }
    }
    if (Array.isArray(state.residual)) {
      const clean = state.residual
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        .slice(-history)
      for (let i = 0; i < clean.length; i++) {
        const v = clean[i]!
        this.residualWindow.push(v)
        this.residualRing[this.residualHead] = v
        this.residualHead = (this.residualHead + 1) % history
        this.residualSum += v
        this.residualSumSq += v * v
      }
      this.residualCount = clean.length
    }
    if (
      typeof state.embeddingCount === 'number' &&
      Number.isFinite(state.embeddingCount) &&
      state.embeddingCount >= 0
    ) {
      this.embeddingCount = Math.trunc(state.embeddingCount)
    }
    if (
      Array.isArray(state.basis) &&
      state.basis.length === components * windowLength &&
      state.basis.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      this.basis.set(state.basis)
    }
    if (
      Array.isArray(state.mu) &&
      state.mu.length === windowLength &&
      state.mu.every((v) => typeof v === 'number' && Number.isFinite(v))
    ) {
      this.mu.set(state.mu)
    }
    this.hasBasis = state.hasBasis === true
    if (typeof state.lastZ === 'number' && Number.isFinite(state.lastZ) && state.lastZ >= 0) {
      this.lastZ = state.lastZ
    }
  }
}

/**
 * Householder reduction of a real symmetric matrix to tridiagonal form.
 * `matrix` is row-major n x n and is overwritten on exit by the orthogonal
 * transformation; `diagonal` and `offDiagonal` hold the tridiagonal entries.
 */
function tridiagonalize(
  matrix: Float64Array,
  n: number,
  diagonal: Float64Array,
  offDiagonal: Float64Array,
): void {
  for (let i = n - 1; i > 0; i--) {
    const l = i - 1
    let h = 0
    let scale = 0
    if (l > 0) {
      for (let k = 0; k <= l; k++) scale += Math.abs(matrix[i * n + k]!)
      if (scale === 0) {
        offDiagonal[i] = matrix[i * n + l]!
      } else {
        for (let k = 0; k <= l; k++) {
          const v = matrix[i * n + k]! / scale
          matrix[i * n + k] = v
          h += v * v
        }
        let f = matrix[i * n + l]!
        const g = f >= 0 ? -Math.sqrt(h) : Math.sqrt(h)
        offDiagonal[i] = scale * g
        h -= f * g
        matrix[i * n + l] = f - g
        f = 0
        for (let j = 0; j <= l; j++) {
          matrix[j * n + i] = matrix[i * n + j]! / h
          let sum = 0
          for (let k = 0; k <= j; k++) sum += matrix[j * n + k]! * matrix[i * n + k]!
          for (let k = j + 1; k <= l; k++) sum += matrix[k * n + j]! * matrix[i * n + k]!
          offDiagonal[j] = sum / h
          f += offDiagonal[j]! * matrix[i * n + j]!
        }
        const hh = f / (h + h)
        for (let j = 0; j <= l; j++) {
          const fj = matrix[i * n + j]!
          const gj = offDiagonal[j]! - hh * fj
          offDiagonal[j] = gj
          for (let k = 0; k <= j; k++) {
            matrix[j * n + k] = matrix[j * n + k]! - (fj * offDiagonal[k]! + gj * matrix[i * n + k]!)
          }
        }
      }
    } else {
      offDiagonal[i] = matrix[i * n + l]!
    }
    diagonal[i] = h
  }
  diagonal[0] = 0
  offDiagonal[0] = 0
  for (let i = 0; i < n; i++) {
    const l = i - 1
    if (diagonal[i] !== 0) {
      for (let j = 0; j <= l; j++) {
        let sum = 0
        for (let k = 0; k <= l; k++) sum += matrix[i * n + k]! * matrix[k * n + j]!
        for (let k = 0; k <= l; k++) matrix[k * n + j] = matrix[k * n + j]! - sum * matrix[k * n + i]!
      }
    }
    diagonal[i] = matrix[i * n + i]!
    matrix[i * n + i] = 1
    for (let j = 0; j <= l; j++) {
      matrix[j * n + i] = 0
      matrix[i * n + j] = 0
    }
  }
}

/**
 * Implicit QL algorithm for the eigenvalues and eigenvectors of a symmetric
 * tridiagonal matrix produced by `tridiagonalize`. Eigenvectors are returned
 * as columns of `matrix` (row-major n x n).
 */
function implicitQl(
  matrix: Float64Array,
  n: number,
  diagonal: Float64Array,
  offDiagonal: Float64Array,
): void {
  for (let i = 1; i < n; i++) offDiagonal[i - 1] = offDiagonal[i]!
  offDiagonal[n - 1] = 0
  for (let l = 0; l < n; l++) {
    let iterations = 0
    for (;;) {
      let m = l
      for (; m < n - 1; m++) {
        const dd = Math.abs(diagonal[m]!) + Math.abs(diagonal[m + 1]!)
        if (Math.abs(offDiagonal[m]!) + dd === dd) break
      }
      if (m === l) break
      if (iterations++ > 60) break
      let g = (diagonal[l + 1]! - diagonal[l]!) / (2 * offDiagonal[l]!)
      let r = Math.hypot(g, 1)
      g = diagonal[m]! - diagonal[l]! + offDiagonal[l]! / (g + (g >= 0 ? r : -r))
      let s = 1
      let c = 1
      let p = 0
      let decoupled = false
      for (let i = m - 1; i >= l; i--) {
        const f = s * offDiagonal[i]!
        const b = c * offDiagonal[i]!
        r = Math.hypot(f, g)
        offDiagonal[i + 1] = r
        if (r === 0) {
          diagonal[i + 1] = diagonal[i + 1]! - p
          offDiagonal[m] = 0
          decoupled = true
          break
        }
        s = f / r
        c = g / r
        g = diagonal[i + 1]! - p
        r = (diagonal[i]! - g) * s + 2 * c * b
        p = s * r
        diagonal[i + 1] = g + p
        g = c * r - b
        for (let k = 0; k < n; k++) {
          const left = matrix[k * n + i]!
          const right = matrix[k * n + i + 1]!
          matrix[k * n + i + 1] = s * left + c * right
          matrix[k * n + i] = c * left - s * right
        }
      }
      if (decoupled) continue
      diagonal[l] = diagonal[l]! - p
      offDiagonal[l] = g
      offDiagonal[m] = 0
    }
  }
}

/**
 * Symmetric eigendecomposition helper exposed for verification. Returns the
 * eigenvalues in `values` and eigenvectors as columns of the row-major
 * `vectors` matrix.
 */
export function symmetricEigen(matrix: Float64Array, n: number): { values: Float64Array; vectors: Float64Array } {
  if (matrix.length !== n * n) throw new RangeError('matrix length must be n * n')
  const vectors = new Float64Array(matrix)
  const values = new Float64Array(n)
  const offDiagonal = new Float64Array(n)
  tridiagonalize(vectors, n, values, offDiagonal)
  implicitQl(vectors, n, values, offDiagonal)
  return { values, vectors }
}
