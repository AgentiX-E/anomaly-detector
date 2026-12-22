/**
 * Performance and state-growth contracts on deterministic synthetic streams.
 *
 * These unit budgets are intentionally looser than the dedicated
 * `benchmarks/perf/run.mjs` gates (which run without parallel test workers) so
 * they catch algorithmic regressions (for example accidental quadratic loops
 * or unbounded state growth) without flaking on shared CI runners.
 */
import { describe, it, expect } from 'vitest'
import { createDetector } from '../../src/engine.js'
import {
  AnchoredWindowStatsKnnChannel,
  DimensionReliability,
  MultivariateEnvelopeChannel,
  MultivariateSurgeChannel,
  PooledWindowStatsKnnChannel,
  RobustResidualDetector,
  fuseMultivariateBaseScore,
} from '../../src/detect/index.js'

const UNIVARIATE_BUDGET_MS_PER_POINT = 8
const MULTIVARIATE_BUDGET_MS_PER_ROW = 8
const STATE_LIMIT_BYTES = 4 * 1024 * 1024
const RESTORE_TOLERANCE = 1e-9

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

function elapsedMs(fn: () => void): number {
  const start = process.hrtime.bigint()
  fn()
  return Number(process.hrtime.bigint() - start) / 1e6
}

function makeDetector() {
  return createDetector({
    detector: { drift: { enabled: false }, attribution: { enabled: false } },
  })
}

describe('performance and state contracts', () => {
  it('keeps univariate full-detector throughput under the regression budget', () => {
    const points = 4096
    const values = makeSeries(points, 7)
    const detector = makeDetector()
    let finite = true
    const ms = elapsedMs(() => {
      for (let i = 0; i < points; i++) {
        const result = detector.detect({ value: values[i]!, timestamp: i * 60000 }, [])
        if (!Number.isFinite(result.score) || !Number.isFinite(result.percentile)) finite = false
      }
    })
    expect(finite).toBe(true)
    expect(ms / points).toBeLessThan(UNIVARIATE_BUDGET_MS_PER_POINT)
  }, 60000)

  it('keeps multivariate fused-pipeline throughput under the regression budget', () => {
    const rows = 1024
    const dims = 3
    const rng = makeRng(11)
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
    let finite = true
    const ms = elapsedMs(() => {
      for (let i = 0; i < rows; i++) {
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
        const updated = envelope.updateWithPercentile(
          row,
          base,
          maxPercentile,
          surgeEvidence,
          pooledEvidence,
          anchoredEvidence,
        )
        if (!Number.isFinite(updated.score) || !Number.isFinite(updated.percentile)) finite = false
      }
    })
    expect(finite).toBe(true)
    expect(ms / rows).toBeLessThan(MULTIVARIATE_BUDGET_MS_PER_ROW)
  }, 60000)

  it('bounds persisted state size after calibration windows saturate and restores exactly', () => {
    const warmup = 8192
    const extra = 2048
    const values = makeSeries(warmup + extra + 1, 13)
    const detector = makeDetector()
    for (let i = 0; i < warmup; i++) {
      detector.detect({ value: values[i]!, timestamp: i * 60000 }, [])
    }
    const saturated = detector.getState()
    const saturatedBytes = saturated.detectorState?.byteLength ?? 0
    expect(saturatedBytes).toBeGreaterThan(0)
    expect(saturatedBytes).toBeLessThan(STATE_LIMIT_BYTES)
    for (let i = warmup; i < warmup + extra; i++) {
      detector.detect({ value: values[i]!, timestamp: i * 60000 }, [])
    }
    const later = detector.getState()
    const laterBytes = later.detectorState?.byteLength ?? 0
    expect(laterBytes).toBeLessThan(STATE_LIMIT_BYTES)
    expect(laterBytes).toBeLessThanOrEqual(Math.ceil(saturatedBytes * 1.15))

    const nextPoint = { value: values[warmup + extra]!, timestamp: (warmup + extra) * 60000 }
    const expected = detector.detect(nextPoint, [])
    const restored = makeDetector()
    restored.setState(later)
    const actual = restored.detect(nextPoint, [])
    expect(Math.abs(actual.score - expected.score)).toBeLessThanOrEqual(RESTORE_TOLERANCE)
    expect(Math.abs(actual.percentile - expected.percentile)).toBeLessThanOrEqual(RESTORE_TOLERANCE)
  }, 60000)
})
