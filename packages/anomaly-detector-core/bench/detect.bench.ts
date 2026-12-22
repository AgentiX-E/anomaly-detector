/**
 * Steady-state micro-benchmarks for the core detection pipeline.
 *
 * Run with `pnpm --filter @agentix-e/anomaly-detector-core bench`.
 * `benchmarks/perf/run.mjs` is the end-to-end gate; these benches profile the
 * hot paths in isolation on deterministic synthetic streams.
 */
import { test } from 'vitest'
import { createDetector } from '../src/engine.js'
import {
  AnchoredWindowStatsKnnChannel,
  DimensionReliability,
  fuseMultivariateBaseScore,
  MultivariateEnvelopeChannel,
  MultivariateSurgeChannel,
  PooledWindowStatsKnnChannel,
  RobustResidualDetector,
} from '../src/detect/index.js'

function makeRng(seed: number): () => number {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

function makeSeries(n: number, seed: number): number[] {
  const rng = makeRng(seed)
  const values: number[] = []
  for (let i = 0; i < n; i++) {
    const seasonal = 10 * Math.sin((2 * Math.PI * i) / 288)
    const noise = (rng() - 0.5) * 2
    values.push(50 + seasonal + noise)
  }
  return values
}

const STREAM = makeSeries(4096, 20261222)

test('univariate detection', async ({ bench }) => {
  {
    const detector = new RobustResidualDetector()
    let cursor = 0
    await bench('RobustResidualDetector.update', () => {
      for (let k = 0; k < 256; k++) {
        const index = cursor % STREAM.length
        cursor++
        detector.update(STREAM[index]!, index * 60000)
      }
    }).run()
  }

  {
    const detector = createDetector({
      detector: { drift: { enabled: false }, attribution: { enabled: false } },
    })
    let cursor = 0
    await bench('createDetector().detect', () => {
      for (let k = 0; k < 128; k++) {
        const index = cursor % STREAM.length
        cursor++
        detector.detect({ value: STREAM[index]!, timestamp: index * 60000 }, [])
      }
    }).run()
  }
})

test('multivariate fused pipeline (3 dims)', async ({ bench }) => {
  const dims = 3
  const rows = 1024
  const rng = makeRng(20261222)
  const columns = Array.from({ length: dims }, () => new Float64Array(rows))
  for (let i = 0; i < rows; i++) {
    const seasonal = 10 * Math.sin((2 * Math.PI * i) / 288)
    columns[0]![i] = 50 + seasonal + (rng() - 0.5) * 2
    columns[1]![i] = Math.cos(i * 0.03) + (rng() - 0.5)
    columns[2]![i] = 0.5 * columns[0]![i]! + (rng() - 0.5) * 3
  }
  const detectors = columns.map(() => new RobustResidualDetector())
  const reliability = columns.map(() => new DimensionReliability())
  const envelope = new MultivariateEnvelopeChannel()
  const surge = new MultivariateSurgeChannel()
  const pooled = new PooledWindowStatsKnnChannel()
  const anchored = new AnchoredWindowStatsKnnChannel()
  const row = new Array<number>(dims)
  let cursor = 0
  await bench('RobustResidualDetector + envelope + surge + pooled + anchored kNN', () => {
    for (let k = 0; k < 64; k++) {
      const i = cursor % rows
      cursor++
      let maxScore = 0
      let sumScore = 0
      let maxPercentile = 0
      for (let d = 0; d < dims; d++) {
        const signal = detectors[d]!.update(columns[d]![i]!, 0)
        const weighted = signal.score * reliability[d]!.update(columns[d]![i]!)
        if (weighted > maxScore) maxScore = weighted
        sumScore += weighted
        if (signal.percentile > maxPercentile) maxPercentile = signal.percentile
        row[d] = columns[d]![i]!
      }
      const base = fuseMultivariateBaseScore(maxScore, sumScore / dims)
      const surgeEvidence = surge.update(row).evidence
      const pooledEvidence = pooled.update(row)
      const anchoredEvidence = anchored.update(row)
      envelope.updateWithPercentile(
        row,
        base,
        maxPercentile,
        surgeEvidence,
        pooledEvidence,
        anchoredEvidence,
      )
    }
  }).run()
})
