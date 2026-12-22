#!/usr/bin/env node
/**
 * TSB-AD multivariate benchmark runner.
 *
 * Streams every series in a TSB-AD-M File_List through the same per-dimension
 * causal RobustResidualDetector instances and max/mean fusion that
 * TrcfDetector.processMultivariateRobust() uses for the public detector's
 * multivariate `score` and `percentile` outputs. Writing the fused scores
 * directly avoids the orthogonal RRCF/attribution work and keeps the
 * multivariate protocol strictly causal and reproducible.
 *
 * Usage:
 *   node benchmarks/tsb-ad-m/run.mjs <dataDir> <fileList.csv> <outDir> [shardIndex] [shardCount]
 *
 * Environment:
 *   TSB_RESUME=1        Skip series whose output file already exists.
 *   TSB_VERIFY_ENGINE=1 Compare the first 200 points of the first assigned
 *                       series against createDetector() (multivariate path).
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import {
  AnchoredWindowStatsKnnChannel,
  DimensionReliability,
  MultivariateEnvelopeChannel,
  MultivariateSurgeChannel,
  PooledWindowStatsKnnChannel,
  RobustResidualDetector,
  fuseMultivariateBaseScore,
} from '../../packages/anomaly-detector-core/dist/detect/index.js'

const dataDir = resolve(process.argv[2] ?? process.env.TSB_AD_M_DIR ?? 'TSB-AD-M')
const fileListPath = resolve(process.argv[3] ?? process.env.TSB_M_FILE_LIST ?? 'TSB-AD-M-Eva.csv')
const outDir = resolve(process.argv[4] ?? 'tsb-ad-m-results')
const shardIndex = Number(process.argv[5] ?? 0)
const shardCount = Number(process.argv[6] ?? 1)
const resume = process.env.TSB_RESUME === '1'
const verifyEngine = process.env.TSB_VERIFY_ENGINE === '1'

mkdirSync(outDir, { recursive: true })

const fileList = readFileSync(fileListPath, 'utf8')
  .trim()
  .split(/\r?\n/)
  .filter(Boolean)
  .map((line) => line.replace(/^"|"$/g, '').split(',')[0])
  .slice(1)

function isMissing(field) {
  const t = field.trim()
  return t === '' || /^(nan|na|null|none)$/i.test(t)
}

function parseSeries(name) {
  const raw = readFileSync(join(dataDir, name), 'utf8')
  const lines = raw.split(/\r?\n/)
  const header = lines.shift().split(',')
  const labelIndex = header.findIndex((column) => column.trim() === 'Label')
  if (labelIndex < 0) throw new Error(`Missing Label column in ${name}`)
  const featureIndices = []
  for (let i = 0; i < header.length; i++) if (i !== labelIndex) featureIndices.push(i)
  const columns = Array.from({ length: featureIndices.length }, () => [])
  const labelTokens = []
  for (const line of lines) {
    if (!line) continue
    const fields = line.split(',')
    if (fields.length !== header.length) continue
    let missing = false
    for (let i = 0; i < fields.length; i++) {
      if (isMissing(fields[i])) { missing = true; break }
    }
    if (missing) continue
    let bad = false
    const row = new Array(featureIndices.length)
    for (let j = 0; j < featureIndices.length; j++) {
      const v = Number(fields[featureIndices[j]])
      if (Number.isNaN(v)) { bad = true; break }
      row[j] = v
    }
    if (bad) continue
    for (let j = 0; j < featureIndices.length; j++) columns[j].push(row[j])
    labelTokens.push(fields[labelIndex])
  }
  return { columns, labelTokens }
}

function scoreSeries(columns) {
  const dims = columns.length
  const n = columns[0].length
  const maxScore = new Float64Array(n)
  const sumScore = new Float64Array(n)
  const maxPercentile = new Float64Array(n)
  const counts = new Uint32Array(n)
  for (let d = 0; d < dims; d++) {
    const detector = new RobustResidualDetector()
    const reliability = new DimensionReliability()
    const column = columns[d]
    for (let i = 0; i < n; i++) {
      const value = column[i]
      if (!Number.isFinite(value)) continue
      const signal = detector.update(value, 0)
      const weightedScore = signal.score * reliability.update(value)
      if (weightedScore > maxScore[i]) maxScore[i] = weightedScore
      sumScore[i] += weightedScore
      if (signal.percentile > maxPercentile[i]) maxPercentile[i] = signal.percentile
      counts[i]++
    }
  }
  const output = new Float64Array(n * 2)
  const envelope = new MultivariateEnvelopeChannel()
  const surge = new MultivariateSurgeChannel()
  const pooledStatsKnn = new PooledWindowStatsKnnChannel()
  const anchoredStatsKnn = new AnchoredWindowStatsKnnChannel()
  const row = new Array(dims)
  for (let i = 0; i < n; i++) {
    const count = counts[i]
    if (count === 0) continue
    for (let d = 0; d < dims; d++) row[d] = columns[d][i]
    const baseCombined = fuseMultivariateBaseScore(maxScore[i], sumScore[i] / count)
    const surgeEvidence = surge.update(row).evidence
    const pooledEvidence = pooledStatsKnn.update(row)
    const anchoredEvidence = anchoredStatsKnn.update(row)
    const updated = envelope.updateWithPercentile(
      row,
      baseCombined,
      maxPercentile[i],
      surgeEvidence,
      pooledEvidence,
      anchoredEvidence,
    )
    output[i * 2] = updated.score
    output[i * 2 + 1] = updated.percentile
  }
  return output
}

async function verifyAgainstEngine(columns, expected) {
  const { createDetector } = await import('../../packages/anomaly-detector-core/dist/index.js')
  const n = Math.min(200, columns[0].length)
  const engine = createDetector({ detector: { drift: { enabled: false }, attribution: { enabled: false } } })
  let maxDiffScore = 0
  let maxDiffPercentile = 0
  for (let i = 0; i < n; i++) {
    const dimensions = {}
    for (let d = 0; d < columns.length; d++) dimensions[String(d)] = columns[d][i]
    const result = engine.detect({ value: columns[0][i], timestamp: 0, dimensions }, [])
    maxDiffScore = Math.max(maxDiffScore, Math.abs(result.score - expected[i * 2]))
    maxDiffPercentile = Math.max(maxDiffPercentile, Math.abs(result.percentile - expected[i * 2 + 1]))
  }
  if (maxDiffScore > 1e-9 || maxDiffPercentile > 1e-9) {
    throw new Error(`engine mismatch: score ${maxDiffScore}, percentile ${maxDiffPercentile}`)
  }
  console.log(`engine verification: first ${n} points match (max diff <= 1e-9)`)
}

const startedAt = Date.now()
let processed = 0
let totalPoints = 0
for (let index = shardIndex; index < fileList.length; index += shardCount) {
  const name = fileList[index]
  const stem = name.replace(/\.csv$/i, '')
  const outputPath = join(outDir, `${stem}.f64`)
  if (resume && existsSync(outputPath)) continue
  const { columns, labelTokens } = parseSeries(name)
  const n = columns[0].length
  if (labelTokens.length !== n) throw new Error(`label alignment failed for ${name}`)
  const output = scoreSeries(columns)
  if (verifyEngine && processed === 0) await verifyAgainstEngine(columns, output)
  writeFileSync(outputPath, Buffer.from(output.buffer))
  totalPoints += n
  processed++
  if (processed % 5 === 0) {
    console.log(`shard ${shardIndex}/${shardCount}: ${processed} series / ${totalPoints} rows`)
  }
}
const elapsed = ((Date.now() - startedAt) / 1000).toFixed(1)
console.log(`shard ${shardIndex}/${shardCount}: ${processed} series / ${totalPoints} rows in ${elapsed}s -> ${outDir}`)
