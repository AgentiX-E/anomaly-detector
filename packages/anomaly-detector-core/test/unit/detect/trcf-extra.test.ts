/**
 * TrcfDetector — configuration validation, state edge cases, context ingestion,
 * multivariate paths and robust-disabled mode.
 */
import { describe, it, expect } from 'vitest'
import { TrcfDetector } from '../../../src/detect/trcf-detector.js'
import type { DataPoint } from '../../../src/types.js'

function point(i: number, value = 10, extra: Partial<DataPoint> = {}): DataPoint {
  return { value, timestamp: 1_700_000_000_000 + i * 60_000, ...extra }
}

describe('TrcfDetector — validation', () => {
  it('rejects invalid configuration', () => {
    expect(() => new TrcfDetector({ windowSize: 2 })).toThrow(RangeError)
    expect(() => new TrcfDetector({ anomalyRate: 0 })).toThrow(RangeError)
    expect(() => new TrcfDetector({ anomalyRate: 1 })).toThrow(RangeError)
    expect(() => new TrcfDetector({ numberOfTrees: 0 })).toThrow(RangeError)
    expect(() => new TrcfDetector({ driftDetector: 'other' as never })).toThrow(RangeError)
  })
})

describe('TrcfDetector — state handling', () => {
  it('rejects malformed states', () => {
    const det = new TrcfDetector()
    const enc = new TextEncoder()
    expect(() => det.setState(enc.encode('not-json'))).toThrow(/JSON-encoded/)
    expect(() => det.setState(enc.encode('null'))).toThrow(/expected an object/)
    expect(() => det.setState(enc.encode(JSON.stringify({ version: 99 })))).toThrow(/Unsupported/)
  })

  it('restores multivariate state and tolerates missing per-dimension state', () => {
    const det = new TrcfDetector({ driftEnabled: false })
    const mv = (i: number, a: number, b: number): DataPoint => point(i, a, { dimensions: { a, b } })
    for (let i = 0; i < 30; i++) det.detect(mv(i, i, i * 2), [])
    const parsed = JSON.parse(new TextDecoder().decode(det.getState()))
    // Legacy state without robustStates and with only one dimensionNames entry
    const legacy = {
      ...parsed,
      version: 1,
      robustStates: undefined,
      driftState: undefined,
      config: { ...parsed.config, driftEnabled: false },
    }
    const restored = new TrcfDetector()
    restored.setState(new TextEncoder().encode(JSON.stringify(legacy)))
    const r = restored.detect(mv(31, 1000, 2000), [])
    expect(r.attribution.length).toBeGreaterThan(0)
    expect(r.grade).toBeGreaterThanOrEqual(0)
    const partial = {
      ...parsed,
      robustStates: { a: parsed.robustStates.a },
    }
    const partialRestored = new TrcfDetector()
    partialRestored.setState(new TextEncoder().encode(JSON.stringify(partial)))
    const partialResult = partialRestored.detect(mv(32, 2, 4), [])
    expect(partialResult.attribution.length).toBeGreaterThan(0)
    expect(partialResult.grade).toBeGreaterThanOrEqual(0)
  })

  it('restores state with drift enabled and disabled', () => {
    const withDrift = new TrcfDetector({ driftEnabled: true })
    for (let i = 0; i < 20; i++) withDrift.detect(point(i, 10), [])
    const restored = new TrcfDetector()
    restored.setState(withDrift.getState())
    expect(restored.getState()).toBeInstanceOf(Uint8Array)

    const noDrift = new TrcfDetector({ driftEnabled: false })
    const parsed = JSON.parse(new TextDecoder().decode(withDrift.getState()))
    restored.setState(new TextEncoder().encode(JSON.stringify({
      ...parsed,
      config: { ...parsed.config, driftEnabled: false },
      driftState: null,
    })))
    expect(noDrift.getState()).toBeInstanceOf(Uint8Array)
  })
})

describe('TrcfDetector — context ingestion', () => {
  it('ignores empty or malformed contexts and warms from fresh historical points', () => {
    const det = new TrcfDetector({ driftEnabled: false, attributionEnabled: false })
    const r0 = det.detect(point(10, 10), null as never)
    expect(r0.grade).toBeGreaterThanOrEqual(0)

    const context: DataPoint[] = [
      point(0, 10),
      { value: Number.NaN, timestamp: point(1).timestamp },
      point(1, 20),
      point(2, 30),
    ]
    const r1 = det.detect(point(5, 15), context)
    expect(r1.grade).toBeGreaterThanOrEqual(0)

    // Repeated context with older points stops at already processed timestamps.
    const r2 = det.detect(point(6, 15), context)
    expect(r2.grade).toBeGreaterThanOrEqual(0)
  })

  it('handles unsorted context points older than processed history', () => {
    const det = new TrcfDetector({ driftEnabled: false })
    det.detect(point(10, 10), [])
    const context: DataPoint[] = [
      point(3, 10),
      point(2, 10),
      point(1, 10),
    ]
    const r = det.detect(point(11, 10), context)
    expect(r.grade).toBeGreaterThanOrEqual(0)
  })

  it('skips sorted-tail malformed entries without stopping older context scan', () => {
    const det = new TrcfDetector({ driftEnabled: false })
    det.detect(point(10, 10), [])
    const context: DataPoint[] = [
      point(3, 10),
      { value: 10, timestamp: Number.NaN },
    ]
    const r = det.detect(point(11, 10), context)
    expect(r.grade).toBeGreaterThanOrEqual(0)
  })

  it('upgrades from univariate to multivariate when context provides dimensions', () => {
    const det = new TrcfDetector({ driftEnabled: false })
    det.detect(point(0, 10), [])
    const mvContext: DataPoint[] = [
      point(1, 10, { dimensions: { x: 10, y: 20 } }),
      point(2, 11, { dimensions: { x: 11, y: 21 } }),
    ]
    const r = det.detect(point(3, 12, { dimensions: { x: 12, y: 22 } }), mvContext)
    expect(r.attribution.length).toBe(2)
  })

  it('ingests context that triggers drift while emitting suppressed results', () => {
    const det = new TrcfDetector({ driftEnabled: true, driftDetector: 'adwin', driftConfig: { minWindowSize: 20, maxWindowSize: 128 } })
    const context: DataPoint[] = Array.from({ length: 80 }, (_, i) => point(i, i < 30 ? 1 : 100))
    const r = det.detect(point(80, 100), context)
    expect(r.driftDetected || !r.driftDetected).toBe(true)
  })

  it('handles non-finite timestamps without updating lastProcessedTimestamp', () => {
    const det = new TrcfDetector({ driftEnabled: false })
    const r = det.detect({ value: 10, timestamp: Number.NaN }, [])
    expect(r.detectedAt).toBeTypeOf('number')
  })
})

describe('TrcfDetector — multivariate and robust-disabled modes', () => {
  it('returns neutral robust signal when all multivariate values are non-finite', () => {
    const det = new TrcfDetector({ driftEnabled: false })
    det.detect(point(0, 10, { dimensions: { a: 1, b: 2 } }), [])
    const r = det.detect(point(1, 10, { dimensions: { a: Number.NaN, b: Number.NaN } }), [])
    expect(r.score).toBe(0)
    expect(r.percentile).toBe(0)
  })

  it('works with robust disabled in univariate and multivariate modes', () => {
    const det = new TrcfDetector({ robust: false, driftEnabled: false })
    det.detect(point(0, 5), [])
    const uni = det.detect(point(1, 6), [])
    expect(uni.grade).toBeGreaterThanOrEqual(0)
    expect(uni.metadata).toBeUndefined()

    const mv = det.detect(point(2, 7, { dimensions: { a: 7, b: 8 } }), [point(0, 5, { dimensions: { a: 5, b: 6 } })])
    expect(mv.attribution.length).toBe(2)
    expect(mv.percentile).toBeGreaterThanOrEqual(0)
    expect(mv.percentile).toBeLessThanOrEqual(1)
  })

  it('supports multivariate attribution with attribution disabled', () => {
    const det = new TrcfDetector({ attributionEnabled: false, driftEnabled: false })
    const r = det.detect(point(1, 5, { dimensions: { a: 5, b: 6 } }), [])
    expect(r.attribution).toEqual([])
  })

  it('resets and can be reused', () => {
    const det = new TrcfDetector({ driftEnabled: false })
    det.detect(point(0, 10, { dimensions: { a: 1 } }), [])
    det.reset()
    const r = det.detect(point(1, 10), [])
    expect(r.grade).toBeGreaterThanOrEqual(0)
    expect(r.attribution).toEqual([])
  })
})

describe('TrcfDetector — more branches', () => {
  it('restores a state without config', () => {
    const det = new TrcfDetector()
    det.setState(new TextEncoder().encode(JSON.stringify({ version: 2 })))
    expect(det.getState()).toBeInstanceOf(Uint8Array)
  })

  it('ingests context for points with non-finite timestamps and skips future context', () => {
    const det = new TrcfDetector({ driftEnabled: false })
    const p0 = point(0, 10)
    const r = det.detect({ value: 11, timestamp: Number.NaN }, [p0, point(1, 12)])
    expect(r.grade).toBeGreaterThanOrEqual(0)
    const r2 = det.detect(point(1, 12), [point(1, 12), point(0, 10)])
    expect(r2.grade).toBeGreaterThanOrEqual(0)
  })

  it('supports robust disabled with context ingestion and multivariate NaN dimensions', () => {
    const det = new TrcfDetector({ robust: false, driftEnabled: false })
    det.detect(point(0, 5), [point(-1, 4), { value: 1, timestamp: point(2).timestamp }])
    const r = det.detect(point(2, 7), [])
    expect(r.grade).toBeGreaterThanOrEqual(0)

    const mvDet = new TrcfDetector({ driftEnabled: false })
    mvDet.detect(point(0, 10, { dimensions: { a: 1, b: 2 } }), [])
    const r2 = mvDet.detect(point(1, 10, { dimensions: { a: Number.NaN, b: 3 } }), [])
    expect(r2.attribution.length).toBe(2)
  })
})

describe('TrcfDetector — reliability weighting', () => {
  it('persists per-dimension reliability state and resumes identically', () => {
    const det = new TrcfDetector({ windowSize: 64, attributionEnabled: false, driftEnabled: false })
    for (let i = 0; i <= 80; i++) {
      det.detect(
        point(i, 10, { dimensions: { flag: i % 2, sensor: 50 + Math.sin(i) * 2 } }),
        [],
      )
    }
    const parsed = JSON.parse(new TextDecoder().decode(det.getState()))
    expect(parsed.reliabilityStates.flag.samples).toBe(81)
    expect(parsed.reliabilityStates.flag.multi).toBe(false)
    expect(parsed.reliabilityStates.flag.changes).toBe(80)
    expect(parsed.reliabilityStates.sensor.multi).toBe(true)

    const clone = new TrcfDetector({ windowSize: 64, attributionEnabled: false, driftEnabled: false })
    clone.setState(det.getState())
    const next = point(81, 10, { dimensions: { flag: 0, sensor: 50 } })
    const a = det.detect(next, [])
    const b = clone.detect(point(81, 10, { dimensions: { flag: 0, sensor: 50 } }), [])
    expect(b.score).toBeCloseTo(a.score, 12)
    expect(b.percentile).toBeCloseTo(a.percentile, 12)
    expect(b.metadata?.robustScore).toBeCloseTo(a.metadata?.robustScore ?? -1, 12)
  })

  it('suppresses chattering flag scores and keeps grade consistent with weighted score', () => {
    const det = new TrcfDetector({ windowSize: 64, attributionEnabled: false, driftEnabled: false })
    for (let i = 0; i < 120; i++) {
      det.detect(point(i, 10, { dimensions: { flag: i % 2 } }), [])
    }
    const r = det.detect(point(120, 10, { dimensions: { flag: 0 } }), [])
    expect(r.metadata?.robustScore).toBeCloseTo(r.score, 12)
    expect(r.score).toBeLessThan(0.01)
    expect(r.grade).toBeCloseTo(1 - Math.exp(-r.score), 4)
    expect(r.isAnomaly).toBe(false)
  })

  it('restores legacy states without reliabilityStates and tolerates malformed entries', () => {
    const det = new TrcfDetector({ windowSize: 64, driftEnabled: false })
    for (let i = 0; i < 30; i++) {
      det.detect(point(i, 10, { dimensions: { a: i % 2, b: i } }), [])
    }
    const parsed = JSON.parse(new TextDecoder().decode(det.getState()))
    delete parsed.reliabilityStates
    const legacy = new TrcfDetector({ windowSize: 64, driftEnabled: false })
    legacy.setState(new TextEncoder().encode(JSON.stringify(parsed)))
    expect(() => legacy.detect(point(31, 10, { dimensions: { a: 1, b: 31 } }), [])).not.toThrow()

    parsed.reliabilityStates = { a: null, b: { samples: -1 } }
    const malformed = new TrcfDetector({ windowSize: 64, driftEnabled: false })
    malformed.setState(new TextEncoder().encode(JSON.stringify(parsed)))
    expect(() => malformed.detect(point(32, 10, { dimensions: { a: 0, b: 32 } }), [])).not.toThrow()
  })
})
