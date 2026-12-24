#!/usr/bin/env node
/**
 * TimesFM rolling-origin forecast backtest runner.
 *
 * Calls the production `TimesfmNodeAdapter` (multi-model
 * `@agentix-e/timesfm-node` 3.x runtime: TimesFM 2.5, Chronos-2 or Chronos-3)
 * on the exact same NAB origins, context length and horizon as `run.mjs`, and
 * writes the same JSON schema so `evaluate.py` scores every forecaster with
 * one protocol.
 *
 * Usage:
 *   TIMESFM_MODEL_PATH=/path/to/timesfm-2.5.onnx \
 *     node benchmarks/forecast/run-timesfm.mjs <nabDataDir> <out.json>
 *   FORECAST_FAMILY=chronos3 TIMESFM_MODEL_PATH=/path/to/chronos-3-small.onnx \
 *     node benchmarks/forecast/run-timesfm.mjs <nabDataDir> <out.json>
 *
 * Environment:
 *   TIMESFM_MODEL_PATH     required path to the ONNX model
 *                          (or FORECAST_MODEL_PATH)
 *   FORECAST_FAMILY=timesfm  timesfm | chronos2 | chronos3
 *   FORECAST_CONTEXT=256   context length in samples
 *   FORECAST_HORIZON=8     forecast horizon in samples
 *   FORECAST_WINDOWS=8     rolling origins per series
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { createNodeDetector } from '../../packages/anomaly-detector-node/dist/index.js'

const nabRoot = resolve(process.argv[2] ?? process.env.NAB_DIR ?? 'NAB')
const outPath = resolve(process.argv[3] ?? 'forecast-timesfm-results.json')
const contextLength = Number(process.env.FORECAST_CONTEXT ?? 256)
const horizon = Number(process.env.FORECAST_HORIZON ?? 8)
const windowsPerSeries = Number(process.env.FORECAST_WINDOWS ?? 8)
const modelPath = process.env.FORECAST_MODEL_PATH ?? process.env.TIMESFM_MODEL_PATH
const family = process.env.FORECAST_FAMILY ?? 'timesfm'
const FAMILY_MODEL = {
  timesfm: 'TimesFM-timesfm-2.5-200m',
  chronos2: 'Chronos2-chronos-2',
  chronos3: 'Chronos3-chronos-3',
}

if (!modelPath) throw new Error('TIMESFM_MODEL_PATH (or FORECAST_MODEL_PATH) must point to the ONNX model')
if (!(family in FAMILY_MODEL)) {
  throw new Error(`FORECAST_FAMILY must be one of timesfm | chronos2 | chronos3, got ${family}`)
}
if (!Number.isInteger(contextLength) || contextLength < 8) {
  throw new Error('FORECAST_CONTEXT must be an integer >= 8')
}
if (!Number.isInteger(horizon) || horizon < 1) {
  throw new Error('FORECAST_HORIZON must be a positive integer')
}
if (!Number.isInteger(windowsPerSeries) || windowsPerSeries < 1) {
  throw new Error('FORECAST_WINDOWS must be a positive integer')
}

function walk(dir) {
  return readdirSync(dir)
    .flatMap((entry) => {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) return walk(full)
      return full.endsWith('.csv') ? [full] : []
    })
    .sort()
}

function parseSeries(file) {
  const lines = readFileSync(file, 'utf8').trim().split(/\r?\n/).slice(1)
  const values = []
  const timestamps = []
  for (const line of lines) {
    const [rawTs, rawValue] = line.split(',')
    const value = Number(rawValue)
    if (!Number.isFinite(value)) continue
    const ts = Date.parse(rawTs)
    values.push(value)
    timestamps.push(Number.isFinite(ts) ? ts : values.length - 1)
  }
  return { values, timestamps }
}

function naiveScale(values) {
  if (values.length < 2) return 0
  let sum = 0
  for (let i = 1; i < values.length; i++) sum += Math.abs(values[i] - values[i - 1])
  return sum / (values.length - 1)
}

const files = walk(join(nabRoot, 'data'))
if (files.length === 0) throw new Error(`No NAB CSV files under ${join(nabRoot, 'data')}`)

const detector = createNodeDetector({
  forecaster: {
    type: 'timesfm',
    timesfm: { modelFamily: family, modelPath, contextWindow: contextLength, horizon },
  },
})
const windows = []
const failures = []
let observedModel = null
const startedAt = Date.now()
for (const file of files) {
  const name = relative(join(nabRoot, 'data'), file)
  const { values, timestamps } = parseSeries(file)
  const n = values.length
  if (n < contextLength + horizon) continue
  const maxStart = n - contextLength - horizon
  for (let k = 0; k < windowsPerSeries; k++) {
    const start = windowsPerSeries === 1
      ? Math.floor(maxStart / 2)
      : Math.floor((maxStart * k) / (windowsPerSeries - 1))
    const context = []
    for (let i = 0; i < contextLength; i++) {
      context.push({ value: values[start + i], timestamp: timestamps[start + i] })
    }
    const future = values.slice(start + contextLength, start + contextLength + horizon)
    try {
      const result = await detector.forecast(context, horizon)
      observedModel ??= result.modelName
      windows.push({
        file: name,
        start,
        model: result.modelName,
        scale: naiveScale(values.slice(start, start + contextLength)),
        lastValue: values[start + contextLength - 1],
        pred: result.predicted,
        q10: result.q10,
        q90: result.q90,
        future,
      })
    } catch (error) {
      failures.push({
        file: name,
        start,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }
}

const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
const payload = {
  config: { contextLength, horizon, windowsPerSeries, model: observedModel ?? FAMILY_MODEL[family] },
  series: files.map((file) => relative(join(nabRoot, 'data'), file)),
  windows,
  failures,
}
writeFileSync(outPath, JSON.stringify(payload))
console.log(
  `forecasted ${windows.length} windows (${failures.length} failures) across ` +
  `${payload.series.length} series in ${elapsed}s -> ${outPath}`
)
