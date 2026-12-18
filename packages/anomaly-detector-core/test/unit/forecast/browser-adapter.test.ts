/**
 * BrowserAnofoxForecaster tests — real @sipemu/anofox-forecast WASM module
 * injected through the loader hook (no mocks).
 */
import { describe, it, expect } from 'vitest'
import { readFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import { BrowserAnofoxForecaster } from '../../../src/forecast/browser-adapter.js'

const req = createRequire(import.meta.url)

async function loadRealWasmModule(): Promise<Record<string, unknown>> {
  const mod = req('@sipemu/anofox-forecast') as Record<string, unknown>
  const jsPath = req.resolve('@sipemu/anofox-forecast')
  const bytes = await readFile(jsPath.replace(/\.js$/, '_bg.wasm'))
  await (mod.default as (b: Uint8Array) => Promise<void>)(bytes)
  return mod
}

function makeContext(length: number) {
  return Array.from({ length }, (_, i) => ({
    value: 100 + Math.sin(i / 6) * 5,
    timestamp: 1_700_000_000_000 + i * 60_000,
  }))
}

describe('BrowserAnofoxForecaster', () => {
  it('loads the real WASM module once and produces forecasts with intervals', async () => {
    let loads = 0
    const mod = await loadRealWasmModule()
    const forecaster = new BrowserAnofoxForecaster(true, undefined, async () => {
      loads++
      return mod
    })
    expect(forecaster.type).toBe('anofox')
    const context = makeContext(60)
    const first = await forecaster.forecast(context, 4)
    expect(first.horizon).toBe(4)
    expect(first.predicted).toHaveLength(4)
    expect(first.predicted.every(Number.isFinite)).toBe(true)
    expect(first.modelName.length).toBeGreaterThan(0)
    expect(forecaster.modelName).toBe(first.modelName)
    const second = await forecaster.forecast(context, 2)
    expect(second.predicted).toHaveLength(2)
    expect(loads).toBe(1)
  })

  it('supports forced model selection and validates inputs', async () => {
    const mod = await loadRealWasmModule()
    const forecaster = new BrowserAnofoxForecaster(false, { forceModel: 'ThetaForecaster' }, async () => mod)
    const out = await forecaster.forecast(makeContext(50), 3)
    expect(out.predicted).toHaveLength(3)
    expect(forecaster.modelName).toBe('ThetaForecaster')

    await expect(forecaster.forecast([], 3)).rejects.toThrow(RangeError)
    await expect(forecaster.forecast(makeContext(5), 0)).rejects.toThrow(RangeError)
  })
})
