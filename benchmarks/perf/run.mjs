#!/usr/bin/env node
/**
 * Performance and state-size contract for the built core detector.
 *
 * Measures three contracts on deterministic synthetic streams (fixed-seed LCG,
 * no external data, no labels):
 *
 *   1. Univariate full-detector point throughput through the same
 *      `createDetector()` configuration used by `benchmarks/nab/run.mjs`
 *      (drift and attribution disabled): <= 1.0 ms/point.
 *   2. Multivariate fused pipeline throughput for 3 dimensions through the
 *      same per-dimension detectors, reliability weighting, envelope, surge,
 *      pooled and anchored window-statistics kNN channels used by
 *      `benchmarks/tsb-ad-m/run.mjs`: <= 1.0 ms/row.
 *   3. Persisted detector-state size once the calibration windows saturate
 *      (<= 4 MiB binary state), plus state save/restore timing and an exact
 *      post-restore prediction check.
 *
 * Usage: node benchmarks/perf/run.mjs [out.json]
 */
import { writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { createDetector } from '../../packages/anomaly-detector-core/dist/index.js'
import {
  AnchoredWindowStatsKnnChannel,
  DimensionReliability,
  MultivariateEnvelopeChannel,
  MultivariateSurgeChannel,
  PooledWindowStatsKnnChannel,
  RobustResidualDetector,
  fuseMultivariateBaseScore,
} from '../../packages/anomaly-detector-core/dist/detect/index.js'

const UNIVARIATE_POINTS = 12000
const MULTIVARIATE_ROWS = 6000
const MULTIVARIATE_DIMS = 3
const STATE_LIMIT_BYTES = 4 * 1024 * 1024

const GATES = {
  univariateMsPerPoint: 1.0,
  multivariateMsPerRow: 1.0,
  stateBytes: STATE_LIMIT_BYTES,
  restoreMaxScoreDiff: 1e-9,
}

function makeRng(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

function makeSeries(n, seed) {
  const rng = makeRng(seed)
  const values = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const seasonal = 10 * Math.sin((2 * Math.PI * i) / 288)
    const noise = (rng() - 0.5) * 2
    const spike = i % 3000 === 2999 ? 15 : 0
    values[i] = 50 + seasonal + noise + spike
  }
  return values
}

function elapsedMs(fn) {
  const start = process.hrtime.bigint()
  fn()
  return Number(process.hrtime.bigint() - start) / 1e6
}

function finiteOnly(result) {
  return Number.isFinite(result.score) && Number.isFinite(result.percentile)
}

function measureUnivariate() {
  const values = makeSeries(UNIVARIATE_POINTS, 20261222)
  const points = new Array(UNIVARIATE_POINTS + 1)
  for (let i = 0; i <= UNIVARIATE_POINTS; i++) {
    const seasonal = 10 * Math.sin((2 * Math.PI * i) / 288)
    const value = i < UNIVARIATE_POINTS
      ? values[i]
      : 50 + seasonal + ((i * 2654435761) % 1000) / 500 - 0.5
    points[i] = { value, timestamp: i * 60000 }
  }
  const detector = createDetector({
    detector: { drift: { enabled: false }, attribution: { enabled: false } },
  })
  let allFinite = true
  const ms = elapsedMs(() => {
    for (let i = 0; i < UNIVARIATE_POINTS; i++) {
      if (!finiteOnly(detector.detect(points[i], []))) allFinite = false
    }
  })
  return { detector, points, ms, allFinite }
}

function measureMultivariate() {
  const dims = MULTIVARIATE_DIMS
  const n = MULTIVARIATE_ROWS
  const rng = makeRng(20261222)
  const columns = Array.from({ length: dims }, () => new Float64Array(n))
  for (let i = 0; i < n; i++) {
    const seasonal = 10 * Math.sin((2 * Math.PI * i) / 288)
    const noise = (rng() - 0.5) * 2
    columns[0][i] = 50 + seasonal + noise
    columns[1][i] = Math.cos(i * 0.03) + (rng() - 0.5)
    columns[2][i] = 0.5 * columns[0][i] + (rng() - 0.5) * 3
  }
  const detectors = columns.map(() => new RobustResidualDetector())
  const reliability = columns.map(() => new DimensionReliability())
  const envelope = new MultivariateEnvelopeChannel()
  const surge = new MultivariateSurgeChannel()
  const pooled = new PooledWindowStatsKnnChannel()
  const anchored = new AnchoredWindowStatsKnnChannel()
  const maxScore = new Float64Array(n)
  const sumScore = new Float64Array(n)
  const maxPercentile = new Float64Array(n)
  const counts = new Uint32Array(n)
  const row = new Array(dims)
  let allFinite = true
  const ms = elapsedMs(() => {
    for (let i = 0; i < n; i++) {
      for (let d = 0; d < dims; d++) {
        const signal = detectors[d].update(columns[d][i], 0)
        const weight = reliability[d].update(columns[d][i])
        const weighted = signal.score * weight
        if (weighted > maxScore[i]) maxScore[i] = weighted
        sumScore[i] += weighted
        if (signal.percentile > maxPercentile[i]) maxPercentile[i] = signal.percentile
        counts[i]++
      }
    }
    for (let i = 0; i < n; i++) {
      for (let d = 0; d < dims; d++) row[d] = columns[d][i]
      const base = fuseMultivariateBaseScore(maxScore[i], sumScore[i] / counts[i])
      const surgeEvidence = surge.update(row).evidence
      const pooledEvidence = pooled.update(row)
      const anchoredEvidence = anchored.update(row)
      const updated = envelope.updateWithPercentile(
        row,
        base,
        maxPercentile[i],
        surgeEvidence,
        pooledEvidence,
        anchoredEvidence,
      )
      if (!Number.isFinite(updated.score) || !Number.isFinite(updated.percentile)) {
        allFinite = false
      }
    }
  })
  return { ms, allFinite }
}

function measureState(univariate) {
  const { detector, points } = univariate
  const state = detector.getState()
  const stateBytes = state.detectorState?.byteLength ?? 0
  const stateMs = elapsedMs(() => detector.getState())
  const restored = createDetector({
    detector: { drift: { enabled: false }, attribution: { enabled: false } },
  })
  const setStateMs = elapsedMs(() => restored.setState(state))
  const expected = detector.detect(points[UNIVARIATE_POINTS], [])
  const actual = restored.detect(points[UNIVARIATE_POINTS], [])
  const scoreDiff = Math.abs(expected.score - actual.score)
  const percentileDiff = Math.abs(expected.percentile - actual.percentile)
  return {
    stateBytes,
    stateMs,
    setStateMs,
    scoreDiff,
    percentileDiff,
    restoreExact:
      scoreDiff <= GATES.restoreMaxScoreDiff && percentileDiff <= GATES.restoreMaxScoreDiff,
  }
}

const univariate = measureUnivariate()
const multivariate = measureMultivariate()
const state = measureState(univariate)

const univariateMsPerPoint = univariate.ms / UNIVARIATE_POINTS
const multivariateMsPerRow = multivariate.ms / MULTIVARIATE_ROWS
const report = {
  gates: GATES,
  univariate: {
    points: UNIVARIATE_POINTS,
    elapsedMs: Number(univariate.ms.toFixed(3)),
    msPerPoint: Number(univariateMsPerPoint.toFixed(6)),
    pointsPerSecond: Math.round(UNIVARIATE_POINTS / (univariate.ms / 1000)),
    finite: univariate.allFinite,
    pass: univariate.allFinite && univariateMsPerPoint <= GATES.univariateMsPerPoint,
  },
  multivariate: {
    rows: MULTIVARIATE_ROWS,
    dims: MULTIVARIATE_DIMS,
    elapsedMs: Number(multivariate.ms.toFixed(3)),
    msPerRow: Number(multivariateMsPerRow.toFixed(6)),
    finite: multivariate.allFinite,
    pass: multivariate.allFinite && multivariateMsPerRow <= GATES.multivariateMsPerRow,
  },
  state: {
    stateBytes: state.stateBytes,
    stateMs: Number(state.stateMs.toFixed(3)),
    setStateMs: Number(state.setStateMs.toFixed(3)),
    scoreDiff: state.scoreDiff,
    percentileDiff: state.percentileDiff,
    restoreExact: state.restoreExact,
    pass: state.stateBytes > 0 && state.stateBytes <= GATES.stateBytes && state.restoreExact,
  },
}
report.passed = report.univariate.pass && report.multivariate.pass && report.state.pass

console.log(
  `univariate: ${report.univariate.msPerPoint} ms/point (${report.univariate.pointsPerSecond} pts/s) ` +
    `[gate <= ${GATES.univariateMsPerPoint}] ${report.univariate.pass ? 'PASS' : 'FAIL'}`,
)
console.log(
  `multivariate: ${report.multivariate.msPerRow} ms/row (${MULTIVARIATE_DIMS} dims) ` +
    `[gate <= ${GATES.multivariateMsPerRow}] ${report.multivariate.pass ? 'PASS' : 'FAIL'}`,
)
console.log(
  `state: ${state.stateBytes} bytes, save ${report.state.stateMs} ms, restore ` +
    `${report.state.setStateMs} ms, exact ${state.restoreExact} ` +
    `[gate <= ${STATE_LIMIT_BYTES}] ${report.state.pass ? 'PASS' : 'FAIL'}`,
)

if (process.argv[2]) {
  const outPath = resolve(process.argv[2])
  writeFileSync(outPath, JSON.stringify(report, null, 2) + '\n')
  console.log(`wrote ${outPath}`)
}
if (!report.passed) process.exit(1)
