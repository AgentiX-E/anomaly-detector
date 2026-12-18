#!/usr/bin/env node
/**
 * TSB-AD univariate benchmark runner.
 *
 * Streams every series in a TSB-AD File_List through the causal univariate
 * robust detector (the scorer used by createDetector for univariate points)
 * with all channels enabled and writes raw scores and calibrated percentiles
 * as little-endian Float64 arrays compatible with evaluate.py.
 *
 * Usage:
 *   node benchmarks/tsb-ad/run.mjs <tsbDataDir> <fileList.csv> <outDir> [shardIndex] [shardCount]
 *
 * Optional environment variable:
 *   TSB_USE_ENGINE=1  Use createDetector() instead of RobustResidualDetector.
 *                     For univariate points both paths return identical score
 *                     and percentile values; the direct detector avoids the
 *                     multivariate RRCF cost on 18M+ points.
 */
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { RobustResidualDetector } from '../../packages/anomaly-detector-core/dist/detect/index.js'
import { createDetector } from '../../packages/anomaly-detector-core/dist/index.js'

const dataDir = resolve(process.argv[2] ?? process.env.TSB_AD_DIR ?? 'TSB-AD-U')
const fileListPath = resolve(process.argv[3] ?? process.env.TSB_FILE_LIST ?? 'TSB-AD-U-Eva.csv')
const outDir = resolve(process.argv[4] ?? 'tsb-results')
const shardIndex = Number(process.argv[5] ?? 0)
const shardCount = Number(process.argv[6] ?? 1)
const useEngine = process.env.TSB_USE_ENGINE === '1'

mkdirSync(outDir, { recursive: true })

const fileList = readFileSync(fileListPath, 'utf8')
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => line.replace(/^"|"$/g, '').split(',')[0])
  .slice(1)

const startedAt = Date.now()
let processed = 0
let totalPoints = 0

for (let index = shardIndex; index < fileList.length; index += shardCount) {
  const name = fileList[index]
  const raw = readFileSync(join(dataDir, name), 'utf8').trim()
  const lines = raw.split(/\r?\n/)
  const header = lines.shift()
  const columns = header.split(',')
  const labelColumn = columns.findIndex((column) => column.trim() === 'Label')
  if (labelColumn < 0) throw new Error(`Missing Label column in ${name}`)
  const valueColumn = labelColumn === 0 ? 1 : 0

  const scores = []
  const percentiles = []
  const detector = useEngine
    ? createDetector({ detector: { drift: { enabled: false }, attribution: { enabled: false } } })
    : null
  const robust = detector ? null : new RobustSignalAdapter()

  for (const line of lines) {
    if (!line) continue
    const fields = line.split(',')
    if (fields.some((field) => field.trim() === '' || field.trim().toLowerCase() === 'nan')) {
      continue
    }
    const value = Number(fields[valueColumn])
    if (!Number.isFinite(value)) continue
    if (detector) {
      const result = detector.detect({ value, timestamp: 0 }, [])
      scores.push(result.score)
      percentiles.push(result.percentile)
    } else {
      const signal = robust.update(value)
      scores.push(signal.score)
      percentiles.push(signal.percentile)
    }
    totalPoints++
  }

  const output = new Float64Array(scores.length * 2)
  for (let i = 0; i < scores.length; i++) {
    output[i * 2] = scores[i]
    output[i * 2 + 1] = percentiles[i]
  }
  const stem = name.replace(/\.csv$/i, '')
  writeFileSync(join(outDir, `${stem}.f64`), Buffer.from(output.buffer))
  processed++
}

const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
console.log(
  `shard ${shardIndex}/${shardCount}: ${processed} series / ${totalPoints} points in ${elapsed}s -> ${outDir}`
)

/** Thin adapter combining score and percentile from a fresh robust detector. */
function RobustSignalAdapter() {
  const detector = new RobustResidualDetector()
  return {
    update(value) {
      return detector.update(value, 0)
    },
  }
}
