/**
 * Node entry tests — real core detector with TimesFM adapter injection.
 */
import { describe, it, expect } from 'vitest'
import { createNodeDetector, TimesfmNodeAdapter } from '../src/index.js'
import type { TimesfmModelLike } from '../src/adapter.js'

const model: TimesfmModelLike = {
  async forecast(horizon) {
    return {
      pointForecast: [Array.from({ length: horizon }, (_, i) => 42 + i)],
      quantileForecast: [Array.from({ length: horizon }, (_, i) =>
        Array.from({ length: 10 }, (_, q) => 42 + i + q - 5))],
    }
  },
}

function context(length: number) {
  return Array.from({ length }, (_, i) => ({
    value: 10 + Math.sin(i / 4) * 2,
    timestamp: 1_700_000_000_000 + i * 60_000,
  }))
}

describe('createNodeDetector', () => {
  it('creates a core detector for the default forecaster', async () => {
    const d = createNodeDetector()
    const r = await d.analyze({ value: 1, timestamp: 1 }, [])
    expect(r.forecasterUsed).toBe('none')
    expect(d.detect({ value: 1, timestamp: 1 }, []).grade).toBeGreaterThanOrEqual(0)
  })

  it('wires TimesfmNodeAdapter when timesfm config is provided', async () => {
    const d = createNodeDetector({
      forecaster: { type: 'timesfm', timesfm: { modelInstance: model, horizon: 8 } },
    })
    const ctx = context(20)
    const r = await d.analyze(ctx[19]!, ctx.slice(0, 19))
    expect(r.forecasterUsed).toContain('TimesFM-')
    expect(r.predicted[0]).toBe(42)
    expect(r.horizon).toBe(4)
  })

  it('prefers an explicitly provided adapter', async () => {
    const adapter = new TimesfmNodeAdapter({ modelInstance: model })
    const d = createNodeDetector({
      forecaster: { type: 'timesfm', adapter },
    })
    const ctx = context(12)
    const r = await d.analyze(ctx[11]!, ctx.slice(0, 11))
    expect(r.predicted[0]).toBe(42)
    expect(r.forecasterUsed).toContain('TimesFM-')
  })

  it('passes custom forecaster adapters through unchanged', async () => {
    const adapter = new TimesfmNodeAdapter({ modelInstance: model })
    const d = createNodeDetector({ forecaster: { type: 'custom', adapter } })
    const r = await d.forecast(context(10), 2)
    expect(r.predicted).toEqual([42, 43])
  })
})

describe('documented TimesfmConfig example', () => {
  it('accepts the documented modelPath/executionProvider configuration', () => {
    const detector = createNodeDetector({
      forecaster: {
        type: 'timesfm',
        timesfm: {
          modelPath: './models/timesfm-2.5-200m.onnx',
          model: 'timesfm-2.5-200m',
          contextWindow: 1024,
          horizon: 64,
          executionProvider: 'cpu',
        },
      },
    })
    expect(typeof detector.analyze).toBe('function')
    expect(typeof detector.forecast).toBe('function')
  })
})
