#!/usr/bin/env node
/**
 * NAB benchmark runner.
 *
 * Streams every CSV under <nabDataDir> through the built core detector and
 * writes per-point raw scores and calibrated percentiles for evaluation.
 *
 * Usage:
 *   node benchmarks/nab/run.mjs /path/to/NAB /tmp/nab-results.json
 */
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createDetector } from '../../packages/anomaly-detector-core/dist/index.js'

const here = fileURLToPath(new URL('.', import.meta.url))
const nabRoot = resolve(process.argv[2] ?? process.env.NAB_DIR ?? join(here, 'NAB'))
const outPath = resolve(process.argv[3] ?? 'nab-results.json')

function walk(dir) {
  return readdirSync(dir)
    .flatMap((entry) => {
      const full = join(dir, entry)
      if (statSync(full).isDirectory()) return walk(full)
      return full.endsWith('.csv') ? [full] : []
    })
    .sort()
}

const files = walk(join(nabRoot, 'data'))
if (files.length === 0) {
  throw new Error(`No NAB CSV files found under ${join(nabRoot, 'data')}`)
}

const results = {}
const startedAt = Date.now()
let totalPoints = 0

for (const file of files) {
  const rel = relative(join(nabRoot, 'data'), file)
  const lines = readFileSync(file, 'utf8').trim().split('\n').slice(1)
  const detector = createDetector({
    detector: { drift: { enabled: false }, attribution: { enabled: false } },
  })
  const scores = []
  const percentiles = []
  for (const line of lines) {
    const [ts, value] = line.split(',')
    const result = detector.detect({ value: Number(value), timestamp: Date.parse(ts) }, [])
    scores.push(result.score)
    percentiles.push(result.percentile)
    totalPoints++
  }
  results[rel] = { scores, percentiles }
}

writeFileSync(outPath, JSON.stringify(results))
const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
console.log(`Scored ${files.length} series / ${totalPoints} points in ${elapsed}s -> ${outPath}`)
