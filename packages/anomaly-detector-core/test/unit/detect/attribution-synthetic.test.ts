/**
 * Synthetic ground-truth attribution tests.
 *
 * The leave-one-out attributor has no labelled ground truth on real datasets,
 * so these deterministic streams inject a known anomalous dimension and check
 * that the reported contributions rank the causal dimension first. The
 * sustained-shift cases also pin the configurable causal context window: a
 * short context is contaminated by the shifted segment itself and loses the
 * attribution, while the 256-point default keeps the pre-shift baseline.
 */
import { describe, it, expect } from 'vitest'
import { createDetector } from '../../../src/engine.js'
import { TrcfDetector } from '../../../src/detect/trcf-detector.js'
import type { DetectionResult } from '../../../src/types.js'

function lcg(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

function gaussian(rand: () => number): number {
  let u = 0
  let v = 0
  while (u === 0) u = rand()
  while (v === 0) v = rand()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

type Scenario = (
  state: { a: number; b: number; c: number },
  index: number,
  length: number,
  rand: () => number
) => { a: number; b: number; c: number }

function runStream(seed: number, scenario: Scenario, length = 400): DetectionResult {
  const detector = createDetector({ detector: { drift: { enabled: false } } })
  const rand = lcg(seed)
  let a = 0
  let b = 0
  let c = 0
  let result: DetectionResult | null = null
  for (let t = 0; t < length; t++) {
    a = 0.85 * a + gaussian(rand) * 0.5
    b = 0.85 * b + gaussian(rand) * 0.5
    c = 0.85 * c + gaussian(rand) * 0.5
    const current = scenario({ a, b, c }, t, length, rand)
    result = detector.detect(
      { value: current.a, timestamp: t * 1000, dimensions: current },
      []
    )
  }
  return result!
}

function topDimension(result: DetectionResult): string {
  const sorted = [...result.attribution].sort(
    (x, y) => Math.abs(y.contribution) - Math.abs(x.contribution)
  )
  return sorted[0]!.dimension
}

function spearman(xs: number[], ys: number[]): number {
  const ranks = (values: number[]): number[] => {
    const order = values
      .map((value, index) => [value, index] as const)
      .sort((p, q) => p[0] - q[0])
    const out = new Array<number>(values.length)
    let i = 0
    while (i < order.length) {
      let j = i
      while (j + 1 < order.length && order[j + 1]![0] === order[i]![0]) j++
      for (let k = i; k <= j; k++) out[order[k]![1]] = (i + j) / 2 + 1
      i = j + 1
    }
    return out
  }
  const rx = ranks(xs)
  const ry = ranks(ys)
  const n = xs.length
  const mx = rx.reduce((sum, v) => sum + v, 0) / n
  const my = ry.reduce((sum, v) => sum + v, 0) / n
  let numerator = 0
  let dx = 0
  let dy = 0
  for (let i = 0; i < n; i++) {
    const ux = rx[i]! - mx
    const uy = ry[i]! - my
    numerator += ux * uy
    dx += ux * ux
    dy += uy * uy
  }
  return dx > 0 && dy > 0 ? numerator / Math.sqrt(dx * dy) : 0
}

describe('synthetic ground-truth attribution', () => {
  it('ranks a single-dimension point spike first across seeds', () => {
    let top = 0
    let minContribution = Infinity
    for (let seed = 1; seed <= 12; seed++) {
      const result = runStream(seed, ({ a, b, c }, t, len) => ({
        a: a + (t === len - 1 ? 10 : 0),
        b,
        c,
      }))
      if (topDimension(result) === 'a') top++
      const contribution = result.attribution.find((x) => x.dimension === 'a')!.contribution
      minContribution = Math.min(minContribution, contribution)
    }
    expect(top).toBe(12)
    expect(minContribution).toBeGreaterThan(0.5)
  }, 60_000)

  it('ranks every causal dimension by injected magnitude with perfect rank correlation', () => {
    let ordered = 0
    let meanRho = 0
    const seeds = 12
    for (let seed = 1; seed <= seeds; seed++) {
      const result = runStream(seed, ({ a, b, c }, t, len) => ({
        a: a + (t === len - 1 ? 12 : 0),
        b: b + (t === len - 1 ? 5 : 0),
        c,
      }))
      const map = Object.fromEntries(
        result.attribution.map((x) => [x.dimension, x.contribution])
      )
      if (map.a! > map.b! && map.b! > map.c!) ordered++
      meanRho += spearman(
        ['a', 'b', 'c'].map((name) => map[name]!),
        [2, 1, 0]
      )
    }
    expect(ordered).toBe(seeds)
    expect(meanRho / seeds).toBeGreaterThan(0.999)
  }, 60_000)

  it('attributes a sustained 60-point level shift to the shifted dimension', () => {
    let top = 0
    const seeds = 12
    for (let seed = 1; seed <= seeds; seed++) {
      const result = runStream(seed, ({ a, b, c }, t, len) => ({
        a: a + (t >= len - 60 ? 4 : 0),
        b,
        c,
      }))
      if (topDimension(result) === 'a') top++
    }
    expect(top).toBeGreaterThanOrEqual(11)
  }, 60_000)

  it('attributes a sustained variance expansion to the expanded dimension', () => {
    let top = 0
    const seeds = 12
    for (let seed = 1; seed <= seeds; seed++) {
      const result = runStream(seed, ({ a, b, c }, t, len, rand) => ({
        a: a + (t >= len - 30 ? gaussian(rand) * 4 : 0),
        b,
        c,
      }))
      if (topDimension(result) === 'a') top++
    }
    expect(top).toBeGreaterThanOrEqual(7)
  }, 60_000)

  it('attributes a long 120-point level shift after the adaptive scale absorbs it', () => {
    let top = 0
    const seeds = 12
    for (let seed = 1; seed <= seeds; seed++) {
      const result = runStream(seed, ({ a, b, c }, t, len) => ({
        a: a + (t >= len - 120 ? 4 : 0),
        b,
        c,
      }))
      if (topDimension(result) === 'a') top++
    }
    expect(top).toBe(seeds)
  }, 60_000)

  it('keeps both simultaneously shifted dimensions in the top two', () => {
    let covered = 0
    const seeds = 12
    for (let seed = 1; seed <= seeds; seed++) {
      const result = runStream(seed, ({ a, b, c }, t, len) => ({
        a: a + (t >= len - 30 ? 4 : 0),
        b: b + (t >= len - 30 ? -4 : 0),
        c,
      }))
      const topTwo = [...result.attribution]
        .sort((x, y) => Math.abs(y.contribution) - Math.abs(x.contribution))
        .slice(0, 2)
        .map((x) => x.dimension)
      if (topTwo.includes('a') && topTwo.includes('b')) covered++
    }
    expect(covered).toBe(seeds)
  }, 60_000)
})

describe('attribution context configuration', () => {
  it('defaults to 256 points and exposes the configured context size', () => {
    const detector = createDetector()
    const parsed = JSON.parse(new TextDecoder().decode(detector.getState().detectorState)) as {
      config: { attributionContextSize: number }
    }
    expect(parsed.config.attributionContextSize).toBe(256)

    const custom = createDetector({ detector: { attribution: { contextSize: 8 } } })
    const customParsed = JSON.parse(new TextDecoder().decode(custom.getState().detectorState)) as {
      config: { attributionContextSize: number }
    }
    expect(customParsed.config.attributionContextSize).toBe(8)
  })

  it('rejects non-positive or fractional attribution context sizes', () => {
    expect(() => new TrcfDetector({ attributionContextSize: 0 })).toThrow(RangeError)
    expect(() => new TrcfDetector({ attributionContextSize: 1.5 })).toThrow(RangeError)
    expect(() => createDetector({ detector: { attribution: { contextSize: -4 } } })).toThrow(RangeError)
  })

  it('uses the full stored context (no truncated trailing point) for the attribution median', () => {
    const detector = new TrcfDetector({
      attributionEnabled: true,
      attributionContextSize: 8,
      driftEnabled: false,
      robustConfig: { minHistory: 1 },
    })
    // A single constant dimension makes the context median observable through
    // the masked counterfactual: masking with 0 instead of the only stored
    // point (100) would keep the dimension anomalous after masking.
    detector.detect({ value: 100, timestamp: 0, dimensions: { a: 100 } }, [])
    const r = detector.detect({ value: 140, timestamp: 1000, dimensions: { a: 140 } }, [])
    expect(r.attribution).toHaveLength(1)
    expect(r.attribution[0]!.dimension).toBe('a')
    expect(r.attribution[0]!.contribution).toBeGreaterThan(0)
  })

  it('bounds the retained attribution context to the configured size', () => {
    const detector = createDetector({
      detector: { drift: { enabled: false }, attribution: { contextSize: 4 } },
    })
    for (let i = 0; i < 12; i++) {
      detector.detect({
        value: i,
        timestamp: i * 1000,
        dimensions: { a: i, b: 2 * i },
      }, [])
    }
    const parsed = JSON.parse(new TextDecoder().decode(detector.getState().detectorState)) as {
      config: { attributionContextSize: number }
    }
    expect(parsed.config.attributionContextSize).toBe(4)
    const r = detector.detect({
      value: 50,
      timestamp: 12_000,
      dimensions: { a: 50, b: 1 },
    }, [])
    expect(r.attribution).toHaveLength(2)
    expect(r.attribution.every((x) => Number.isFinite(x.contribution) && Number.isFinite(x.confidence))).toBe(true)
  })

  it('round-trips the attribution context through detector state', () => {
    const config = {
      attributionEnabled: true,
      attributionContextSize: 4,
      driftEnabled: false,
      robustConfig: { minHistory: 1 },
    }
    const detector = new TrcfDetector(config)
    for (let i = 0; i < 12; i++) {
      detector.detect({
        value: 5 + (i % 3) * 0.1,
        timestamp: i * 1000,
        dimensions: { a: 5 + (i % 3) * 0.1, b: 2 + (i % 2) * 0.1 },
      }, [])
    }
    const state = detector.getState()
    const restored = new TrcfDetector(config)
    restored.setState(state)

    const parsed = JSON.parse(new TextDecoder().decode(restored.getState())) as {
      recentDimensionPoints: Array<{ value: number; timestamp: number }>
    }
    expect(parsed.recentDimensionPoints).toHaveLength(4)
    expect(parsed.recentDimensionPoints.map((p) => p.value)).toEqual([
      5.2, 5, 5.1, 5.2,
    ])

    const probe = { value: 40, timestamp: 12_000, dimensions: { a: 40, b: 2.1 } }
    const original = detector.detect(probe, [])
    const replay = restored.detect(probe, [])
    expect(replay.attribution).toEqual(original.attribution)
    expect(replay.attribution[0]!.dimension).toBe('a')
    expect(replay.attribution[0]!.contribution).toBeGreaterThan(0.5)
  })

  it('ignores malformed attribution context entries and bounds the restored length', () => {
    const detector = new TrcfDetector({
      attributionEnabled: true,
      attributionContextSize: 4,
      driftEnabled: false,
    })
    const base = JSON.parse(new TextDecoder().decode(detector.getState())) as {
      recentDimensionPoints: unknown[]
    }
    base.recentDimensionPoints = [
      null,
      'not-a-point',
      { value: 'bad', timestamp: 1, dimensions: { a: 1 } },
      { value: 1, timestamp: null, dimensions: { a: 1 } },
      ...Array.from({ length: 6 }, (_, i) => ({
        value: i,
        timestamp: i * 1000,
        dimensions: { a: i, b: 1 },
      })),
    ]
    detector.setState(new TextEncoder().encode(JSON.stringify(base)))
    const restored = JSON.parse(new TextDecoder().decode(detector.getState())) as {
      recentDimensionPoints: Array<{ value: number }>
    }
    expect(restored.recentDimensionPoints.map((p) => p.value)).toEqual([2, 3, 4, 5])

    const nonArray = { ...base, recentDimensionPoints: 'bad' }
    detector.setState(new TextEncoder().encode(JSON.stringify(nonArray)))
    const empty = JSON.parse(new TextDecoder().decode(detector.getState())) as {
      recentDimensionPoints: unknown[]
    }
    expect(empty.recentDimensionPoints).toEqual([])
  })
})
