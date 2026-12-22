/**
 * BrowserAnofoxForecaster — default WASM loader failure path.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { BrowserAnofoxForecaster } from '../../../src/forecast/browser-adapter.js'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('BrowserAnofoxForecaster — WASM initialization failure', () => {
  it('wraps fetch failures with actionable bundler guidance and keeps the cause', async () => {
    globalThis.fetch = (async () =>
      new Response('not found', { status: 404, statusText: 'Not Found' })) as typeof fetch

    const forecaster = new BrowserAnofoxForecaster()
    const context = Array.from({ length: 30 }, (_, i) => ({
      value: 50 + Math.sin(i / 5) * 2,
      timestamp: 1_700_000_000_000 + i * 60_000,
    }))

    let caught: unknown
    try {
      await forecaster.forecast(context, 3)
    } catch (error) {
      caught = error
    }
    expect(caught).toBeInstanceOf(Error)
    const error = caught as Error
    expect(error.message).toContain('optimizeDeps.exclude')
    expect(error.message).toContain('@sipemu/anofox-forecast')
    expect(error.cause).toBeInstanceOf(Error)
  })
})
