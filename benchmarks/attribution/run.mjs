#!/usr/bin/env node
/**
 * Synthetic ground-truth attribution benchmark.
 *
 * Streams seeded causal AR(1) multivariate series through the production
 * detector (`createDetector`) and injects a known causal dimension change at
 * the end of each stream. Reports top-1 attribution accuracy and the rank
 * correlation between contributions and injected magnitudes.
 *
 * Usage:
 *   node benchmarks/attribution/run.mjs [out.json] [trials]
 */
import { writeFileSync } from 'node:fs'
import { createDetector } from '../../packages/anomaly-detector-core/dist/index.js'

const outPath = process.argv[2] ?? 'attribution-results.json'
const trials = Number(process.argv[3] ?? 30)

function lcg(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

function gaussian(rand) {
  let u = 0
  let v = 0
  while (u === 0) u = rand()
  while (v === 0) v = rand()
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v)
}

function spearman(xs, ys) {
  const ranks = (values) => {
    const order = values
      .map((value, index) => [value, index])
      .sort((p, q) => p[0] - q[0])
    const out = new Array(values.length)
    let i = 0
    while (i < order.length) {
      let j = i
      while (j + 1 < order.length && order[j + 1][0] === order[i][0]) j++
      for (let k = i; k <= j; k++) out[order[k][1]] = (i + j) / 2 + 1
      i = j + 1
    }
    return out
  }
  const rx = ranks(xs)
  const ry = ranks(ys)
  const n = xs.length
  const mx = rx.reduce((sum, v) => sum + v, 0) / n
  const my = ry.reduce((sum, v) => sum + v, 0) / n
  let numerator = 0
  let dx = 0
  let dy = 0
  for (let i = 0; i < n; i++) {
    const ux = rx[i] - mx
    const uy = ry[i] - my
    numerator += ux * uy
    dx += ux * ux
    dy += uy * uy
  }
  return dx > 0 && dy > 0 ? numerator / Math.sqrt(dx * dy) : 0
}

function runStream(seed, scenario, length = 400) {
  const detector = createDetector({ detector: { drift: { enabled: false } } })
  const rand = lcg(seed)
  let a = 0
  let b = 0
  let c = 0
  let result = null
  for (let t = 0; t < length; t++) {
    a = 0.85 * a + gaussian(rand) * 0.5
    b = 0.85 * b + gaussian(rand) * 0.5
    c = 0.85 * c + gaussian(rand) * 0.5
    const cur = scenario({ a, b, c }, t, length, rand)
    result = detector.detect(
      { value: cur.a, timestamp: t * 1000, dimensions: cur },
      []
    )
  }
  return result
}

const scenarios = [
  {
    name: 'point_spike_a',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len) => ({ a: a + (t === len - 1 ? 10 : 0), b, c }),
  },
  {
    name: 'point_spike_c',
    expectedOrder: ['c'],
    scenario: ({ a, b, c }, t, len) => ({ a, b, c: c + (t === len - 1 ? 8 : 0) }),
  },
  {
    name: 'two_dim_magnitude_order',
    expectedOrder: ['a', 'b'],
    magnitudes: [2, 1, 0],
    scenario: ({ a, b, c }, t, len) => ({
      a: a + (t === len - 1 ? 12 : 0),
      b: b + (t === len - 1 ? 5 : 0),
      c,
    }),
  },
  {
    name: 'sustained_level_shift_30',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len) => ({ a: a + (t >= len - 30 ? 4 : 0), b, c }),
  },
  {
    name: 'sustained_level_shift_60',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len) => ({ a: a + (t >= len - 60 ? 4 : 0), b, c }),
  },
  {
    name: 'sustained_variance_30',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len, rand) => ({
      a: a + (t >= len - 30 ? gaussian(rand) * 4 : 0),
      b,
      c,
    }),
  },
]

const report = { trials, scenarios: [] }
for (const item of scenarios) {
  let top1 = 0
  let orderOk = 0
  let rhoSum = 0
  let shareSum = 0
  for (let seed = 1; seed <= trials; seed++) {
    const result = runStream(seed, item.scenario)
    const sorted = [...result.attribution].sort(
      (x, y) => Math.abs(y.contribution) - Math.abs(x.contribution)
    )
    if (sorted[0].dimension === item.expectedOrder[0]) top1++
    if (item.expectedOrder.length > 1) {
      const map = Object.fromEntries(result.attribution.map((x) => [x.dimension, x.contribution]))
      let ordered = true
      for (let i = 0; i + 1 < item.expectedOrder.length; i++) {
        if (!(Math.abs(map[item.expectedOrder[i]]) > Math.abs(map[item.expectedOrder[i + 1]]))) {
          ordered = false
        }
      }
      if (ordered) orderOk++
      rhoSum += spearman(
        ['a', 'b', 'c'].map((name) => map[name]),
        item.magnitudes
      )
    }
    const causal = result.attribution.find((x) => x.dimension === item.expectedOrder[0])
    shareSum += Math.abs(causal ? causal.contribution : 0)
  }
  const entry = {
    name: item.name,
    trials,
    top1,
    top1Rate: top1 / trials,
    meanCausalAbsContribution: shareSum / trials,
  }
  if (item.expectedOrder.length > 1) {
    entry.ordered = orderOk
    entry.meanSpearman = rhoSum / trials
  }
  report.scenarios.push(entry)
  const extra = item.expectedOrder.length > 1
    ? ` ordered=${orderOk}/${trials} rho=${(rhoSum / trials).toFixed(3)}`
    : ''
  console.log(
    `${item.name.padEnd(26)} top1=${String(top1).padStart(2)}/${trials} ` +
    `share=${(shareSum / trials).toFixed(3)}${extra}`
  )
}
writeFileSync(outPath, JSON.stringify(report, null, 2))
console.log(`wrote ${outPath}`)
