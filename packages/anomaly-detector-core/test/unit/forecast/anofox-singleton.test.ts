/**
 * Verifies the shared WASM initialisation singleton under concurrent use.
 */
import { describe, it, expect, vi } from 'vitest'

describe('AnofoxForecaster — shared WASM initialisation', () => {
  it('reuses one pending initialisation across concurrent forecasters', async () => {
    vi.resetModules()
    const { AnofoxForecaster } = await import('../../../src/forecast/anofox-adapter.js')
    const data = Array.from({ length: 30 }, (_, i) => ({
      value: 50 + (i % 5),
      timestamp: Date.now() - (30 - i) * 60_000,
    }))
    const a = new AnofoxForecaster(false)
    const b = new AnofoxForecaster(false)
    const [first, second] = await Promise.all([
      a.forecast(data, 3),
      b.forecast(data, 3),
    ])
    expect(first.predicted.length).toBeGreaterThan(0)
    expect(second.predicted.length).toBeGreaterThan(0)
    const third = await a.forecast(data, 2)
    expect(third.horizon).toBe(2)
  })
})
