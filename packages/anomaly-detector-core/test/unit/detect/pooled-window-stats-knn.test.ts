/**
 * Causal pooled window-statistics kNN channel — configuration validation,
 * causal window pooling, bounded reservoir sampling, expanding distance
 * standardisation, evidence clipping, state round-trip and malformed
 * snapshot tolerance.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG,
  PooledWindowStatsKnnChannel,
  normalizePooledWindowStatsKnnConfig,
  type PooledWindowStatsKnnConfigInput,
  type PooledWindowStatsKnnState,
} from '../../../src/detect/pooled-window-stats-knn.js'
import {
  DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG as EXPORTED_DEFAULT,
  PooledWindowStatsKnnChannel as ExportedChannel,
  normalizePooledWindowStatsKnnConfig as exportedNormalize,
} from '../../../src/detect/index.js'

const FAST: PooledWindowStatsKnnConfigInput = {
  scales: [
    { windowLength: 4, stride: 1 },
    { windowLength: 8, stride: 2 },
  ],
  librarySize: 8,
  neighbors: 2,
  minLibrary: 2,
  standardizeMinHistory: 4,
  clipZ: 3,
  evidenceClipLow: -2,
  evidenceClipHigh: 4,
  evidenceWeight: 1,
}

function snapshot(channel: PooledWindowStatsKnnChannel): PooledWindowStatsKnnState {
  return JSON.parse(JSON.stringify(channel.getState())) as PooledWindowStatsKnnState
}

function clone(state: PooledWindowStatsKnnState): PooledWindowStatsKnnState {
  return JSON.parse(JSON.stringify(state)) as PooledWindowStatsKnnState
}

function pseudoRow(i: number): number[] {
  return [
    Math.sin(i * 0.37) + i * 0.01,
    Math.cos(i * 0.19) + (i % 9) * 0.05,
  ]
}

describe('pooled window-statistics kNN channel', () => {
  it('exports defaults and normalizers through the detect entry point', () => {
    expect(EXPORTED_DEFAULT).toEqual(DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG)
    expect(exportedNormalize({})).toEqual(DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG)
    expect(exportedNormalize(null)).toEqual(DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG)
    expect(ExportedChannel).toBe(PooledWindowStatsKnnChannel)
    expect(DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG).toEqual({
      scales: [
        { windowLength: 16, stride: 1 },
        { windowLength: 32, stride: 2 },
        { windowLength: 64, stride: 4 },
        { windowLength: 128, stride: 8 },
        { windowLength: 256, stride: 16 },
        { windowLength: 512, stride: 32 },
      ],
      librarySize: 1024,
      neighbors: 3,
      minLibrary: 16,
      standardizeMinHistory: 64,
      clipZ: 12,
      evidenceClipLow: 0,
      evidenceClipHigh: 8,
      evidenceWeight: 0.4,
    })
  })

  it('normalizes partial configurations and returns defensive copies', () => {
    expect(normalizePooledWindowStatsKnnConfig({ librarySize: 16 })).toEqual({
      ...DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG,
      librarySize: 16,
    })
    expect(
      normalizePooledWindowStatsKnnConfig({
        scales: [{ windowLength: 6, stride: 3 }],
        neighbors: 1,
        minLibrary: 4,
        standardizeMinHistory: 8,
        clipZ: 5,
        evidenceClipLow: -1,
        evidenceClipHigh: 2,
        evidenceWeight: 0.5,
      }),
    ).toEqual({
      scales: [{ windowLength: 6, stride: 3 }],
      librarySize: DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG.librarySize,
      neighbors: 1,
      minLibrary: 4,
      standardizeMinHistory: 8,
      clipZ: 5,
      evidenceClipLow: -1,
      evidenceClipHigh: 2,
      evidenceWeight: 0.5,
    })
    const channel = new PooledWindowStatsKnnChannel(FAST)
    expect(channel.dimensionCount).toBe(0)
    const config = channel.getConfig()
    expect(config).toEqual({ ...DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG, ...FAST })
    config.librarySize = 999
    config.scales[0]!.windowLength = 999
    config.scales.push({ windowLength: 12, stride: 6 })
    const after = channel.getConfig()
    expect(after.librarySize).toBe(8)
    expect(after.scales[0]!.windowLength).toBe(4)
    expect(after.scales).toHaveLength(2)
  })

  it('validates configuration ranges', () => {
    const normalize = normalizePooledWindowStatsKnnConfig
    expect(() => normalize({ scales: [] })).toThrow(RangeError)
    expect(() => normalize({ scales: null as unknown as never[] })).not.toThrow()
    expect(() => normalize({ scales: 'x' as unknown as never[] })).toThrow(RangeError)
    expect(() =>
      normalize({
        scales: Array.from({ length: 17 }, () => ({ windowLength: 4, stride: 1 })),
      }),
    ).toThrow(RangeError)
    expect(() => normalize({ scales: [null as unknown as { windowLength: number; stride: number }] })).toThrow(TypeError)
    expect(() => normalize({ scales: [{} as unknown as { windowLength: number; stride: number }] })).toThrow(RangeError)
    expect(() => normalize({ scales: [{ windowLength: 3, stride: 1 }] })).toThrow(RangeError)
    expect(() => normalize({ scales: [{ windowLength: 4.5, stride: 1 }] })).toThrow(RangeError)
    expect(() => normalize({ scales: [{ windowLength: 4, stride: 0 }] })).toThrow(RangeError)
    expect(() => normalize({ scales: [{ windowLength: 4, stride: 1.5 }] })).toThrow(RangeError)
    expect(() => normalize({ librarySize: 0 })).toThrow(RangeError)
    expect(() => normalize({ librarySize: 1.5 })).toThrow(RangeError)
    expect(() => normalize({ neighbors: 0 })).toThrow(RangeError)
    expect(() => normalize({ minLibrary: 0 })).toThrow(RangeError)
    expect(() => normalize({ standardizeMinHistory: 1 })).toThrow(RangeError)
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
      }).scales,
    ).toEqual([
      { windowLength: 8, stride: 2 },
      { windowLength: 4, stride: 1 },
    ])
  })

  it('ignores invalid and non-finite inputs without mutating state', () => {
    const channel = new PooledWindowStatsKnnChannel(FAST)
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
    const channel = new PooledWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 5; i++) channel.update([i, i + 1])
    expect(channel.dimensionCount).toBe(2)
    expect(snapshot(channel).count).toBe(5)
    expect(channel.update([1, 2, 3])).toBe(0)
    expect(channel.dimensionCount).toBe(3)
    expect(snapshot(channel).count).toBe(1)
    expect(channel.update([1, 2, Number.NaN])).toBe(0)
    expect(channel.dimensionCount).toBe(3)
    expect(snapshot(channel).count).toBe(1)
    expect(channel.update([1, 2, 3])).toBe(0)
    expect(snapshot(channel).count).toBe(2)
    expect(channel.update([2, 3, 4])).toBe(0)
    expect(snapshot(channel).count).toBe(3)
  })

  it('stays silent during warmup and emits bounded deterministic evidence later', () => {
    const a = new PooledWindowStatsKnnChannel(FAST)
    const b = new PooledWindowStatsKnnChannel(FAST)
    const outputs: number[] = []
    for (let i = 0; i < 120; i++) {
      const row = pseudoRow(i)
      const first = a.update(row)
      const second = b.update(row)
      expect(first).toBe(second)
      outputs.push(first)
    }
    for (let i = 0; i < 7; i++) expect(outputs[i]).toBe(0)
    expect(outputs.some((value) => value !== 0)).toBe(true)
    for (const value of outputs) {
      expect(Number.isFinite(value)).toBe(true)
      expect(value).toBeGreaterThanOrEqual(-2)
      expect(value).toBeLessThanOrEqual(4)
    }
    expect(snapshot(a)).toEqual(snapshot(b))
  })

  it('emits zero evidence from a constant stream and covers zero variance', () => {
    const channel = new PooledWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 1 }],
      librarySize: 8,
      neighbors: 2,
      minLibrary: 2,
      standardizeMinHistory: 4,
    })
    for (let i = 0; i < 60; i++) expect(channel.update([5])).toBe(0)
    const multi = new PooledWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 40; i++) expect(multi.update([2, 2])).toBe(0)
  })

  it('skips pooled windows whose sums overflow and guards non-finite distances', () => {
    const overflow = new PooledWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 1 }],
      librarySize: 4,
      neighbors: 1,
      minLibrary: 1,
      standardizeMinHistory: 2,
      clipZ: 10,
      evidenceClipLow: 0,
      evidenceClipHigh: 8,
      evidenceWeight: 0.4,
    })
    expect(overflow.update([1e154])).toBe(0)
    expect(overflow.update([-1e154])).toBe(0)
    expect(overflow.update([1e154])).toBe(0)
    expect(overflow.update([-1e154])).toBe(0)
    expect(overflow.update([1e154])).toBe(0)
    expect(overflow.update([1e154])).toBe(0)
    expect(overflow.update([1e154])).toBe(0)
    expect(overflow.update([1e154])).toBe(0)
    expect(overflow.getState().scales[0]!.libraryCount).toBe(0)

    const huge = new PooledWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 1 }],
      librarySize: 2,
      neighbors: 1,
      minLibrary: 1,
      standardizeMinHistory: 2,
      clipZ: 10,
      evidenceClipLow: 0,
      evidenceClipHigh: 8,
      evidenceWeight: 0.4,
    })
    for (let i = 0; i < 12; i++) expect(huge.update([0])).toBe(0)
    expect(huge.getState().scales[0]!.libraryCount).toBe(2)
    expect(huge.update([1e154])).toBe(0)
    for (let i = 0; i < 6; i++) {
      const value = huge.update([0])
      expect(Number.isFinite(value)).toBe(true)
    }
    const state = huge.getState()
    expect(Number.isFinite(state.scales[0]!.distMean)).toBe(true)
    expect(state.scales[0]!.librarySeen).toBeGreaterThan(2)
  })

  it('clips per-scale z-scores in both directions', () => {
    const channel = new PooledWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 1 }],
      librarySize: 16,
      neighbors: 2,
      minLibrary: 2,
      standardizeMinHistory: 4,
      clipZ: 0.5,
      evidenceClipLow: -10,
      evidenceClipHigh: 10,
      evidenceWeight: 1,
    })
    const outputs: number[] = []
    for (let i = 0; i < 40; i++) {
      outputs.push(channel.update([Math.sin(i * 0.41) + Math.cos(i * 0.13) * 0.5]))
    }
    for (let i = 0; i < 12; i++) outputs.push(channel.update([1000 + i]))
    for (let i = 0; i < 20; i++) {
      outputs.push(channel.update([Math.sin(i * 0.41) + Math.cos(i * 0.13) * 0.5]))
    }
    expect(Math.max(...outputs)).toBe(0.5)
    expect(Math.min(...outputs)).toBe(-0.5)
    expect(outputs.every((value) => value <= 0.5 && value >= -0.5)).toBe(true)
  })

  it('applies asymmetric evidence clipping to per-scale z aggregation', () => {
    const channel = new PooledWindowStatsKnnChannel({
      scales: [{ windowLength: 4, stride: 4 }],
      librarySize: 4,
      neighbors: 1,
      minLibrary: 2,
      standardizeMinHistory: 2,
      clipZ: 12,
      evidenceClipLow: -2,
      evidenceClipHigh: 4,
      evidenceWeight: 1,
    })
    for (let i = 0; i < 4; i++) channel.update([i + 1, i + 2])
    const base = snapshot(channel)
    const probe = (lastZ: number): number => {
      const state = clone(base)
      state.scales[0]!.lastZ = lastZ
      const restored = new PooledWindowStatsKnnChannel(FAST)
      restored.setState(state)
      return restored.update([10, 20])
    }
    expect(probe(100)).toBe(4)
    expect(probe(-100)).toBe(-2)
    expect(probe(1.5)).toBe(1.5)
    expect(probe(0)).toBe(0)
  })

  it('round-trips state exactly and reproduces future outputs', () => {
    const first = new PooledWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 60; i++) first.update(pseudoRow(i))
    const saved = snapshot(first)
    const second = new PooledWindowStatsKnnChannel(FAST)
    second.setState(clone(saved))
    expect(snapshot(second)).toEqual(saved)
    for (let i = 60; i < 100; i++) {
      const row = pseudoRow(i)
      expect(second.update(row)).toBe(first.update(row))
    }
    expect(snapshot(second)).toEqual(snapshot(first))
  })

  it('rotates the ring buffer and samples a bounded reservoir deterministically', () => {
    const config: PooledWindowStatsKnnConfigInput = {
      scales: [{ windowLength: 4, stride: 1 }],
      librarySize: 2,
      neighbors: 1,
      minLibrary: 1,
      standardizeMinHistory: 2,
      clipZ: 4,
    }
    const channel = new PooledWindowStatsKnnChannel(config)
    const twin = new PooledWindowStatsKnnChannel(config)
    for (let i = 0; i < 120; i++) {
      const value = Math.sin(i * 0.29) + i * 0.002
      expect(channel.update([value])).toBe(twin.update([value]))
    }
    const state = channel.getState()
    expect(state.count).toBe(120)
    expect(state.ringSum).toHaveLength(4)
    expect(state.scales[0]!.libraryCount).toBe(2)
    expect(state.scales[0]!.librarySeen).toBeGreaterThan(100)
    const saved = clone(state)
    const restored = new PooledWindowStatsKnnChannel(config)
    restored.setState(saved)
    expect(snapshot(restored)).toEqual(saved)
    for (let i = 120; i < 150; i++) {
      const value = Math.cos(i * 0.17) - i * 0.001
      expect(restored.update([value])).toBe(channel.update([value]))
    }
    expect(snapshot(restored)).toEqual(snapshot(channel))
  })

  it('tolerates missing or malformed snapshots', () => {
    const base = new PooledWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 16; i++) base.update(pseudoRow(i))
    const valid = snapshot(base)
    expect(valid.count).toBe(16)

    const resetCheck = (channel: PooledWindowStatsKnnChannel): void => {
      const state = channel.getState()
      expect(state.dimensionCount).toBe(0)
      expect(state.count).toBe(0)
      expect(state.ringSum).toEqual([])
    }

    const empty = new PooledWindowStatsKnnChannel(FAST)
    empty.setState(null)
    resetCheck(empty)
    empty.setState(undefined)
    resetCheck(empty)
    empty.setState()
    resetCheck(empty)
    empty.setState('bad' as unknown as Partial<PooledWindowStatsKnnState>)
    resetCheck(empty)

    const fed = new PooledWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 16; i++) fed.update(pseudoRow(i))
    const badConfig = clone(valid)
    ;(badConfig as { config: unknown }).config = { scales: [] }
    fed.setState(badConfig)
    resetCheck(fed)
    expect(fed.getConfig().scales).toHaveLength(2)

    for (const dims of [undefined, 0, -1, 1.5, Number.NaN]) {
      const channel = new PooledWindowStatsKnnChannel(FAST)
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
    const restoredCount = new PooledWindowStatsKnnChannel(FAST)
    restoredCount.setState(countDefault)
    expect(restoredCount.getState().dimensionCount).toBe(2)
    expect(restoredCount.getState().count).toBe(0)

    const countFraction = clone(valid)
    countFraction.count = 2.5
    countFraction.ringSum = []
    countFraction.ringSq = []
    countFraction.ringMax = []
    countFraction.ringMin = []
    const restoredFraction = new PooledWindowStatsKnnChannel(FAST)
    restoredFraction.setState(countFraction)
    expect(restoredFraction.getState().dimensionCount).toBe(2)
    expect(restoredFraction.getState().count).toBe(0)

    const ringCases: Array<(state: PooledWindowStatsKnnState) => void> = [
      (state) => { state.ringSum = state.ringSum.slice(1) },
      (state) => { state.ringSq = state.ringSq.slice(1) },
      (state) => { state.ringMax = state.ringMax.slice(1) },
      (state) => { state.ringMin = state.ringMin.slice(1) },
      (state) => { delete (state as Partial<PooledWindowStatsKnnState>).ringSum },
      (state) => { (state as { ringSum: unknown }).ringSum = 'x' },
      (state) => { state.ringSq[0] = Number.NaN },
    ]
    for (const mutate of ringCases) {
      const channel = new PooledWindowStatsKnnChannel(FAST)
      const state = clone(valid)
      mutate(state)
      channel.setState(state)
      resetCheck(channel)
    }

    for (const mutate of [
      (state: PooledWindowStatsKnnState) => { (state as { scales: unknown }).scales = null },
      (state: PooledWindowStatsKnnState) => { state.scales.pop() },
      (state: PooledWindowStatsKnnState) => { (state.scales[0] as unknown) = null },
    ]) {
      const channel = new PooledWindowStatsKnnChannel(FAST)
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
      (scale) => { scale.libSum = (scale.libSum as number[]).slice(1) },
      (scale) => { scale.libSum = [1, 2, 3, Number.NaN, 5] },
      (scale) => { scale.libSumSq = (scale.libSumSq as number[]).slice(1) },
      (scale) => { scale.libSumSq = 'x' },
    ]
    for (const mutate of scaleCases) {
      const channel = new PooledWindowStatsKnnChannel(FAST)
      const state = clone(valid)
      mutate(state.scales[0] as unknown as Record<string, unknown>)
      channel.setState(state)
      resetCheck(channel)
    }

    const defaults = clone(valid)
    const scale = defaults.scales[0] as unknown as Record<string, unknown>
    const originalCount = defaults.scales[0]!.libraryCount
    scale.librarySeen = -5
    scale.rngState = 1.5
    scale.distCount = -1
    scale.distMean = Number.NaN
    scale.distM2 = -2
    scale.lastZ = Number.POSITIVE_INFINITY
    const restoredDefaults = new PooledWindowStatsKnnChannel(FAST)
    restoredDefaults.setState(defaults)
    const restoredScale = restoredDefaults.getState().scales[0]!
    expect(restoredScale.librarySeen).toBe(originalCount)
    expect(restoredScale.rngState).toBe(0x9e3779b9)
    expect(restoredScale.distCount).toBe(0)
    expect(restoredScale.distMean).toBe(0)
    expect(restoredScale.distM2).toBe(0)
    expect(restoredScale.lastZ).toBe(0)

    const configFallback = clone(valid)
    delete (configFallback as Partial<PooledWindowStatsKnnState>).config
    const restoredFallback = new PooledWindowStatsKnnChannel(FAST)
    restoredFallback.setState(configFallback)
    expect(restoredFallback.getState().dimensionCount).toBe(2)
    expect(restoredFallback.getState().count).toBe(16)
    expect(restoredFallback.getConfig().scales).toHaveLength(2)

    const kept = clone(valid)
    kept.scales[0]!.librarySeen = kept.scales[0]!.libraryCount + 10
    kept.scales[0]!.rngState = 42
    kept.scales[0]!.distCount = 5
    kept.scales[0]!.distMean = 1.25
    kept.scales[0]!.distM2 = 0.5
    kept.scales[0]!.lastZ = 0.75
    const restoredKept = new PooledWindowStatsKnnChannel(FAST)
    restoredKept.setState(kept)
    const keptScale = restoredKept.getState().scales[0]!
    expect(keptScale.librarySeen).toBe(kept.scales[0]!.librarySeen)
    expect(keptScale.rngState).toBe(42)
    expect(keptScale.distCount).toBe(5)
    expect(keptScale.distMean).toBe(1.25)
    expect(keptScale.distM2).toBe(0.5)
    expect(keptScale.lastZ).toBe(0.75)
  })

  it('resets all learned state while preserving configuration', () => {
    const descending = new PooledWindowStatsKnnChannel({
      scales: [
        { windowLength: 8, stride: 2 },
        { windowLength: 4, stride: 1 },
      ],
      librarySize: 8,
      neighbors: 2,
      minLibrary: 2,
      standardizeMinHistory: 4,
    })
    for (let i = 0; i < 12; i++) descending.update([Math.sin(i), i * 0.1])
    expect(descending.getState().ringSum).toHaveLength(8)

    const channel = new PooledWindowStatsKnnChannel(FAST)
    for (let i = 0; i < 20; i++) channel.update(pseudoRow(i))
    channel.reset()
    expect(channel.dimensionCount).toBe(0)
    const state = channel.getState()
    expect(state.count).toBe(0)
    expect(state.ringSum).toEqual([])
    expect(state.dimensionCount).toBe(0)
    expect(state.scales.every((scale) => scale.libraryCount === 0)).toBe(true)
    expect(channel.getConfig()).toEqual({ ...DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG, ...FAST })
    expect(channel.update([1, 2])).toBe(0)
    expect(channel.dimensionCount).toBe(2)
  })
})
