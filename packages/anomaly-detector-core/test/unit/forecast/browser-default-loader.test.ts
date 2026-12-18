/**
 * Default browser WASM loader in a simulated browser fetch environment.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { readFile } from 'node:fs/promises'
import { BrowserAnofoxForecaster } from '../../../src/forecast/browser-adapter.js'

const originalFetch = globalThis.fetch

afterEach(() => {
  globalThis.fetch = originalFetch
})

describe('BrowserAnofoxForecaster — default loader', () => {
  it('loads the WASM binary through fetch() when no loader is injected', async () => {
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.startsWith('file:')) {
        const bytes = await readFile(decodeURIComponent(new URL(url).pathname))
        return new Response(bytes, { headers: { 'content-type': 'application/wasm' } })
      }
      return originalFetch(input, init)
    }) as typeof fetch

    const forecaster = new BrowserAnofoxForecaster()
    const context = Array.from({ length: 30 }, (_, i) => ({
      value: 50 + Math.sin(i / 5) * 2,
      timestamp: 1_700_000_000_000 + i * 60_000,
    }))
    const out = await forecaster.forecast(context, 3)
    expect(out.predicted).toHaveLength(3)
    expect(out.predicted.every(Number.isFinite)).toBe(true)
  })
})
