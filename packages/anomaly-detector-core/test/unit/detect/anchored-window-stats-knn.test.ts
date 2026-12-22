/**
 * Causal anchored window-statistics kNN channel — configuration validation,
 * frozen anchor reference sampling, post-anchor expanding distance
 * standardisation, evidence clipping, state round-trip and malformed
 * snapshot tolerance.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG,
  AnchoredWindowStatsKnnChannel,
  normalizeAnchoredWindowStatsKnnConfig,
  type AnchoredWindowStatsKnnConfigInput,
  type AnchoredWindowStatsKnnState,
} from '../../../src/detect/anchored-window-stats-knn.js'
import {
  DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG as EXPORTED_DEFAULT,
  AnchoredWindowStatsKnnChannel as ExportedChannel,
  normalizeAnchoredWindowStatsKnnConfig as exportedNormalize,
} from '../../../src/detect/index.js'

const FAST: AnchoredWindowStatsKnnConfigInput = {
  scales: [
    { windowLength: 4, stride: 1 },
    { windowLength: 8, stride: 2 },
  ],
  anchorWindow: 16,
  librarySize: 16,
  neighbors: 2,
  minLibrary: 2,
  clipZ: 3,
  evidenceClipLow: -2,
  evidenceClipHigh: 4,
  evidenceWeight: 1,
}

function snapshot(channel: AnchoredWindowStatsKnnChannel): AnchoredWindowStatsKnnState {
  return JSON.parse(JSON.stringify(channel.getState())) as AnchoredWindowStatsKnnState
}

function clone(state: AnchoredWindowStatsKnnState): AnchoredWindowStatsKnnState {
  return JSON.parse(JSON.stringify(state)) as AnchoredWindowStatsKnnState
}

function pseudoRow(i: number): number[] {
  return [
    Math.sin(i * 0.37) + i * 0.01,
    Math.cos(i * 0.19) + (i % 9) * 0.05,
  ]
}

describe('anchored window-statistics kNN channel', () => {
  it('exports defaults and normalizers through the detect entry point', () => {
    expect(EXPORTED_DEFAULT).toEqual(DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG)
    expect(exportedNormalize({})).toEqual(DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG)
    expect(exportedNormalize(null)).toEqual(DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG)
    expect(ExportedChannel).toBe(AnchoredWindowStatsKnnChannel)
    expect(DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG).toEqual({
      scales: [
        { windowLength: 16, stride: 1 },
        { windowLength: 32, stride: 2 },
        { windowLength: 64, stride: 4 },
        { windowLength: 128, stride: 8 },
        { windowLength: 256, stride: 16 },
        { windowLength: 512, stride: 32 },
      ],
      anchorWindow: 1024,
      librarySize: 1024,
      neighbors: 3,
      minLibrary: 8,
      clipZ: 12,
      evidenceClipLow: 0,
      evidenceClipHigh: 8,
      evidenceWeight: 0.05,
    })
  })

  it('normalizes partial configurations and returns defensive copies', () => {
    expect(normalizeAnchoredWindowStatsKnnConfig({ librarySize: 16 })).toEqual({
      ...DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG,
      librarySize: 16,
    })
    expect(
      normalizeAnchoredWindowStatsKnnConfig({
        scales: [{ windowLength: 6, stride: 3 }],
        anchorWindow: 12,
        neighbors: 1,
        minLibrary: 4,
        clipZ: 5,
        evidenceClipLow: -1,
        evidenceClipHigh: 2,
        evidenceWeight: 0.5,
      }),
    ).toEqual({
      scales: [{ windowLength: 6, stride: 3 }],
      anchorWindow: 12,
      librarySize: DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG.librarySize,
      neighbors: 1,
      minLibrary: 4,
      clipZ: 5,
      evidenceClipLow: -1,
      evidenceClipHigh: 2,
      evidenceWeight: 0.5,
    })
    const input: AnchoredWindowStatsKnnConfigInput = {
      scales: [{ windowLength: 4, stride: 1 }],
      anchorWindow: 8,
    }
    const normalized = normalizeAnchoredWindowStatsKnnConfig(input)
    input.scales![0]!.windowLength = 99
    expect(normalized.scales[0]!.windowLength).toBe(4)
    const channel = new AnchoredWindowStatsKnnChannel(normalized)
    const config = channel.getConfig()
    config.scales[0]!.windowLength = 50
    config.librarySize = 1
    expect(channel.getConfig().scales[0]!.windowLength).toBe(4)
    expect(channel.getConfig().librarySize).toBe(1024)
  })

  it('validates configuration ranges', () => {
    const normalize = normalizeAnchoredWindowStatsKnnConfig
    expect(() => normalize({ scales: [] })).toThrow(RangeError)
    expect(() => normalize({ scales: null as unknown as never[] })).not.toThrow()
    expect(() => normalize({ scales: 'x' as unknown as never[] })).toThrow(RangeError)
    expect(() =>
      normalize({
        scales: Array.from({ length: 17 }, () => ({ windowLength: 4, stride: 1 })),
      }),
    ).toThrow(RangeError)
    expect(() =>
      normalize({ scales: [null as unknown as { windowLength: number; stride: number }] }),
    ).toThrow(TypeError)
    expect(() =>
      normalize({ scales: [{} as unknown as { windowLength: number; stride: number }] }),
    ).toThrow(RangeError)
    expect(() => normalize({ scales: [{ windowLength: 3, stride: 1 }] })).toThrow(RangeError)
    expect(() => normalize({ scales: [{ windowLength: 4.5, stride: 1 }] })).toThrow(RangeError)
    expect(() => normalize({ scales: [{ windowLength: 4, stride: 0 }] })).toThrow(RangeError)
    expect(() => normalize({ scales: [{ windowLength: 4, stride: 1.5 }] })).toThrow(RangeError)
    expect(() => normalize({ anchorWindow: 3 })).toThrow(RangeError)
    expect(() => normalize({ anchorWindow: 4.5 })).toThrow(RangeError)
    expect(() =>
      normalize({ scales: [{ windowLength: 8, stride: 1 }], anchorWindow: 8 }),
    ).toThrow(RangeError)
    expect(() => normalize({ librarySize: 0 })).toThrow(RangeError)
    expect(() => normalize({ librarySize: 1.5 })).toThrow(RangeError)
    expect(() => normalize({ neighbors: 0 })).toThrow(RangeError)
    expect(() => normalize({ neighbors: 1.5 })).toThrow(RangeError)
    expect(() => normalize({ minLibrary: 0 })).toThrow(RangeError)
    expect(() => normalize({ minLibrary: 1 })).toThrow(RangeError)
    expect(() =>
      normalize({ librarySize: 4, minLibrary: 5 }),
    ).toThrow(RangeError)
    expect(() => normalize({ clipZ: 0 })).toThrow(RangeError)
    expect(() => normalize({ clipZ: Number.NaN })).toThrow(RangeError)
    expect(() => normalize({ evidenceClipLow: 0.1 })).toThrow(RangeError)
    expect(() => normalize({ evidenceClipLow: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalize({ evidenceClipHigh: -0.1 })).toThrow(RangeError)
    expect(() => normalize({ evidenceClipHigh: Number.NaN })).toThrow(RangeError)
    expect(() => normalize({ evidenceWeight: -1 })).toThrow(RangeError)
    expect(() => normalize({ evidenceWeight: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(normalize({ evidenceWeight: 0 }).evidenceWeight).toBe(0)
    expect(
      normalize({
        scales: [
          { windowLength: 8, stride: 2 },
          { windowLength: 4, stride: 1 },
        ],
        anchorWindow: 12,
      }).scales,
    ).toEqual([
      { windowLength: 8, stride: 2 },
      { windowLength: 4, stride: 1 },
    ])
  })

  it('ignores invalid and non-finite inputs without mutating state', () => {
    const channel = new AnchoredWindowStatsKnnChannel(FAST)
    channel.update([1, 2])
    channel.update([3, 4])
    const before = snapshot(channel)
    expect(channel.update(null as unknown as number[])).toBe(0)
    expect(channel.update(undefined as unknown as number[])).toBe(0)
    expect(channel.update({} as unknown as number[])).toBe(0)
    expect(channel.update([])).toBe(0)
    expect(channel.update([Number.NaN, 1])).toBe(0)
    expect(channel.update([1, Number.POSITIVE_INFINITY])).toBe(0)
    expect(channel.update(['1' as unknown as number, 2])).toBe(0)
    expect(channel.update([1e308, 1e308])).toBe(0)
    expect(channel.update([1e200])).toBe(0)
    expect(snapshot(channel)).toEqual(before)
    expect(channel.dimensionCount).toBe(2)
    const arrayLike = channel.update({ length: 2, 0: 1, 1: 2 } as unknown as number[])
    expect(Number.isFinite(arrayLike)).toBe(true)
    expect(channel.dimensionCount).toBe(2)
    expect(snapshot(channel).count).toBe(3)
  })

  it('resets and re-initialises when a finite row changes dimension count', () => {
    const channel = new AnchoredWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 5; i++) channel.update([i, i + 1])
    expect(channel.dimensionCount).toBe(2)
    expect(snapshot(channel).count).toBe(5)
    expect(channel.update([1, 2, 3])).toBe(0)
    expect(channel.dimensionCount).toBe(3)
    expect(snapshot(channel).count).toBe(1)
    expect(channel.update([1, 2, Number.NaN])).toBe(0)
    expect(channel.dimensionCount).toBe(3)
    expect(snapshot(channel).count).toBe(1)
  })

  it('stays silent during the anchor and emits bounded deterministic evidence later', () => {
    const a = new AnchoredWindowStatsKnnChannel(FAST)
    const b = new AnchoredWindowStatsKnnChannel(FAST)
    const outputs: number[] = []
    for (let i = 0; i < 80; i++) {
      const row = pseudoRow(i)
      const first = a.update(row)
      const second = b.update(row)
      expect(first).toBe(second)
      outputs.push(first)
    }
    for (let i = 0; i < 16; i++) expect(outputs[i]).toBe(0)
    expect(outputs.some((value) => value !== 0)).toBe(true)
    for (const value of outputs) {
      expect(Number.isFinite(value)).toBe(true)
      expect(value).toBeGreaterThanOrEqual(-2)
      expect(value).toBeLessThanOrEqual(4)
    }
    expect(snapshot(a)).toEqual(snapshot(b))
  })

  it('emits zero evidence from constant streams and covers zero-variance branches', () => {
    const channel = new AnchoredWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 1 }],
      anchorWindow: 12,
      librarySize: 8,
      neighbors: 2,
      minLibrary: 2,
    })
    for (let i = 0; i < 40; i++) expect(channel.update([5])).toBe(0)
    const multi = new AnchoredWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 60; i++) expect(multi.update([2, 2])).toBe(0)
  })

  it('skips reference rows when the anchor is too short to meet minLibrary', () => {
    const channel = new AnchoredWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 1 }],
      anchorWindow: 10,
      librarySize: 32,
      neighbors: 2,
      minLibrary: 8,
    })
    for (let i = 0; i < 30; i++) {
      const out = channel.update([Math.sin(i * 0.3), i * 0.01])
      expect(out).toBe(0)
    }
    const scale = channel.getState().scales[0]!
    expect(scale.libraryCount).toBe(7)
    expect(scale.ready).toBe(false)
  })

  it('samples a bounded anchor reference with a deterministic stride', () => {
    const config: AnchoredWindowStatsKnnConfigInput = {
      scales: [{ windowLength: 4, stride: 1 }],
      anchorWindow: 8,
      librarySize: 4,
      neighbors: 1,
      minLibrary: 2,
      evidenceWeight: 1,
    }
    const channel = new AnchoredWindowStatsKnnChannel(config)
    for (let i = 0; i < 12; i++) {
      channel.update([Math.sin(i * 0.27) + i * 0.02])
    }
    const state = channel.getState()
    expect(state.scales[0]!.libraryCount).toBe(4)
    // Step > 1 is exercised by a larger anchor relative to the library size.
    const stepped = new AnchoredWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 1 }],
      anchorWindow: 64,
      librarySize: 4,
      neighbors: 1,
      minLibrary: 2,
    })
    for (let i = 0; i < 80; i++) {
      stepped.update([Math.sin(i * 0.11) + i * 0.01])
    }
    expect(stepped.getState().scales[0]!.libraryCount).toBe(4)
  })

  it('skips windows whose sums overflow', () => {
    const channel = new AnchoredWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 1 }],
      anchorWindow: 8,
      librarySize: 4,
      neighbors: 1,
      minLibrary: 2,
    })
    for (let i = 0; i < 8; i++) {
      expect(channel.update([1e154])).toBe(0)
    }
    expect(channel.getState().scales[0]!.libraryCount).toBe(0)
  })

  it('clips per-scale z-scores in both directions', () => {
    const channel = new AnchoredWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 1 }],
      anchorWindow: 16,
      librarySize: 16,
      neighbors: 2,
      minLibrary: 2,
      clipZ: 0.5,
      evidenceClipLow: -10,
      evidenceClipHigh: 10,
      evidenceWeight: 1,
    })
    const outputs: number[] = []
    for (let i = 0; i < 30; i++) {
      outputs.push(channel.update([Math.sin(i * 0.41) + Math.cos(i * 0.13) * 0.5]))
    }
    for (let i = 0; i < 60; i++) outputs.push(channel.update([1000 + i]))
    for (let i = 0; i < 20; i++) {
      outputs.push(channel.update([Math.sin(i * 0.41) + Math.cos(i * 0.13) * 0.5]))
    }
    expect(Math.max(...outputs)).toBe(0.5)
    expect(Math.min(...outputs)).toBe(-0.5)
    expect(outputs.every((value) => value <= 0.5 && value >= -0.5)).toBe(true)
  })

  it('applies asymmetric evidence clipping to per-scale z aggregation', () => {
    const config: AnchoredWindowStatsKnnConfigInput = {
      scales: [{ windowLength: 4, stride: 4 }],
      anchorWindow: 8,
      librarySize: 4,
      neighbors: 1,
      minLibrary: 2,
      clipZ: 12,
      evidenceClipLow: -2,
      evidenceClipHigh: 4,
      evidenceWeight: 1,
    }
    const channel = new AnchoredWindowStatsKnnChannel(config)
    for (let i = 0; i < 4; i++) channel.update([i + 1, i + 2])
    const base = snapshot(channel)
    const probe = (lastZ: number): number => {
      const state = clone(base)
      state.scales[0]!.lastZ = lastZ
      const restored = new AnchoredWindowStatsKnnChannel(config)
      restored.setState(state)
      return restored.update([10, 20])
    }
    expect(probe(100)).toBe(4)
    expect(probe(-100)).toBe(-2)
    expect(probe(1.5)).toBe(1.5)
    expect(probe(0)).toBe(0)
  })

  it('guards non-finite distances from extreme restored scaling', () => {
    const channel = new AnchoredWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 30; i++) channel.update(pseudoRow(i))
    const state = clone(snapshot(channel))
    state.scales[0]!.invSd = [1e308, 1e308, 1e308, 1e308, 1e308]
    const restored = new AnchoredWindowStatsKnnChannel(FAST)
    restored.setState(state)
    const out = restored.update(pseudoRow(31))
    expect(Number.isFinite(out)).toBe(true)
  })

  it('round-trips ready state exactly and reproduces future outputs', () => {
    const first = new AnchoredWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 60; i++) first.update(pseudoRow(i))
    const saved = snapshot(first)
    expect(saved.scales.every((scale) => scale.ready)).toBe(true)
    const second = new AnchoredWindowStatsKnnChannel(FAST)
    second.setState(clone(saved))
    expect(snapshot(second)).toEqual(saved)
    for (let i = 60; i < 100; i++) {
      const row = pseudoRow(i)
      expect(second.update(row)).toBe(first.update(row))
    }
    expect(snapshot(second)).toEqual(snapshot(first))
  })

  it('round-trips pre-anchor state and continues identically through the anchor', () => {
    const first = new AnchoredWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 12; i++) first.update(pseudoRow(i))
    const saved = snapshot(first)
    expect(saved.scales.some((scale) => scale.ready)).toBe(false)
    const second = new AnchoredWindowStatsKnnChannel(FAST)
    second.setState(clone(saved))
    expect(snapshot(second)).toEqual(saved)
    for (let i = 12; i < 50; i++) {
      const row = pseudoRow(i)
      expect(second.update(row)).toBe(first.update(row))
    }
    expect(snapshot(second)).toEqual(snapshot(first))
  })

  it('rotates the ring buffer and preserves configuration across reset', () => {
    const config: AnchoredWindowStatsKnnConfigInput = {
      scales: [
        { windowLength: 8, stride: 2 },
        { windowLength: 4, stride: 1 },
      ],
      anchorWindow: 16,
      librarySize: 8,
      neighbors: 2,
      minLibrary: 2,
    }
    const channel = new AnchoredWindowStatsKnnChannel(config)
    const twin = new AnchoredWindowStatsKnnChannel(config)
    for (let i = 0; i < 120; i++) {
      const row = [Math.sin(i * 0.29) + i * 0.002, Math.cos(i * 0.17)]
      expect(channel.update(row)).toBe(twin.update(row))
    }
    const state = channel.getState()
    expect(state.count).toBe(120)
    expect(state.ringSum).toHaveLength(8)
    expect(state.scales[0]!.libraryCount).toBeGreaterThan(0)
    const restored = new AnchoredWindowStatsKnnChannel(config)
    restored.setState(clone(state))
    expect(snapshot(restored)).toEqual(state)
    for (let i = 120; i < 150; i++) {
      const row = [Math.cos(i * 0.17) - i * 0.001, Math.sin(i * 0.29)]
      expect(restored.update(row)).toBe(channel.update(row))
    }
    expect(snapshot(restored)).toEqual(snapshot(channel))
    channel.reset()
    expect(channel.getState().dimensionCount).toBe(0)
    expect(channel.getState().count).toBe(0)
    expect(channel.getState().ringSum).toEqual([])
    expect(channel.getConfig()).toEqual(channel.getConfig())
    expect(channel.getConfig().scales).toEqual([
      { windowLength: 8, stride: 2 },
      { windowLength: 4, stride: 1 },
    ])
  })

  it('tolerates missing or malformed snapshots', () => {
    const base = new AnchoredWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 30; i++) base.update(pseudoRow(i))
    const valid = snapshot(base)
    expect(valid.count).toBe(30)

    const resetCheck = (channel: AnchoredWindowStatsKnnChannel): void => {
      const state = channel.getState()
      expect(state.dimensionCount).toBe(0)
      expect(state.count).toBe(0)
      expect(state.ringSum).toEqual([])
    }

    const empty = new AnchoredWindowStatsKnnChannel(FAST)
    empty.setState(null)
    resetCheck(empty)
    empty.setState(undefined)
    resetCheck(empty)
    empty.setState()
    resetCheck(empty)
    empty.setState('bad' as unknown as Partial<AnchoredWindowStatsKnnState>)
    resetCheck(empty)

    const fed = new AnchoredWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 30; i++) fed.update(pseudoRow(i))
    const badConfig = clone(valid)
    ;(badConfig as { config: unknown }).config = { scales: [] }
    fed.setState(badConfig)
    resetCheck(fed)
    expect(fed.getConfig().scales).toHaveLength(2)

    for (const dims of [undefined, 0, -1, 1.5, Number.NaN]) {
      const channel = new AnchoredWindowStatsKnnChannel(FAST)
      const state = clone(valid)
      ;(state as { dimensionCount: unknown }).dimensionCount = dims
      channel.setState(state)
      resetCheck(channel)
    }

    const countDefault = clone(valid)
    countDefault.count = -3
    countDefault.ringSum = []
    countDefault.ringSq = []
    countDefault.ringMax = []
    countDefault.ringMin = []
    const restoredCount = new AnchoredWindowStatsKnnChannel(FAST)
    restoredCount.setState(countDefault)
    expect(restoredCount.getState().dimensionCount).toBe(2)
    expect(restoredCount.getState().count).toBe(0)

    const countFraction = clone(valid)
    countFraction.count = 2.5
    countFraction.ringSum = []
    countFraction.ringSq = []
    countFraction.ringMax = []
    countFraction.ringMin = []
    const restoredFraction = new AnchoredWindowStatsKnnChannel(FAST)
    restoredFraction.setState(countFraction)
    expect(restoredFraction.getState().dimensionCount).toBe(2)
    expect(restoredFraction.getState().count).toBe(0)

    const ringCases: Array<(state: AnchoredWindowStatsKnnState) => void> = [
      (state) => { state.ringSum = state.ringSum.slice(1) },
      (state) => { state.ringSq = state.ringSq.slice(1) },
      (state) => { state.ringMax = state.ringMax.slice(1) },
      (state) => { state.ringMin = state.ringMin.slice(1) },
      (state) => { delete (state as Partial<AnchoredWindowStatsKnnState>).ringSum },
      (state) => { (state as { ringSum: unknown }).ringSum = 'x' },
      (state) => { state.ringSq[0] = Number.NaN },
    ]
    for (const mutate of ringCases) {
      const channel = new AnchoredWindowStatsKnnChannel(FAST)
      const state = clone(valid)
      mutate(state)
      channel.setState(state)
      resetCheck(channel)
    }

    for (const mutate of [
      (state: AnchoredWindowStatsKnnState) => { (state as { scales: unknown }).scales = null },
      (state: AnchoredWindowStatsKnnState) => { state.scales.pop() },
      (state: AnchoredWindowStatsKnnState) => { (state.scales[0] as unknown) = null },
    ]) {
      const channel = new AnchoredWindowStatsKnnChannel(FAST)
      const state = clone(valid)
      mutate(state)
      channel.setState(state)
      resetCheck(channel)
    }

    const scaleCases: Array<(scale: Record<string, unknown>) => void> = [
      (scale) => { scale.libraryCount = 1.5 },
      (scale) => { scale.libraryCount = -1 },
      (scale) => { scale.libraryCount = 99 },
      (scale) => { scale.library = (scale.library as number[]).slice(1) },
      (scale) => { scale.library = 'x' },
      (scale) => { (scale.library as number[])[0] = Number.NaN },
      (scale) => { scale.mu = (scale.mu as number[]).slice(1) },
      (scale) => { scale.mu = [1, 2, 3, 4, Number.NaN] },
      (scale) => { scale.invSd = 'x' },
      (scale) => { scale.invSd = [1, 2, 3, 4] },
    ]
    for (const mutate of scaleCases) {
      const channel = new AnchoredWindowStatsKnnChannel(FAST)
      const state = clone(valid)
      mutate(state.scales[0] as unknown as Record<string, unknown>)
      channel.setState(state)
      resetCheck(channel)
    }

    const defaults = clone(valid)
    const scale = defaults.scales[0] as unknown as Record<string, unknown>
    scale.ready = false
    scale.distCount = 1.5
    scale.distMean = Number.NaN
    scale.distM2 = -2
    scale.lastZ = Number.POSITIVE_INFINITY
    const restoredDefaults = new AnchoredWindowStatsKnnChannel(FAST)
    restoredDefaults.setState(defaults)
    const restoredScale = restoredDefaults.getState().scales[0]!
    expect(restoredScale.ready).toBe(false)
    expect(restoredScale.distCount).toBe(0)
    expect(restoredScale.distMean).toBe(0)
    expect(restoredScale.distM2).toBe(0)
    expect(restoredScale.lastZ).toBe(0)

    const kept = clone(valid)
    kept.scales[0]!.distCount = 5
    kept.scales[0]!.distMean = 1.25
    kept.scales[0]!.distM2 = 0.5
    kept.scales[0]!.lastZ = 0.75
    const restoredKept = new AnchoredWindowStatsKnnChannel(FAST)
    restoredKept.setState(kept)
    const keptScale = restoredKept.getState().scales[0]!
    expect(keptScale.distCount).toBe(5)
    expect(keptScale.distMean).toBe(1.25)
    expect(keptScale.distM2).toBe(0.5)
    expect(keptScale.lastZ).toBe(0.75)

    const configFallback = clone(valid)
    delete (configFallback as Partial<AnchoredWindowStatsKnnState>).config
    const restoredFallback = new AnchoredWindowStatsKnnChannel(FAST)
    restoredFallback.setState(configFallback)
    expect(restoredFallback.getState().dimensionCount).toBe(2)
    expect(restoredFallback.getState().count).toBe(30)
    expect(restoredFallback.getConfig().scales).toHaveLength(2)
  })
})
