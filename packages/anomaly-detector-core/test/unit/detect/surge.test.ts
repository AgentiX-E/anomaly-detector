/**
 * Causal multivariate surge-evidence channel — configuration validation,
 * continuity gating, volatility/dispersion surge detection, clip branches,
 * state round-trip and malformed snapshot tolerance.
 */
import { describe, it, expect } from 'vitest'
import {
  DEFAULT_SURGE_CONFIG,
  MultivariateSurgeChannel,
  normalizeSurgeConfig,
  type MultivariateSurgeConfigInput,
  type MultivariateSurgeState,
} from '../../../src/detect/surge.js'
import {
  DEFAULT_SURGE_CONFIG as EXPORTED_DEFAULT,
  MultivariateSurgeChannel as ExportedChannel,
  normalizeSurgeConfig as exportedNormalize,
} from '../../../src/detect/index.js'

const SMALL: MultivariateSurgeConfigInput = {
  dispersionWindow: 4,
  standardizeWindow: 4,
  standardizeFloor: 0.05,
  clip: 5,
  cusumAllowance: 0.25,
  cusumWeight: 0.1,
  baselineWindow: 4,
  excessWeight: 0.1,
  expansionWindow: 4,
  expansionWarmup: 12,
  expansionMinDeviation: 0.5,
  expansionWeight: 0.25,
}

function deepCopyState(state: MultivariateSurgeState): MultivariateSurgeState {
  return JSON.parse(JSON.stringify(state)) as MultivariateSurgeState
}

describe('multivariate surge channel', () => {
  it('exports defaults and normalizers through the detect entry point', () => {
    expect(EXPORTED_DEFAULT).toEqual(DEFAULT_SURGE_CONFIG)
    expect(exportedNormalize({})).toEqual(DEFAULT_SURGE_CONFIG)
    expect(exportedNormalize(null)).toEqual(DEFAULT_SURGE_CONFIG)
    expect(ExportedChannel).toBe(MultivariateSurgeChannel)
    expect(DEFAULT_SURGE_CONFIG).toEqual({
      dispersionWindow: 64,
      standardizeWindow: 2048,
      standardizeFloor: 0.05,
      clip: 5,
      cusumAllowance: 0.25,
      cusumWeight: 0.07,
      baselineWindow: 4096,
      excessWeight: 0.07,
      expansionWindow: 32,
      expansionWarmup: 1024,
      expansionMinDeviation: 0.5,
      expansionWeight: 0.175,
    })
  })

  it('normalizes partial configurations and returns defensive copies', () => {
    expect(normalizeSurgeConfig({ clip: 3 })).toEqual({ ...DEFAULT_SURGE_CONFIG, clip: 3 })
    expect(normalizeSurgeConfig({ dispersionWindow: 8, cusumWeight: 0.2 })).toEqual({
      ...DEFAULT_SURGE_CONFIG,
      dispersionWindow: 8,
      cusumWeight: 0.2,
    })
    const channel = new MultivariateSurgeChannel(SMALL)
    expect(channel.dimensionCount).toBe(0)
    const config = channel.getConfig()
    expect(config).toEqual({ ...DEFAULT_SURGE_CONFIG, ...SMALL })
    config.clip = 99
    expect(channel.getConfig().clip).toBe(5)
  })

  it('validates numeric ranges', () => {
    expect(() => normalizeSurgeConfig({ dispersionWindow: 3 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ dispersionWindow: 4.5 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ standardizeWindow: 1 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ standardizeWindow: 2.5 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ standardizeFloor: 0 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ standardizeFloor: Number.NaN })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ clip: 0 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ clip: Number.POSITIVE_INFINITY })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ cusumAllowance: -1 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ cusumWeight: -1 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ baselineWindow: 1 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ baselineWindow: 2.5 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ excessWeight: -1 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ expansionWindow: 3 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ expansionWindow: 4.5 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ expansionWindow: 4, expansionWarmup: 10 })).toThrow(
      RangeError,
    )
    expect(() => normalizeSurgeConfig({ expansionWarmup: 100.5 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ expansionMinDeviation: -1 })).toThrow(RangeError)
    expect(() => normalizeSurgeConfig({ expansionWeight: -1 })).toThrow(RangeError)
  })

  it('ignores invalid inputs and non-finite observations', () => {
    const channel = new MultivariateSurgeChannel(SMALL)
    const zero = { evidence: 0, cusum: 0, excess: 0, expansion: 0 }
    expect(channel.update(null as unknown as number[])).toEqual(zero)
    expect(channel.update(undefined as unknown as number[])).toEqual(zero)
    expect(channel.update({} as unknown as number[])).toEqual(zero)
    expect(channel.update([])).toEqual(zero)
    expect(channel.update([Number.NaN, Number.POSITIVE_INFINITY])).toEqual(zero)
    expect(channel.dimensionCount).toBe(2)
    const partial = channel.update([1, Number.NaN])
    expect(partial.evidence).toBeGreaterThanOrEqual(0)
    const arrayLike = channel.update({ length: 2, 0: 1, 1: 2 } as unknown as number[])
    expect(Number.isFinite(arrayLike.evidence)).toBe(true)
    expect(channel.getState().dimensions[0]!.samples).toBe(2)
    expect(channel.getState().dimensions[1]!.samples).toBe(1)
    const resized = channel.update([1, 2, 3])
    expect(channel.dimensionCount).toBe(3)
    expect(resized.evidence).toBe(0)
    expect(channel.getState().dimensions[0]!.samples).toBe(1)
  })

  it('stays silent during warmup and fires volatility and dispersion surge afterwards', () => {
    const channel = new MultivariateSurgeChannel(SMALL)
    const low = [10, 11, 12, 11]
    for (let i = 0; i < 12; i++) {
      const result = channel.update([low[i % 4]!])
      expect(result.expansion).toBe(0)
      expect(result.cusum).toBe(0)
      expect(result.evidence).toBe(0)
    }
    const fired = []
    for (let i = 12; i < 24; i++) {
      fired.push(channel.update([i % 2 === 0 ? 10 : 110]))
    }
    expect(Math.max(...fired.map((r) => r.expansion))).toBeGreaterThan(0)
    expect(Math.max(...fired.map((r) => r.cusum))).toBeGreaterThan(0)
    expect(Math.max(...fired.map((r) => r.excess))).toBeGreaterThan(0)
    expect(fired.every((r) => r.evidence >= 0)).toBe(true)
    expect(fired.slice(1).every((r) => r.evidence > 0)).toBe(true)
  })

  it('emits zero evidence from flat constants and suppresses binary expansion', () => {
    const flat = new MultivariateSurgeChannel(SMALL)
    for (let i = 0; i < 40; i++) {
      expect(flat.update([5])).toEqual({ evidence: 0, cusum: 0, excess: 0, expansion: 0 })
    }
    const strict = { ...SMALL, expansionMinDeviation: 0 }
    const lowBinary = [100, 0, 0, 0]
    const binary = new MultivariateSurgeChannel(strict)
    let peakCusum = 0
    for (let i = 0; i < 12; i++) binary.update([lowBinary[i % 4]!])
    for (let i = 12; i < 30; i++) {
      const result = binary.update([i % 2 === 0 ? 100 : 0])
      expect(result.expansion).toBe(0)
      peakCusum = Math.max(peakCusum, result.cusum)
    }
    expect(peakCusum).toBeGreaterThan(0)
    const continuousTwin = new MultivariateSurgeChannel(strict)
    for (let i = 0; i < 12; i++) continuousTwin.update([lowBinary[i % 4]! + (i === 2 ? 1 : 0)])
    let peakExpansion = 0
    for (let i = 12; i < 30; i++) {
      peakExpansion = Math.max(
        peakExpansion,
        continuousTwin.update([i % 2 === 0 ? 100 : 0]).expansion,
      )
    }
    expect(peakExpansion).toBeGreaterThan(0)
  })

  it('starts expansion only when a third distinct value makes a dimension continuous', () => {
    const channel = new MultivariateSurgeChannel(SMALL)
    for (let i = 0; i < 15; i++) {
      const result = channel.update([i % 2])
      expect(result.expansion).toBe(0)
    }
    const third = channel.update([100])
    expect(third.expansion).toBeGreaterThan(0)
    const state = channel.getState()
    expect(state.dimensions[0]!.continuous).toBe(true)
    expect(state.dimensions[0]!.first).toBe(0)
    expect(state.dimensions[0]!.second).toBe(1)
  })

  it('clips extreme standardised dispersion changes on both sides', () => {
    const channel = new MultivariateSurgeChannel({
      ...SMALL,
      standardizeWindow: 32,
      baselineWindow: 4,
    })
    for (let i = 0; i < 40; i++) channel.update([i % 2 === 0 ? 0 : 100])
    const spike = channel.update([1000])
    expect(spike.cusum).toBeGreaterThan(0)
    for (let i = 0; i < 80; i++) channel.update([5])
    const final = channel.update([5])
    expect(final.cusum).toBe(0)
  })

  it('keeps the larger expansion across dimensions', () => {
    const channel = new MultivariateSurgeChannel(SMALL)
    for (let i = 0; i < 12; i++) {
      channel.update([10 + (i % 3), 0.1 * (i % 3)])
    }
    let maxExpansion = 0
    for (let i = 12; i < 24; i++) {
      const result = channel.update([
        i % 2 === 0 ? 10 : 110,
        i % 2 === 0 ? 0 : 3,
      ])
      maxExpansion = Math.max(maxExpansion, result.expansion)
    }
    expect(maxExpansion).toBeGreaterThan(0)
  })

  it('round-trips warmup and calibrated state exactly', () => {
    const channel = new MultivariateSurgeChannel(SMALL)
    const dims = (i: number) => [10 + (i % 3), 0.2 * Math.sin(i)]
    for (let i = 0; i < 6; i++) channel.update(dims(i))
    const warmState = channel.getState()
    expect(warmState.dimensionCount).toBe(2)
    expect(warmState.dimensions[0]!.samples).toBe(6)
    expect(warmState.dimensions[0]!.dispRing).toHaveLength(4)
    expect(warmState.dimensions[0]!.expRing).toHaveLength(4)
    expect(warmState.dimensions[0]!.logStdRing).toHaveLength(3)
    expect(warmState.dimensions[0]!.anchorReady).toBe(false)
    expect(warmState.dimensions[0]!.expansionWarmup).toHaveLength(3)
    const warmRestored = new MultivariateSurgeChannel(SMALL)
    warmRestored.setState(warmState)
    for (let i = 6; i < 20; i++) {
      const a = channel.update(dims(i))
      const b = warmRestored.update(dims(i))
      expect(b).toEqual(a)
    }
    const calibrated = channel.getState()
    expect(calibrated.dimensions[0]!.anchorReady).toBe(true)
    expect(calibrated.dimensions[0]!.expansionWarmup).toEqual([])
    const restored = new MultivariateSurgeChannel(SMALL)
    restored.setState(calibrated)
    for (let i = 20; i < 30; i++) {
      const a = channel.update(dims(i))
      const b = restored.update(dims(i))
      expect(b).toEqual(a)
    }
    expect(restored.getState()).toEqual(channel.getState())
    channel.reset()
    expect(channel.getState()).toEqual({
      version: 1,
      config: { ...DEFAULT_SURGE_CONFIG, ...SMALL },
      dimensionCount: 0,
      dimensions: [],
      baselineRing: [],
      baselineSum: 0,
    })
  })

  it('restores fresh dimensions with null distinct values and stored config', () => {
    const channel = new MultivariateSurgeChannel(SMALL)
    const freshDim = {
      samples: 0,
      cusum: 0,
      first: null,
      second: null,
      continuous: false,
      dispRing: [],
      expRing: [],
      logStdRing: [],
      logStdSum: 0,
      logStdSumSq: 0,
      anchorReady: false,
      anchorCenter: 0,
      anchorScale: 0,
      expansionWarmup: [],
    }
    const state = {
      version: 1 as const,
      config: { ...DEFAULT_SURGE_CONFIG, ...SMALL },
      dimensionCount: 1,
      dimensions: [freshDim],
      baselineRing: [],
      baselineSum: 0,
    }
    channel.setState(state)
    expect(channel.dimensionCount).toBe(1)
    expect(channel.getState().dimensions[0]!.samples).toBe(0)
    expect(channel.update([1])).toEqual({
      evidence: 0,
      cusum: 0,
      excess: 0,
      expansion: 0,
    })
    channel.setState({ ...state, config: { ...SMALL, clip: 3 } })
    expect(channel.getConfig().clip).toBe(3)
    channel.setState({ ...state, config: undefined })
    expect(channel.getConfig().clip).toBe(3)
  })

  it('tolerates malformed snapshots by resetting', () => {
    const source = new MultivariateSurgeChannel(SMALL)
    for (let i = 0; i < 20; i++) source.update([10 + (i % 3), i % 2])
    const good = source.getState()
    const channel = new MultivariateSurgeChannel(SMALL)
    const expectReset = () => {
      const state = channel.getState()
      expect(state.dimensionCount).toBe(0)
      expect(state.dimensions).toEqual([])
      expect(state.baselineRing).toEqual([])
      expect(state.baselineSum).toBe(0)
    }
    channel.setState(null)
    expectReset()
    channel.setState(undefined)
    expectReset()
    channel.setState('bad' as never)
    expectReset()
    channel.setState(good)

    const invalidConfig = deepCopyState(good)
    invalidConfig.config = { ...invalidConfig.config, dispersionWindow: 1 }
    channel.setState(invalidConfig)
    expectReset()

    const badCount = deepCopyState(good)
    badCount.dimensionCount = 0
    channel.setState(badCount)
    expectReset()
    badCount.dimensionCount = 1.5
    channel.setState(badCount)
    expectReset()
    badCount.dimensionCount = 3
    channel.setState(badCount)
    expectReset()

    const badDims = deepCopyState(good)
    badDims.dimensions = null as never
    channel.setState(badDims)
    expectReset()

    const badEntry = deepCopyState(good)
    badEntry.dimensions[0] = null as never
    channel.setState(badEntry)
    expectReset()

    const badSamples = deepCopyState(good)
    badSamples.dimensions[0]!.samples = 1.5
    channel.setState(badSamples)
    expectReset()
    const negSamples = deepCopyState(good)
    negSamples.dimensions[0]!.samples = -1
    channel.setState(negSamples)
    expectReset()

    const badCusum = deepCopyState(good)
    badCusum.dimensions[0]!.cusum = -1
    channel.setState(badCusum)
    expectReset()

    const badFirst = deepCopyState(good)
    badFirst.dimensions[0]!.first = 'x' as never
    channel.setState(badFirst)
    expectReset()
    const badSecond = deepCopyState(good)
    badSecond.dimensions[0]!.second = Number.NaN
    channel.setState(badSecond)
    expectReset()

    const badDisp = deepCopyState(good)
    badDisp.dimensions[0]!.dispRing = null as never
    channel.setState(badDisp)
    expectReset()
    const longDisp = deepCopyState(good)
    longDisp.dimensions[0]!.dispRing = [1, 2, 3, 4, 5]
    channel.setState(longDisp)
    expectReset()
    const nanDisp = deepCopyState(good)
    nanDisp.dimensions[0]!.dispRing = [1, Number.NaN]
    channel.setState(nanDisp)
    expectReset()
    const badExp = deepCopyState(good)
    badExp.dimensions[0]!.expRing = 'bad' as never
    channel.setState(badExp)
    expectReset()
    const badLog = deepCopyState(good)
    badLog.dimensions[0]!.logStdRing = [Number.POSITIVE_INFINITY]
    channel.setState(badLog)
    expectReset()

    const badLogSum = deepCopyState(good)
    badLogSum.dimensions[0]!.logStdSum = Number.NaN
    channel.setState(badLogSum)
    expectReset()
    const badLogSq = deepCopyState(good)
    badLogSq.dimensions[0]!.logStdSumSq = -1
    channel.setState(badLogSq)
    expectReset()

    const badAnchorCenter = deepCopyState(good)
    badAnchorCenter.dimensions[0]!.anchorReady = true
    badAnchorCenter.dimensions[0]!.anchorCenter = Number.NaN
    channel.setState(badAnchorCenter)
    expectReset()
    const badAnchorScale = deepCopyState(good)
    badAnchorScale.dimensions[0]!.anchorReady = true
    badAnchorScale.dimensions[0]!.anchorScale = 0
    channel.setState(badAnchorScale)
    expectReset()

    const warm = new MultivariateSurgeChannel(SMALL)
    for (let i = 0; i < 5; i++) warm.update([10 + (i % 3)])
    const warmState = warm.getState()
    const inconsistentWarm = deepCopyState(warmState)
    inconsistentWarm.dimensions[0]!.samples = 12
    channel.setState(inconsistentWarm)
    expectReset()

    const badWarmList = deepCopyState(warmState)
    badWarmList.dimensions[0]!.expansionWarmup = null as never
    channel.setState(badWarmList)
    expectReset()
    const longWarm = deepCopyState(warmState)
    longWarm.dimensions[0]!.expansionWarmup = new Array(13).fill(1)
    channel.setState(longWarm)
    expectReset()
    const nanWarm = deepCopyState(warmState)
    nanWarm.dimensions[0]!.expansionWarmup = [1, Number.NaN]
    channel.setState(nanWarm)
    expectReset()

    const badBaseline = deepCopyState(good)
    badBaseline.baselineRing = 'bad' as never
    channel.setState(badBaseline)
    expectReset()
    const longBaseline = deepCopyState(good)
    longBaseline.baselineRing = [1, 2, 3, 4, 5]
    channel.setState(longBaseline)
    expectReset()
    const nanBaseline = deepCopyState(good)
    nanBaseline.baselineRing = [Number.NaN]
    channel.setState(nanBaseline)
    expectReset()
    const badBaselineSum = deepCopyState(good)
    badBaselineSum.baselineSum = Number.NaN
    channel.setState(badBaselineSum)
    expectReset()
  })
})
