/**
 * Causal prototype-novelty channel.
 *
 * Detects recurring local patterns with a compact online adaptive-resonance
 * (fuzzy ART) memory. Raw samples are decimated into a low-rate stream, encoded
 * as quantized level windows plus their Haar detail coefficients, and compared
 * against learned prototypes. A point receives a novelty confidence only when
 * the current pattern has no resonant prototype (or a deliberately milder match
 * emerges after masking), which makes the channel sparse and complementary to
 * the continuous robust residual scores.
 *
 * Design notes:
 *   - All statistics use past observations only. The quantization range is
 *     learned during the warmup window and then held fixed so prototype
 *     geometry remains stable while still bounding values to [0, 1].
 *   - Memory is bounded by `maxCategories` prototypes and all state is
 *     serializable so stream checkpoints reproduce future outputs exactly.
 *   - The adaptive vigilance bounds follow the online resonance scheme: the
 *     upper bound tracks the mean match of recent prototypes while the lower
 *     bound adapts to recent similarity minima and anomaly similarity levels.
 *
 * @module detect/novelty
 */

/** Configuration of the causal prototype-novelty channel. */
export interface NoveltyConfig {
  /** Decimation stride: one novelty update every `step` raw samples. */
  step: number
  /** Even length (>= 4) of the downsampled pattern window. */
  window: number
  /** Number of warmup updates used to learn prototypes and the value range. */
  warmupWindows: number
  /** Quantization levels over [0, 1]. */
  levels: number
  /** Dead-band around the running median level. */
  chomp: number
  /** Initial vigilance (similarity threshold) for prototype matching. */
  initialRho: number
  /** Upper bound on stored prototypes; oldest prototypes are recycled. */
  maxCategories: number
}

export const DEFAULT_NOVELTY_CONFIG: NoveltyConfig = {
  step: 8,
  window: 8,
  warmupWindows: 100,
  levels: 80,
  chomp: 0.04,
  initialRho: 0.8,
  maxCategories: 2048,
}

export type NoveltyConfigInput = Partial<NoveltyConfig>

/**
 * One scale of a multi-scale prototype-novelty ensemble.
 *
 * `weight` is a relative mixing weight: the ensemble emits a weighted average
 * of its channel confidences in [0, 1], and the detector-level
 * `weights.novelty` then scales that combined confidence. The default pairs a
 * finer dead-band (step 8, chomp 0.04) with a coarser, longer-warmup scale
 * (step 12, warmup 120) so short and slow pattern changes are both covered.
 */
export interface NoveltyScaleConfig {
  config: NoveltyConfig
  weight: number
}

/** Configuration of the multi-scale prototype-novelty ensemble. */
export interface NoveltyEnsembleConfig {
  scales: NoveltyScaleConfig[]
}

/** Partial input accepted by the ensemble; a bare channel config is also allowed. */
export interface NoveltyEnsembleConfigInput {
  scales?: Array<{
    config?: NoveltyConfigInput
    weight?: number
  }>
}

export const DEFAULT_NOVELTY_ENSEMBLE_CONFIG: NoveltyEnsembleConfig = {
  scales: [
    { config: { ...DEFAULT_NOVELTY_CONFIG }, weight: 4 },
    {
      config: {
        step: 12,
        window: 8,
        warmupWindows: 120,
        levels: 80,
        chomp: 0.075,
        initialRho: 0.8,
        maxCategories: 2048,
      },
      weight: 1,
    },
  ],
}

/** Serializable state of the prototype-novelty ensemble. */
export interface NoveltyEnsembleState {
  config: NoveltyEnsembleConfig
  channels: NoveltyState[]
}

/** Serializable state of the prototype memory. */
export interface PrototypeArtState {
  prototypes: number[][]
  norms: number[]
  nextEvict: number
  rhoLb: number
  rhoUb: number
  lastA: number
  lastAe: number
}

/** Serializable state of the novelty channel. */
export interface NoveltyState {
  config: NoveltyConfig
  i: number
  dsi: number
  dsRing: number[]
  dsHead: number
  dsMovingAverage: number
  warmRange: [number, number] | null
  medBin: number[]
  medLevel: number
  belowMed: number
  aboveMed: number
  fWindow: number[]
  warmupFeatures: number[][]
  art: PrototypeArtState | null
  maskAfterCat: boolean
  noNewCatCount: number
  simWindow: number[]
  simDiffWindow: number[]
  anomalySimSum: number
  anomalySimCount: number
  anomalySimLast: number
  lastAnomalyI: number
  lastAnomalySim: number
  lastRhoUpdateI: number
  rhoUbMeanSum: number
  rhoUbMeanCount: number
}

const SQRT2 = Math.SQRT2

/** Validate and merge a partial novelty configuration. */
export function normalizeNoveltyConfig(input?: NoveltyConfigInput): NoveltyConfig {
  const merged: NoveltyConfig = {
    step: input?.step ?? DEFAULT_NOVELTY_CONFIG.step,
    window: input?.window ?? DEFAULT_NOVELTY_CONFIG.window,
    warmupWindows: input?.warmupWindows ?? DEFAULT_NOVELTY_CONFIG.warmupWindows,
    levels: input?.levels ?? DEFAULT_NOVELTY_CONFIG.levels,
    chomp: input?.chomp ?? DEFAULT_NOVELTY_CONFIG.chomp,
    initialRho: input?.initialRho ?? DEFAULT_NOVELTY_CONFIG.initialRho,
    maxCategories: input?.maxCategories ?? DEFAULT_NOVELTY_CONFIG.maxCategories,
  }
  if (!Number.isInteger(merged.step) || merged.step < 1) {
    throw new RangeError('novelty.step must be a positive integer')
  }
  if (!Number.isInteger(merged.window) || merged.window < 4 || merged.window % 2 !== 0) {
    throw new RangeError('novelty.window must be an even integer >= 4')
  }
  if (!Number.isInteger(merged.warmupWindows) || merged.warmupWindows < merged.window + 1) {
    throw new RangeError('novelty.warmupWindows must be an integer >= window + 1')
  }
  if (!Number.isInteger(merged.levels) || merged.levels < 2) {
    throw new RangeError('novelty.levels must be an integer >= 2')
  }
  if (!Number.isFinite(merged.chomp) || merged.chomp < 0 || merged.chomp > 1) {
    throw new RangeError('novelty.chomp must be within [0, 1]')
  }
  if (!Number.isFinite(merged.initialRho) || merged.initialRho <= 0 || merged.initialRho > 1) {
    throw new RangeError('novelty.initialRho must be within (0, 1]')
  }
  if (!Number.isInteger(merged.maxCategories) || merged.maxCategories < 1) {
    throw new RangeError('novelty.maxCategories must be a positive integer')
  }
  return merged
}

function cloneNoveltyEnsembleConfig(config: NoveltyEnsembleConfig): NoveltyEnsembleConfig {
  return { scales: config.scales.map((s) => ({ config: { ...s.config }, weight: s.weight })) }
}

function sameNoveltyConfig(a: NoveltyConfig, b: NoveltyConfig): boolean {
  return (
    a.step === b.step &&
    a.window === b.window &&
    a.warmupWindows === b.warmupWindows &&
    a.levels === b.levels &&
    a.chomp === b.chomp &&
    a.initialRho === b.initialRho &&
    a.maxCategories === b.maxCategories
  )
}

function sameNoveltyEnsembleConfig(a: NoveltyEnsembleConfig, b: NoveltyEnsembleConfig): boolean {
  return (
    a.scales.length === b.scales.length &&
    a.scales.every(
      (scale, i) =>
        scale.weight === b.scales[i]!.weight && sameNoveltyConfig(scale.config, b.scales[i]!.config),
    )
  )
}

/**
 * Validate and merge a novelty ensemble configuration. A bare single-channel
 * config is accepted for backward compatibility and wrapped as one scale.
 */
export function normalizeNoveltyEnsembleConfig(
  input?: NoveltyConfigInput | NoveltyEnsembleConfigInput,
): NoveltyEnsembleConfig {
  if (!input) return cloneNoveltyEnsembleConfig(DEFAULT_NOVELTY_ENSEMBLE_CONFIG)
  if ('scales' in input) {
    const scales = input.scales
    if (!Array.isArray(scales) || scales.length === 0) {
      throw new RangeError('novelty.scales must be a non-empty array')
    }
    if (scales.length > 16) {
      throw new RangeError('novelty.scales supports at most 16 scales')
    }
    return {
      scales: scales.map((scale, index) => {
        if (!scale || typeof scale !== 'object') {
          throw new RangeError(`novelty.scales[${index}] must be an object`)
        }
        const weight = scale.weight ?? 1
        if (!Number.isFinite(weight) || weight <= 0) {
          throw new RangeError(`novelty.scales[${index}].weight must be positive`)
        }
        return { config: normalizeNoveltyConfig(scale.config), weight }
      }),
    }
  }
  return { scales: [{ config: normalizeNoveltyConfig(input as NoveltyConfigInput), weight: 1 }] }
}

/** Round half to even, matching the reference fuzzy-ART quantization. */
function roundHalfEven(value: number): number {
  const floor = Math.floor(value)
  const diff = value - floor
  if (diff > 0.5) return floor + 1
  if (diff < 0.5) return floor
  return floor % 2 === 0 ? floor : floor + 1
}

function l1Norm(values: number[]): number {
  let sum = 0
  for (let i = 0; i < values.length; i++) sum += Math.abs(values[i]!)
  return sum
}

function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0
  let na = 0
  let nb = 0
  for (let i = 0; i < a.length; i++) {
    const x = a[i]!
    const y = b[i]!
    dot += x * y
    na += x * x
    nb += y * y
  }
  const nt1 = Math.sqrt(na)
  const nt2 = Math.sqrt(nb)
  if (nt1 === 0) return 1 - nt2
  if (nt2 === 0) return 1 - nt1
  return dot / (nt1 * nt2)
}

/**
 * Fuzzy ART prototype memory with complement coding.
 *
 * Prototypes store vectors of length `2 * dim` with values in [0, 1].
 * Similarity is the standard fuzzy intersection activation weighted by an
 * energy similarity term.
 */
class FuzzyArt {
  private readonly dim: number
  private readonly maxCategories: number
  private prototypes: number[][] = []
  private norms: number[] = []
  private nextEvict = 0
  rhoLb: number
  rhoUb: number
  lastA = 0
  lastAe = 0

  constructor(dim: number, maxCategories: number, rhoLb = 0, rhoUb = 0) {
    this.dim = dim
    this.maxCategories = maxCategories
    this.rhoLb = rhoLb
    this.rhoUb = rhoUb
  }

  private addPrototype(complement: number[]): void {
    const norm = l1Norm(complement)
    if (this.prototypes.length < this.maxCategories) {
      this.prototypes.push(complement.slice())
      this.norms.push(norm)
      return
    }
    const slot = this.nextEvict
    this.prototypes[slot] = complement.slice()
    this.norms[slot] = norm
    this.nextEvict = (this.nextEvict + 1) % this.maxCategories
  }

  /**
   * Train on one input vector (length `dim`) in [0, 1].
   * Returns -1 when no resonant category exists, 1 otherwise.
   */
  train(x: number[], learning: boolean): number {
    const complement = new Array<number>(this.dim * 2)
    for (let i = 0; i < this.dim; i++) {
      complement[i] = x[i]!
      complement[this.dim + i] = 1 - x[i]!
    }
    if (this.prototypes.length === 0) {
      // The initial category is an all-ones template, matching the fuzzy ART
      // convention; the first sample only initializes but does not commit.
      this.prototypes.push(new Array<number>(this.dim * 2).fill(1))
      this.norms.push(this.dim * 2)
      this.lastA = 0
      this.lastAe = 0
      return 1
    }
    const count = this.prototypes.length
    const matches = new Array<number>(count)
    const energies = new Array<number>(count)
    const dimComp = this.dim * 2
    const lastLow = this.dim - 1
    const lastHigh = dimComp - 1
    for (let c = 0; c < count; c++) {
      const proto = this.prototypes[c]!
      let sumEm = 0
      for (let j = 0; j < dimComp; j++) {
        const v = complement[j]!
        const w = proto[j]!
        sumEm += v < w ? v : w
      }
      let denomW = this.norms[c]!
      if (denomW === 0) denomW = 0.001
      const featureSim = sumEm / denomW
      const emLow = Math.min(complement[lastLow]!, proto[lastLow]!)
      const emHigh = Math.min(complement[lastHigh]!, proto[lastHigh]!)
      const wLow = proto[lastLow]!
      const wHigh = proto[lastHigh]!
      const denomE = Math.abs(wLow) + Math.abs(wHigh)
      const energySim =
        denomE === 0 ? 0 : (Math.abs(emLow) + Math.abs(emHigh)) / denomE
      matches[c] = featureSim * featureSim * featureSim * energySim * energySim
      energies[c] = energySim
    }
    const order = new Array<number>(count)
    for (let c = 0; c < count; c++) order[c] = c
    order.sort((a, b) => matches[b]! - matches[a]! || a - b)

    let maxBmu = 0
    let maxEnergy = 0
    let mismatch = true
    for (let k = 0; k < count; k++) {
      const bmu = order[k]!
      const m = matches[bmu]!
      if (m > maxBmu) {
        maxEnergy = energies[bmu]!
        maxBmu = m
      }
      if (!learning) {
        continue
      }
      if (m >= this.rhoUb) {
        // Fast commit: adopt the fuzzy intersection into the prototype.
        const proto = this.prototypes[bmu]!
        let norm = 0
        for (let j = 0; j < dimComp; j++) {
          const v = complement[j]!
          const next = v < proto[j]! ? v : proto[j]!
          proto[j] = next
          norm += Math.abs(next)
        }
        this.norms[bmu] = norm
        mismatch = false
        continue
      }
      if (m >= this.rhoLb && mismatch) {
        // Mild resonance: commit the current sample as a fresh category.
        this.addPrototype(complement)
        mismatch = false
        break
      }
      break
    }
    this.lastA = maxBmu
    this.lastAe = maxEnergy
    if (mismatch && learning) {
      this.addPrototype(complement)
      return -1
    }
    return mismatch ? -1 : 1
  }

  getState(): PrototypeArtState {
    return {
      prototypes: this.prototypes.map((p) => [...p]),
      norms: [...this.norms],
      nextEvict: this.nextEvict,
      rhoLb: this.rhoLb,
      rhoUb: this.rhoUb,
      lastA: this.lastA,
      lastAe: this.lastAe,
    }
  }

  setState(state: PrototypeArtState): void {
    const protoDim = this.dim * 2
    this.prototypes = (Array.isArray(state.prototypes) ? state.prototypes : [])
      .filter((p) => Array.isArray(p) && p.length === protoDim)
      .slice(0, this.maxCategories)
      .map((p) =>
        p.map((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)),
      )
    this.norms = this.prototypes.map((p, idx) => {
      const stored = state.norms?.[idx]
      return typeof stored === 'number' && Number.isFinite(stored) && stored >= 0 ? stored : l1Norm(p)
    })
    const evict = typeof state.nextEvict === 'number' && Number.isFinite(state.nextEvict) ? state.nextEvict : 0
    this.nextEvict =
      ((Math.trunc(evict) % this.maxCategories) + this.maxCategories) % this.maxCategories
    this.rhoLb = Number.isFinite(state.rhoLb) ? state.rhoLb : 0
    this.rhoUb = Number.isFinite(state.rhoUb) ? state.rhoUb : 0
    this.lastA = Number.isFinite(state.lastA) ? state.lastA : 0
    this.lastAe = Number.isFinite(state.lastAe) ? state.lastAe : 0
  }
}

/**
 * Causal prototype-novelty detector.
 */
export class PrototypeNoveltyChannel {
  private config: NoveltyConfig
  private i = 1
  private dsi = 1
  private dsRing: number[]
  private dsHead = 0
  private dsMovingAverage = 0
  private warmRange: [number, number] | null = null
  private medBin: number[]
  private medLevel = 0
  private belowMed = 0
  private aboveMed = 0
  private fWindow: number[]
  private warmupFeatures: number[][] = []
  private art: FuzzyArt | null = null
  private maskAfterCat = false
  private noNewCatCount = 0
  private simWindow: number[]
  private simDiffWindow: number[]
  private anomalySimSum = 0
  private anomalySimCount = 0
  private anomalySimLast = 0
  private lastAnomalyI = 0
  private lastAnomalySim = 0
  private lastRhoUpdateI = 0
  private rhoUbMeanSum = 0
  private rhoUbMeanCount = 0
  private maskRhoAfterAnomaly: number

  constructor(input?: NoveltyConfigInput) {
    this.config = normalizeNoveltyConfig(input)
    this.maskRhoAfterAnomaly = this.config.window * 1.5
    this.dsRing = new Array<number>(this.config.step).fill(0)
    this.medBin = new Array<number>(this.config.levels + 1).fill(0)
    this.fWindow = new Array<number>(this.config.window).fill(0)
    this.simWindow = new Array<number>(Math.floor(this.config.warmupWindows / 2) + 1).fill(1)
    this.simDiffWindow = new Array<number>(this.config.warmupWindows + 1).fill(0)
  }

  /** Current configuration (read-only copy). */
  getConfig(): NoveltyConfig {
    return { ...this.config }
  }

  /**
   * Feed one finite observation. Returns a novelty confidence in [0, 1],
   * non-zero only on decimation updates where a novel pattern occurs.
   */
  update(value: number): number {
    if (!Number.isFinite(value)) return 0
    const i = this.i
    this.dsRing[this.dsHead] = value
    this.dsHead = (this.dsHead + 1) % this.config.step
    let anomaly = 0
    if (i % this.config.step === 0) {
      anomaly = this.processDownsampled()
    }
    this.i += 1
    return anomaly
  }

  private processDownsampled(): number {
    const step = this.config.step
    let mean = 0
    let max = -Infinity
    let min = Infinity
    for (let j = 0; j < step; j++) {
      const v = this.dsRing[j]!
      mean += v
      if (v > max) max = v
      if (v < min) min = v
    }
    mean /= step
    if (this.dsi === 1) this.dsMovingAverage = mean
    this.dsMovingAverage = (this.dsMovingAverage + mean) / 2
    let ds =
      Math.abs(max - this.dsMovingAverage) < Math.abs(min - this.dsMovingAverage) ? min : max
    if (Math.abs(ds - mean) < 0.1 * mean) ds = mean

    // Normalize into [0, 1] with the range learned during warmup.
    if (this.warmRange === null) {
      this.warmRange = [ds, ds]
    } else if (this.dsi <= this.config.warmupWindows) {
      if (ds < this.warmRange[0]) this.warmRange[0] = ds
      if (ds > this.warmRange[1]) this.warmRange[1] = ds
    }
    const range = this.warmRange[1] - this.warmRange[0]
    let normalized = range === 0 ? 0.5 : (ds - this.warmRange[0]) / range
    if (normalized < 0) normalized = 0
    if (normalized > 1) normalized = 1

    // Quantization plus running-median dead-band (chomp).
    const levels = this.config.levels
    const level = roundHalfEven(normalized * levels)
    normalized = level / levels
    this.medBin[level]! += 1
    const medPos = Math.floor(this.dsi / 2)
    if (this.dsi === 1) this.medLevel = level
    if (this.medLevel > level) this.belowMed += 1
    else if (this.medLevel < level) this.aboveMed += 1
    if (medPos < this.aboveMed) {
      this.belowMed += this.medBin[this.medLevel]!
      this.medLevel += 1
      while (this.medLevel < levels && this.medBin[this.medLevel] === 0) this.medLevel += 1
      this.aboveMed -= this.medBin[this.medLevel]!
    } else if (medPos < this.belowMed) {
      this.aboveMed += this.medBin[this.medLevel]!
      this.medLevel -= 1
      while (this.medLevel > 0 && this.medBin[this.medLevel] === 0) this.medLevel -= 1
      this.belowMed -= this.medBin[this.medLevel]!
    }
    const med = this.medLevel / levels
    if (Math.abs(normalized - med) < this.config.chomp) normalized = med

    this.fWindow.shift()
    this.fWindow.push(normalized)
    const { window } = this.config
    const features = new Array<number>(window * 2).fill(0)
    if (this.dsi >= window) {
      let fMin = Infinity
      let fMax = -Infinity
      for (let j = 0; j < window; j++) {
        const v = this.fWindow[j]!
        if (v < fMin) fMin = v
        if (v > fMax) fMax = v
      }
      const fRange = fMax - fMin
      const dw = new Array<number>(window)
      for (let j = 0; j < window; j++) {
        dw[j] = fRange === 0 ? 0 : (this.fWindow[j]! - fMin) / fRange
      }
      const half = window / 2
      const fw = new Array<number>(window)
      let wMin = Infinity
      let wMax = -Infinity
      for (let j = 0; j < half; j++) {
        const even = dw[2 * j]!
        const odd = dw[2 * j + 1]!
        const approx = (even + odd) / SQRT2
        const detail = (even - odd) / SQRT2
        fw[j] = approx
        fw[half + j] = detail
        if (approx < wMin) wMin = approx
        if (approx > wMax) wMax = approx
        if (detail < wMin) wMin = detail
      }
      const wRange = wMax - wMin
      for (let j = 0; j < window; j++) {
        features[j] = wRange === 0 ? 0 : (fw[j]! - wMin) / wRange
      }
      for (let j = 0; j < window; j++) features[window + j] = this.fWindow[j]!
    }
    const anomaly = this.processFeatures(features, this.dsi)
    this.dsi += 1
    return anomaly
  }

  private processFeatures(features: number[], index: number): number {
    const { warmupWindows } = this.config
    if (index <= warmupWindows) {
      this.warmupFeatures.push(features)
      if (index === warmupWindows) this.finishWarmup()
      return 0
    }
    return this.detect(features, index)
  }

  private finishWarmup(): void {
    const { window, maxCategories } = this.config
    const dim = window * 2
    const art = new FuzzyArt(dim, maxCategories)
    const columns: number[][] = []
    for (let j = window - 1; j < this.warmupFeatures.length; j++) {
      columns.push(this.warmupFeatures[j]!)
    }
    const rho = this.initRho(columns, dim, maxCategories)
    art.rhoLb = rho
    art.rhoUb = rho
    this.art = art
    for (let fi = 0; fi < this.warmupFeatures.length; fi++) {
      this.detect(this.warmupFeatures[fi]!, fi + 1)
    }
    this.warmupFeatures = []
  }

  private initRho(columns: number[][], dim: number, maxCategories: number): number {
    const lengthx = columns.length
    const sim = Array.from({ length: lengthx }, () => new Array<number>(lengthx).fill(1))
    for (let i = 0; i < lengthx; i++) {
      for (let j = 0; j < i; j++) {
        const s = cosineSimilarity(columns[i]!, columns[j]!)
        sim[i]![j] = s
        sim[j]![i] = s
      }
    }
    const sums = new Array<number>(lengthx).fill(0)
    for (let i = 0; i < lengthx; i++) {
      for (let j = 0; j < lengthx; j++) sums[i]! += sim[i]![j]!
    }
    const order = new Array<number>(lengthx)
    for (let i = 0; i < lengthx; i++) order[i] = i
    order.sort((a, b) => sums[a]! - sums[b]! || a - b)
    const temp = new FuzzyArt(dim, maxCategories, this.config.initialRho, this.config.initialRho)
    const activations: number[] = []
    for (const idx of order) {
      temp.train(columns[idx]!, true)
      activations.push(temp.lastA)
    }
    const start = Math.floor(activations.length / 2)
    let sum = 0
    for (let k = start; k < activations.length; k++) sum += activations[k]!
    return sum / (activations.length - start)
  }

  private confidence(featureSim: number, energySim: number): number {
    const art = this.art!
    const fs = Math.min(0.999, featureSim)
    const denom = 1 - fs
    const ub = (denom - (1 - art.rhoUb)) / denom
    const lb = (denom - (1 - art.rhoLb)) / denom
    const raw = (ub * 0.35 + lb * 0.65) + (1 - energySim) * 1.5
    const capped = Math.max(0, Math.min(1, raw))
    return Math.round(capped * 1e6) / 1e6
  }

  private detect(features: number[], index: number): number {
    const { window, warmupWindows } = this.config
    const art = this.art!
    const updateRhoAfterAnomaly = index - this.lastAnomalyI === this.maskRhoAfterAnomaly
    const updateRhoForTrend =
      index - this.lastRhoUpdateI >= Math.floor(warmupWindows / 2)
    const maskAfterAnomaly = index - this.lastAnomalyI <= this.maskRhoAfterAnomaly
    if (index > warmupWindows + this.maskRhoAfterAnomaly && this.maskAfterCat) {
      if (this.noNewCatCount >= this.maskRhoAfterAnomaly) this.maskAfterCat = false
    }
    let cat: number
    if (index < window) {
      art.train(features, false)
      cat = -1
    } else {
      cat = art.train(features, true)
    }
    this.noNewCatCount = cat === -1 ? 0 : this.noNewCatCount + 1
    const aI = art.lastA
    this.rhoUbMeanSum += aI
    this.rhoUbMeanCount += 1
    this.simWindow.push(aI)
    const simWindowMax = Math.floor(warmupWindows / 2) + 1
    if (this.simWindow.length > simWindowMax) this.simWindow.shift()
    this.simDiffWindow.push(art.rhoUb - aI)
    if (this.simDiffWindow.length > warmupWindows + 1) this.simDiffWindow.shift()
    if (
      index - this.lastAnomalyI < this.maskRhoAfterAnomaly &&
      this.anomalySimCount > 0 &&
      aI < this.anomalySimLast
    ) {
      this.anomalySimSum += aI - this.anomalySimLast
      this.anomalySimLast = aI
    }
    const maskingAnomaly = this.maskAfterCat || maskAfterAnomaly
    const belowLast = aI < this.lastAnomalySim * (maskAfterAnomaly ? 0.9 : 0.7)
    const anomalyWithCat = cat === -1 && (!maskingAnomaly || belowLast)
    let anomaly = 0
    if (index > warmupWindows && anomalyWithCat) {
      anomaly = this.confidence(aI, art.lastAe)
      this.anomalySimSum += aI
      this.anomalySimCount += 1
      this.anomalySimLast = aI
      this.lastAnomalySim = aI
      this.lastAnomalyI = index
    }
    this.maskAfterCat = cat === -1 || this.maskAfterCat
    if (index > warmupWindows && (updateRhoAfterAnomaly || updateRhoForTrend)) {
      let minSim = Infinity
      for (let k = 0; k < this.simWindow.length; k++) {
        if (this.simWindow[k]! < minSim) minSim = this.simWindow[k]!
      }
      const newRhoUb = Math.min(0.97, this.rhoUbMeanSum / this.rhoUbMeanCount)
      const prevRhoLb = art.rhoLb
      let newRhoLb: number
      if (prevRhoLb <= minSim) {
        newRhoLb = prevRhoLb + (minSim - prevRhoLb) * 0.19
      } else {
        let decr = 0
        if (index > warmupWindows * 2) {
          let sum = 0
          let count = 0
          for (let k = 0; k < this.simDiffWindow.length; k++) {
            const v = this.simDiffWindow[k]!
            if (v > 0.05) {
              sum += Math.min(0.37, v)
              count += 1
            }
          }
          if (count > 0) decr = sum / count
        }
        decr = Math.max(0.01, decr)
        newRhoLb = prevRhoLb - decr / 2
        if (this.anomalySimCount > 0) {
          newRhoLb = Math.max(this.anomalySimSum / this.anomalySimCount, newRhoLb)
        }
      }
      newRhoLb = Math.min(newRhoUb, newRhoLb)
      art.rhoLb = newRhoLb
      art.rhoUb = newRhoUb
      this.lastRhoUpdateI = index
      this.maskAfterCat = true
    }
    return anomaly
  }

  reset(): void {
    this.i = 1
    this.dsi = 1
    this.dsRing = new Array<number>(this.config.step).fill(0)
    this.dsHead = 0
    this.dsMovingAverage = 0
    this.warmRange = null
    this.medBin = new Array<number>(this.config.levels + 1).fill(0)
    this.medLevel = 0
    this.belowMed = 0
    this.aboveMed = 0
    this.fWindow = new Array<number>(this.config.window).fill(0)
    this.warmupFeatures = []
    this.art = null
    this.maskAfterCat = false
    this.noNewCatCount = 0
    this.simWindow = new Array<number>(Math.floor(this.config.warmupWindows / 2) + 1).fill(1)
    this.simDiffWindow = new Array<number>(this.config.warmupWindows + 1).fill(0)
    this.anomalySimSum = 0
    this.anomalySimCount = 0
    this.anomalySimLast = 0
    this.lastAnomalyI = 0
    this.lastAnomalySim = 0
    this.lastRhoUpdateI = 0
    this.rhoUbMeanSum = 0
    this.rhoUbMeanCount = 0
  }

  getState(): NoveltyState {
    return {
      config: { ...this.config },
      i: this.i,
      dsi: this.dsi,
      dsRing: [...this.dsRing],
      dsHead: this.dsHead,
      dsMovingAverage: this.dsMovingAverage,
      warmRange: this.warmRange ? [this.warmRange[0], this.warmRange[1]] : null,
      medBin: [...this.medBin],
      medLevel: this.medLevel,
      belowMed: this.belowMed,
      aboveMed: this.aboveMed,
      fWindow: [...this.fWindow],
      warmupFeatures: this.warmupFeatures.map((f) => [...f]),
      art: this.art ? this.art.getState() : null,
      maskAfterCat: this.maskAfterCat,
      noNewCatCount: this.noNewCatCount,
      simWindow: [...this.simWindow],
      simDiffWindow: [...this.simDiffWindow],
      anomalySimSum: this.anomalySimSum,
      anomalySimCount: this.anomalySimCount,
      anomalySimLast: this.anomalySimLast,
      lastAnomalyI: this.lastAnomalyI,
      lastAnomalySim: this.lastAnomalySim,
      lastRhoUpdateI: this.lastRhoUpdateI,
      rhoUbMeanSum: this.rhoUbMeanSum,
      rhoUbMeanCount: this.rhoUbMeanCount,
    }
  }

  setState(state: Partial<NoveltyState> | undefined): void {
    if (!state) {
      this.reset()
      return
    }
    const config = normalizeNoveltyConfig(state.config ?? this.config)
    if (
      config.step !== this.config.step ||
      config.window !== this.config.window ||
      config.warmupWindows !== this.config.warmupWindows ||
      config.levels !== this.config.levels ||
      config.maxCategories !== this.config.maxCategories ||
      config.chomp !== this.config.chomp ||
      config.initialRho !== this.config.initialRho
    ) {
      this.config = config
      this.maskRhoAfterAnomaly = this.config.window * 1.5
      this.reset()
      return
    }
    this.i = Number.isInteger(state.i) && state.i! >= 1 ? state.i! : 1
    this.dsi = Number.isInteger(state.dsi) && state.dsi! >= 1 ? state.dsi! : 1
    const step = this.config.step
    const ring = Array.isArray(state.dsRing) ? state.dsRing : []
    this.dsRing = new Array<number>(step).fill(0)
    for (let j = 0; j < Math.min(step, ring.length); j++) {
      const v = ring[j]
      this.dsRing[j] = typeof v === 'number' && Number.isFinite(v) ? v : 0
    }
    this.dsHead =
      typeof state.dsHead === 'number' && Number.isInteger(state.dsHead)
        ? ((state.dsHead % step) + step) % step
        : 0
    this.dsMovingAverage =
      typeof state.dsMovingAverage === 'number' && Number.isFinite(state.dsMovingAverage)
        ? state.dsMovingAverage
        : 0
    const warmRange = state.warmRange
    this.warmRange =
      Array.isArray(warmRange) &&
      warmRange.length >= 2 &&
      Number.isFinite(warmRange[0]) &&
      Number.isFinite(warmRange[1]) &&
      warmRange[0] <= warmRange[1]
        ? [warmRange[0], warmRange[1]]
        : null
    const medBin = state.medBin ?? []
    this.medBin = new Array<number>(this.config.levels + 1).fill(0)
    for (let j = 0; j < Math.min(this.medBin.length, medBin.length); j++) {
      this.medBin[j] = Number.isFinite(medBin[j]) ? Math.max(0, Math.trunc(medBin[j]!)) : 0
    }
    this.medLevel = Number.isInteger(state.medLevel)
      ? Math.max(0, Math.min(this.config.levels, state.medLevel!))
      : 0
    this.belowMed = Number.isFinite(state.belowMed) ? Math.max(0, state.belowMed!) : 0
    this.aboveMed = Number.isFinite(state.aboveMed) ? Math.max(0, state.aboveMed!) : 0
    const fw = Array.isArray(state.fWindow) ? state.fWindow : []
    this.fWindow = new Array<number>(this.config.window).fill(0)
    for (let j = 0; j < Math.min(this.config.window, fw.length); j++) {
      const v = fw[j]
      this.fWindow[j] = typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0
    }
    const featureDim = this.config.window * 2
    this.warmupFeatures = (Array.isArray(state.warmupFeatures) ? state.warmupFeatures : [])
      .filter((f) => Array.isArray(f) && f.length === featureDim)
      .map((f) =>
        f.map((v) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(1, Math.max(0, v)) : 0)),
      )
    if (state.art) {
      const art = new FuzzyArt(
        this.config.window * 2,
        this.config.maxCategories,
      )
      art.setState(state.art)
      this.art = art
    } else {
      this.art = null
    }
    this.maskAfterCat = Boolean(state.maskAfterCat)
    this.noNewCatCount = Number.isFinite(state.noNewCatCount) ? state.noNewCatCount! : 0
    const simMax = Math.floor(this.config.warmupWindows / 2) + 1
    const finiteList = (values: unknown, limit: number): number[] | null => {
      if (!Array.isArray(values) || values.length === 0) return null
      const clean = values
        .filter((v): v is number => typeof v === 'number' && Number.isFinite(v))
        .slice(-limit)
      return clean.length > 0 ? clean : null
    }
    this.simWindow = finiteList(state.simWindow, simMax) ?? new Array<number>(simMax).fill(1)
    const diffMax = this.config.warmupWindows + 1
    this.simDiffWindow = finiteList(state.simDiffWindow, diffMax) ?? new Array<number>(diffMax).fill(0)
    this.anomalySimSum = Number.isFinite(state.anomalySimSum) ? state.anomalySimSum! : 0
    this.anomalySimCount = Number.isFinite(state.anomalySimCount) ? state.anomalySimCount! : 0
    this.anomalySimLast = Number.isFinite(state.anomalySimLast) ? state.anomalySimLast! : 0
    this.lastAnomalyI = Number.isFinite(state.lastAnomalyI) ? state.lastAnomalyI! : 0
    this.lastAnomalySim = Number.isFinite(state.lastAnomalySim) ? state.lastAnomalySim! : 0
    this.lastRhoUpdateI = Number.isFinite(state.lastRhoUpdateI) ? state.lastRhoUpdateI! : 0
    this.rhoUbMeanSum = Number.isFinite(state.rhoUbMeanSum) ? state.rhoUbMeanSum! : 0
    this.rhoUbMeanCount = Number.isFinite(state.rhoUbMeanCount) ? state.rhoUbMeanCount! : 0
  }
}

/**
 * Multi-scale prototype-novelty ensemble.
 *
 * Runs independent causal fuzzy-ART channels at different decimation strides,
 * warmup horizons and dead-bands and emits their weighted average confidence
 * in [0, 1]. Channels share the input stream but keep independent prototype
 * memories; state serialization captures every channel exactly.
 */
export class PrototypeNoveltyEnsemble {
  private config: NoveltyEnsembleConfig
  private channels: PrototypeNoveltyChannel[]

  constructor(input?: NoveltyConfigInput | NoveltyEnsembleConfigInput) {
    this.config = normalizeNoveltyEnsembleConfig(input)
    this.channels = this.config.scales.map((scale) => new PrototypeNoveltyChannel(scale.config))
  }

  /** Current configuration (deep copy). */
  getConfig(): NoveltyEnsembleConfig {
    return cloneNoveltyEnsembleConfig(this.config)
  }

  /** Feed one observation and return weighted-average novelty confidence in [0, 1]. */
  update(value: number): number {
    if (!Number.isFinite(value)) return 0
    let total = 0
    let weightSum = 0
    for (let i = 0; i < this.channels.length; i++) {
      const weight = this.config.scales[i]!.weight
      total += weight * this.channels[i]!.update(value)
      weightSum += weight
    }
    return Math.min(1, Math.max(0, total / weightSum))
  }

  reset(): void {
    for (let i = 0; i < this.channels.length; i++) this.channels[i]!.reset()
  }

  getState(): NoveltyEnsembleState {
    return {
      config: cloneNoveltyEnsembleConfig(this.config),
      channels: this.channels.map((channel) => channel.getState()),
    }
  }

  setState(state?: Partial<NoveltyEnsembleState> | NoveltyState | null): void {
    if (!state || typeof state !== 'object') {
      this.reset()
      return
    }
    // Legacy single-channel state: restore as a one-scale ensemble when the
    // stored config is valid, otherwise fall back to a clean reset.
    if (!Array.isArray((state as NoveltyEnsembleState).channels)) {
      const legacy = state as NoveltyState
      try {
        const config = normalizeNoveltyConfig(legacy.config ?? undefined)
        this.config = { scales: [{ config, weight: 1 }] }
        this.channels = [new PrototypeNoveltyChannel(config)]
        this.channels[0]!.setState(legacy)
      } catch {
        this.config = normalizeNoveltyEnsembleConfig(undefined)
        this.channels = this.config.scales.map((s) => new PrototypeNoveltyChannel(s.config))
        this.reset()
      }
      return
    }
    let stateConfig: NoveltyEnsembleConfig
    try {
      stateConfig = normalizeNoveltyEnsembleConfig(
        (state as NoveltyEnsembleState).config ?? this.config,
      )
    } catch {
      this.reset()
      return
    }
    if (!sameNoveltyEnsembleConfig(stateConfig, this.config)) {
      this.config = stateConfig
      this.channels = this.config.scales.map((scale) => new PrototypeNoveltyChannel(scale.config))
      this.reset()
      return
    }
    const channelStates = (state as NoveltyEnsembleState).channels
    for (let i = 0; i < this.channels.length; i++) {
      const channelState = channelStates[i]
      if (channelState && typeof channelState === 'object') {
        try {
          this.channels[i]!.setState(channelState)
        } catch {
          this.channels[i]!.reset()
        }
      } else {
        this.channels[i]!.reset()
      }
    }
  }
}
