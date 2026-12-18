/**
 * Engine in a browser-like global environment, exercising the browser
 * forecaster branch with the real WASM binary served through fetch.
 */
import { describe, it, expect, afterEach } from 'vitest'
import { readFile } from 'node:fs/promises'
import { createDetector } from '../../src/engine.js'

const g = globalThis as Record<string, unknown>
const originalFetch = globalThis.fetch
const originalWindow = g.window
const originalDocument = g.document

afterEach(() => {
  globalThis.fetch = originalFetch
  g.window = originalWindow
  g.document = originalDocument
})

describe('createDetector — browser environment branch', () => {
  it('uses BrowserAnofoxForecaster when window/document exist', async () => {
    g.window = { navigator: {} }
    g.document = {}
    globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
      if (url.startsWith('file:')) {
        const bytes = await readFile(decodeURIComponent(new URL(url).pathname))
        return new Response(bytes, { headers: { 'content-type': 'application/wasm' } })
      }
      return originalFetch(input, init)
    }) as typeof fetch

    const d = createDetector({
      forecaster: {
        type: 'anofox',
        anofox: { autoSelect: false, forceModel: 'ThetaForecaster', seasonalPeriod: 4 },
      },
    })
    const context = Array.from({ length: 40 }, (_, i) => ({
      value: 100 + Math.sin(i / 4) * 3,
      timestamp: 1_700_000_000_000 + i * 60_000,
    }))
    const r = await d.analyze(context[39]!, context.slice(0, 39))
    expect(r.predicted.length).toBeGreaterThan(0)
    expect(r.forecasterUsed).toBe('ThetaForecaster')
  })
})
