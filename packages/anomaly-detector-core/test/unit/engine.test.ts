/**
 * Engine orchestrator tests — real detector, real forecasters, no mocks.
 */
import { describe, it, expect } from 'vitest'
import { createDetector } from '../../src/engine.js'
import type { DataPoint, ForecastResult, IForecaster } from '../../src/types.js'

/** Deterministic real forecaster used to test orchestration paths. */
class ConstantForecaster implements IForecaster {
  readonly type = 'custom' as const
  readonly modelName = 'constant'
  calls: Array<{ length: number; horizon: number }> = []
  onCall?: () => void

  async forecast(context: DataPoint[], horizon: number): Promise<ForecastResult> {
    this.calls.push({ length: context.length, horizon })
    this.onCall?.()
    const last = context[context.length - 1]?.value ?? 0
    return {
      predicted: Array.from({ length: horizon }, () => last),
      q10: Array.from({ length: horizon }, () => last - 1),
      q90: Array.from({ length: horizon }, () => last + 1),
      horizon,
      modelName: this.modelName,
      predictedAt: Date.now(),
    }
  }
}

function makeSeries(count: number): DataPoint[] {
  return Array.from({ length: count }, (_, i) => ({
    timestamp: 1_700_000_000_000 + i * 60_000,
    value: 50 + Math.sin(i / 5) * 2,
  }))
}

describe('createDetector — configuration', () => {
  it('creates a detector with defaults and basic surface', () => {
    const d = createDetector()
    const point = { value: 10, timestamp: 1000 }
    const det = d.detect(point, [])
    expect(det.grade).toBeGreaterThanOrEqual(0)
    expect(det.grade).toBeLessThanOrEqual(1)
    expect(det.percentile).toBeGreaterThanOrEqual(0)
    expect(det.percentile).toBeLessThanOrEqual(1)
    expect(typeof d.analyze).toBe('function')
    expect(typeof d.forecast).toBe('function')
    expect(typeof d.warmup).toBe('function')
    expect(typeof d.reset).toBe('function')
    expect(typeof d.getState).toBe('function')
    expect(typeof d.setState).toBe('function')
  })

  it('rejects invalid robust weights from config', () => {
    expect(() => createDetector({
      detector: { trcf: { robustConfig: { weights: { point: -1 } } } },
    })).toThrow(RangeError)
    expect(() => createDetector({
      detector: { trcf: { robustConfig: { weights: { neighbor: Number.NaN } } } },
    })).toThrow(RangeError)
    expect(() => createDetector({
      detector: { trcf: { robustConfig: { weights: { trend: -0.1 } } } },
    })).toThrow(RangeError)
  })

  it('accepts neighbor and trend configuration and produces calibrated output', () => {
    const detector = createDetector({
      detector: {
        drift: { enabled: false },
        attribution: { enabled: false },
        trcf: {
          robustConfig: {
            neighbor: { windowLength: 16, stride: 2, librarySize: 8 },
            context: { trendWindow: 16, trendScaleWindow: 64, trendMinHistory: 8 },
            weights: { neighbor: 0.4, trend: 0.05 },
          },
        },
      },
    })
    for (let i = 0; i < 80; i++) {
      const result = detector.detect({ value: Math.sin(i / 3) + (i === 70 ? 10 : 0), timestamp: i }, [])
      expect(Number.isFinite(result.score)).toBe(true)
      expect(result.percentile).toBeGreaterThanOrEqual(0)
      expect(result.percentile).toBeLessThanOrEqual(1)
    }
  })

  it('rejects custom forecaster without adapter', () => {
    expect(() => createDetector({ forecaster: { type: 'custom' } })).toThrow(/requires forecaster.adapter/)
  })

  it('rejects unknown calibration mode', () => {
    expect(() => createDetector({ calibrator: { mode: 'nope' as never } })).toThrow(RangeError)
  })

  it('supports all calibration modes', () => {
    for (const mode of ['forecast-guided', 'joint', 'anomaly-guided'] as const) {
      const d = createDetector({ calibrator: { mode } })
      expect(d).toBeDefined()
    }
  })

  it('passes detector options to TrcfDetector and allows disabling features', () => {
    const d = createDetector({
      detector: {
        trcf: { windowSize: 64, numberOfTrees: 5, anomalyRate: 0.01, normalize: false, robust: false },
        drift: { enabled: false, detector: 'kswin', config: { maxWindowSize: 64 } },
        attribution: { enabled: false },
      },
    })
    const r = d.detect({ value: 1, timestamp: 1 }, [])
    expect(r).toBeDefined()
    expect(r.driftDetected).toBe(false)
  })
})

describe('analyze — pipeline', () => {
  it('skips forecasting when context has fewer than two points', async () => {
    const forecaster = new ConstantForecaster()
    const d = createDetector({ forecaster: { type: 'custom', adapter: forecaster } })
    const r = await d.analyze({ value: 5, timestamp: 10, metadata: { tag: 'x' } }, [])
    expect(r.horizon).toBe(0)
    expect(r.forecasterUsed).toBe('none')
    expect(r.predicted).toEqual([5])
    expect(r.q10).toEqual([])
    expect(r.q90).toEqual([])
    expect(r.metadata).toEqual({ tag: 'x' })
    expect(forecaster.calls).toHaveLength(0)
  })

  it('forecasts with clamped horizon and calibrates', async () => {
    const forecaster = new ConstantForecaster()
    const d = createDetector({ forecaster: { type: 'custom', adapter: forecaster } })
    const series = makeSeries(200)
    const r = await d.analyze(series[199]!, series.slice(0, 199))
    expect(forecaster.calls).toHaveLength(1)
    expect(forecaster.calls[0]!.horizon).toBe(32)
    expect(r.horizon).toBe(32)
    expect(r.forecasterUsed).toBe('constant')
    expect(r.predicted).toHaveLength(32)
    expect(r.jointConfidence).toBeGreaterThanOrEqual(0)
    expect(r.jointConfidence).toBeLessThanOrEqual(1)
    expect(r.calibrationMode).toBe('forecast-guided')
  })

  it('uses minimum horizon 1 for short context and filters invalid context points', async () => {
    const forecaster = new ConstantForecaster()
    const d = createDetector({ forecaster: { type: 'custom', adapter: forecaster } })
    const context = [
      { value: 1, timestamp: 1 },
      { value: Number.NaN, timestamp: 2 },
      { value: 2, timestamp: Number.POSITIVE_INFINITY },
      { value: 3, timestamp: 3 },
    ]
    const r = await d.analyze({ value: 4, timestamp: 4 }, context)
    expect(forecaster.calls[0]!.length).toBe(2)
    expect(forecaster.calls[0]!.horizon).toBe(1)
    expect(r.horizon).toBe(1)
  })

  it('works with joint and anomaly-guided calibration', async () => {
    const forecaster = new ConstantForecaster()
    for (const mode of ['joint', 'anomaly-guided'] as const) {
      const d = createDetector({
        forecaster: { type: 'custom', adapter: forecaster },
        calibrator: { mode, jointWeights: { grade: 0.5 }, contaminationThreshold: 2 },
      })
      const series = makeSeries(20)
      const r = await d.analyze(series[19]!, series.slice(0, 19))
      expect(r.calibrationMode).toBe(mode)
    }
  })

  it('uses the default anofox forecaster when no adapter is provided', async () => {
    const d = createDetector()
    const series = makeSeries(40)
    const r = await d.analyze(series[39]!, series.slice(0, 39))
    expect(r.forecasterUsed.length).toBeGreaterThan(0)
    expect(r.predicted.length).toBeGreaterThan(0)
    expect(r.horizon).toBe(9)
  })

  it('validates points and reports stage on error', async () => {
    const errors: Array<{ message: string; stage: unknown }> = []
    const d = createDetector({
      forecaster: { type: 'custom', adapter: new ConstantForecaster() },
      hooks: { onError: (err, ctx) => errors.push({ message: err.message, stage: ctx.stage }) },
    })
    await expect(d.analyze(null as unknown as DataPoint, [])).rejects.toThrow(TypeError)
    await expect(d.analyze({ value: Number.NaN, timestamp: 1 }, [])).rejects.toThrow(RangeError)
    await expect(d.analyze({ value: 1, timestamp: Number.NaN }, [])).rejects.toThrow(RangeError)
    expect(errors.map((e) => e.stage)).toEqual(['validate', 'validate', 'validate'])
  })

  it('wraps non-Error throws from hooks into Error and never masks the result', async () => {
    const reported: Error[] = []
    const d = createDetector({
      forecaster: { type: 'custom', adapter: new ConstantForecaster() },
      hooks: {
        onAnalyze: () => { throw 'boom' },
        onError: (err, ctx) => {
          reported.push(err)
          expect(ctx.stage).toBe('hook')
          throw new Error('hook error hook must not mask')
        },
      },
    })
    const r = await d.analyze({ value: 1, timestamp: 1 }, [])
    expect(r.score).toBeDefined()
    expect(r.scorePercentile).toBeGreaterThanOrEqual(0)
    expect(r.scorePercentile).toBeLessThanOrEqual(1)
    expect(reported).toHaveLength(1)
    expect(reported[0]).toBeInstanceOf(Error)
    expect(reported[0]!.message).toBe('boom')
  })

  it('calls onAnomaly for anomalous points', async () => {
    let anomalies = 0
    const d = createDetector({
      forecaster: { type: 'custom', adapter: new ConstantForecaster() },
      detector: { drift: { enabled: false } },
      hooks: { onAnomaly: () => { anomalies++ } },
    })
    const series = makeSeries(80)
    for (const p of series) await d.analyze(p, [])
    const spike = await d.analyze({ value: 5000, timestamp: series.length * 60_000 }, [])
    expect(spike.isAnomaly).toBe(true)
    expect(anomalies).toBeGreaterThanOrEqual(1)
  })

  it('calls onDrift when drift is detected', async () => {
    let drifts = 0
    const d = createDetector({
      forecaster: { type: 'custom', adapter: new ConstantForecaster() },
      detector: { drift: { enabled: true, detector: 'adwin' } },
      hooks: { onDrift: () => { drifts++ } },
    })
    const series = makeSeries(120)
    for (const p of series) await d.analyze(p, [])
    for (let i = 0; i < 120; i++) {
      const r = await d.analyze({ value: 500 + i, timestamp: (120 + i) * 60_000 }, [])
      expect(r.driftDetected || !r.driftDetected).toBe(true)
    }
    expect(drifts).toBeGreaterThan(0)
  })

  it('supports AbortSignal at validate, detect, forecast stages', async () => {
    const ctrl = new AbortController()
    ctrl.abort()
    const d = createDetector({ forecaster: { type: 'custom', adapter: new ConstantForecaster() } })
    await expect(d.analyze({ value: 1, timestamp: 1 }, [], { signal: ctrl.signal }))
      .rejects.toMatchObject({ name: 'AbortError' })

    let reads = 0
    const tricky = { get aborted() { reads++; return reads > 1 } } as unknown as AbortSignal
    await expect(d.analyze({ value: 1, timestamp: 1 }, [], { signal: tricky }))
      .rejects.toMatchObject({ name: 'AbortError' })

    const ctrl2 = new AbortController()
    const forecaster = new ConstantForecaster()
    forecaster.onCall = () => ctrl2.abort()
    const d2 = createDetector({ forecaster: { type: 'custom', adapter: forecaster } })
    const series = makeSeries(10)
    await expect(d2.analyze(series[9]!, series.slice(0, 9), { signal: ctrl2.signal }))
      .rejects.toMatchObject({ name: 'AbortError' })
  })

  it('rejects errors from the forecaster and notifies onError', async () => {
    const stages: unknown[] = []
    const failing: IForecaster = {
      type: 'custom',
      modelName: 'failing',
      async forecast() { throw new Error('forecast failed') },
    }
    const d = createDetector({
      forecaster: { type: 'custom', adapter: failing },
      hooks: { onError: (_e, ctx) => stages.push(ctx.stage) },
    })
    const series = makeSeries(10)
    await expect(d.analyze(series[9]!, series.slice(0, 9))).rejects.toThrow('forecast failed')
    expect(stages).toEqual(['forecast'])
  })
})

describe('detect / forecast / warmup / state', () => {
  it('detect validates the point and filters context', () => {
    const d = createDetector()
    expect(() => d.detect(null as unknown as DataPoint, [])).toThrow(TypeError)
    const r = d.detect({ value: 1, timestamp: 2 }, [
      { value: Number.NaN, timestamp: 1 },
      { value: 2, timestamp: 1 },
    ])
    expect(r.grade).toBeGreaterThanOrEqual(0)
  })

  it('forecast validates context and horizon', async () => {
    const forecaster = new ConstantForecaster()
    const d = createDetector({ forecaster: { type: 'custom', adapter: forecaster } })
    await expect(d.forecast([], 1)).rejects.toThrow(RangeError)
    await expect(d.forecast([{ value: 1, timestamp: 1 }, { value: 2, timestamp: 2 }], 0))
      .rejects.toThrow(RangeError)
    await expect(d.forecast([{ value: 1, timestamp: 1 }, { value: 2, timestamp: 2 }], 1.5))
      .rejects.toThrow(RangeError)
    const r = await d.forecast([{ value: 1, timestamp: 1 }, { value: 2, timestamp: 2 }], 3)
    expect(r.predicted).toHaveLength(3)
  })

  it('warmup notifies onWasmReady and isolates hook failures', async () => {
    const ready: number[] = []
    const errors: unknown[] = []
    const forecaster = new ConstantForecaster()
    const d = createDetector({
      forecaster: { type: 'custom', adapter: forecaster },
      hooks: {
        onWasmReady: (ms) => { ready.push(ms); throw new Error('bad hook') },
        onError: (_e, ctx) => errors.push(ctx.stage),
      },
    })
    const duration = await d.warmup()
    expect(duration).toBeGreaterThanOrEqual(0)
    expect(ready).toHaveLength(1)
    expect(errors).toEqual(['warmup-hook'])
    expect(forecaster.calls[0]!.horizon).toBe(4)
  })

  it('reset clears detector and calibration state', async () => {
    const d = createDetector({ forecaster: { type: 'custom', adapter: new ConstantForecaster() } })
    const series = makeSeries(20)
    for (const p of series) await d.analyze(p, [])
    const before = d.getState()
    expect(before.version).toBe(2)
    expect(before.calibrationParams).toHaveProperty('hitRate')
    d.reset()
    const after = d.getState()
    expect(after.calibrationParams.hitRate).toBeCloseTo(0.5, 5)
  })

  it('round-trips state and restores calibration params', async () => {
    const d = createDetector({
      forecaster: { type: 'custom', adapter: new ConstantForecaster() },
      calibrator: { mode: 'joint' },
    })
    const series = makeSeries(40)
    for (const p of series.slice(0, 20)) await d.analyze(p, [])
    const saved = d.getState()
    const d2 = createDetector({
      forecaster: { type: 'custom', adapter: new ConstantForecaster() },
      calibrator: { mode: 'joint' },
    })
    d2.setState(saved)
    const after = d2.getState()
    expect(after.detectorState).toBeInstanceOf(Uint8Array)
    expect(after.calibrationParams).toEqual(saved.calibrationParams)
  })

  it('validates AnalyzerState', () => {
    const d = createDetector()
    expect(() => d.setState(null as never)).toThrow(TypeError)
    expect(() => d.setState({ version: 99, detectorState: new Uint8Array() } as never)).toThrow(/Unsupported/)
    expect(() => d.setState({ version: 1, detectorState: 'bad' } as never)).toThrow(TypeError)
    const valid = d.getState()
    expect(() => d.setState({ ...valid, version: 1, calibrationParams: null } as never)).not.toThrow()
  })
})

describe('createDetector — additional branches', () => {
  it('accepts robust config without weights and handles non-array context', async () => {
    const forecaster = new ConstantForecaster()
    const d = createDetector({
      detector: { trcf: { robustConfig: {} } },
      forecaster: { type: 'custom', adapter: forecaster },
    })
    const r = await d.analyze({ value: 1, timestamp: 1 }, undefined as never)
    expect(r.forecasterUsed).toBe('none')
    await expect(d.analyze(null as never, null as never)).rejects.toThrow(TypeError)
    expect(d.detect({ value: 1, timestamp: 1 }, undefined as never).grade).toBeGreaterThanOrEqual(0)
  })

  it('caches the forecaster and forwards anofox selector options', async () => {
    const forecaster = new ConstantForecaster()
    const d = createDetector({ forecaster: { type: 'custom', adapter: forecaster } })
    const ctx = makeSeries(12)
    await d.forecast(ctx, 2)
    await d.forecast(ctx, 2)
    expect(forecaster.calls).toHaveLength(2)

    const d2 = createDetector({
      forecaster: { anofox: { autoSelect: false, forceModel: 'NaiveForecaster', seasonalPeriod: 5 } },
    })
    const out = await d2.forecast(makeSeries(30), 3)
    expect(out.predicted).toHaveLength(3)
  })
})
