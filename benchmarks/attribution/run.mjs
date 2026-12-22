#!/usr/bin/env node
/**
 * Synthetic ground-truth attribution benchmark.
 *
 * Streams seeded causal AR(1) multivariate series through the production
 * detector (`createDetector`) and injects a known causal dimension change at
 * the end of each stream. Reports top-1 attribution accuracy, causal share,
 * top-k set coverage, magnitude ordering and rank correlation where the
 * ground truth defines them.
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
    name: 'point_spike_negative_a',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len) => ({ a: a + (t === len - 1 ? -10 : 0), b, c }),
  },
  {
    name: 'two_dim_magnitude_order',
    expectedOrder: ['a', 'b'],
    magnitudes: [2, 1, 0],
    topK: 2,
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
    name: 'sustained_level_shift_120',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len) => ({ a: a + (t >= len - 120 ? 4 : 0), b, c }),
  },
  {
    name: 'sustained_level_shift_30_negative',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len) => ({ a: a + (t >= len - 30 ? -4 : 0), b, c }),
  },
  {
    name: 'sustained_level_shift_30_b',
    expectedOrder: ['b'],
    scenario: ({ a, b, c }, t, len) => ({ a, b: b + (t >= len - 30 ? 4 : 0), c }),
  },
  {
    name: 'sustained_level_shift_5',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len) => ({ a: a + (t >= len - 5 ? 4 : 0), b, c }),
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
  {
    name: 'sustained_variance_30_b',
    expectedOrder: ['b'],
    scenario: ({ a, b, c }, t, len, rand) => ({
      a,
      b: b + (t >= len - 30 ? gaussian(rand) * 4 : 0),
      c,
    }),
  },
  {
    name: 'sustained_variance_60',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len, rand) => ({
      a: a + (t >= len - 60 ? gaussian(rand) * 4 : 0),
      b,
      c,
    }),
  },
  {
    name: 'gradual_ramp_30',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len) => ({
      a: a + (t >= len - 30 ? (5 * (t - (len - 30) + 1)) / 30 : 0),
      b,
      c,
    }),
  },
  {
    name: 'gradual_ramp_60',
    expectedOrder: ['a'],
    scenario: ({ a, b, c }, t, len) => ({
      a: a + (t >= len - 60 ? (5 * (t - (len - 60) + 1)) / 60 : 0),
      b,
      c,
    }),
  },
  {
    name: 'variance_shift_on_c',
    expectedOrder: ['c'],
    scenario: ({ a, b, c }, t, len, rand) => ({
      a,
      b,
      c: c + (t >= len - 30 ? gaussian(rand) * 4 : 0),
    }),
  },
  {
    name: 'two_dim_opposite_shift_30',
    expectedOrder: ['a', 'b'],
    magnitudes: [6, 2, 0],
    topK: 2,
    scenario: ({ a, b, c }, t, len) => ({
      a: a + (t >= len - 30 ? 6 : 0),
      b: b + (t >= len - 30 ? -2 : 0),
      c,
    }),
  },
  {
    name: 'two_dim_opposite_shift_30_eq',
    expectedOrder: ['a', 'b'],
    topK: 2,
    orderless: true,
    scenario: ({ a, b, c }, t, len) => ({
      a: a + (t >= len - 30 ? 4 : 0),
      b: b + (t >= len - 30 ? -4 : 0),
      c,
    }),
  },
  {
    name: 'two_dim_same_shift_30',
    expectedOrder: ['a', 'b'],
    topK: 2,
    orderless: true,
    scenario: ({ a, b, c }, t, len) => ({
      a: a + (t >= len - 30 ? 4 : 0),
      b: b + (t >= len - 30 ? 4 : 0),
      c,
    }),
  },
  {
    name: 'two_dim_variance_order',
    expectedOrder: ['a', 'b'],
    magnitudes: [4, 2, 0],
    topK: 2,
    scenario: ({ a, b, c }, t, len, rand) => ({
      a: a + (t >= len - 30 ? gaussian(rand) * 4 : 0),
      b: b + (t >= len - 30 ? gaussian(rand) * 2 : 0),
      c,
    }),
  },
  {
    name: 'sustained_both_var_shift',
    expectedOrder: ['a', 'b'],
    topK: 2,
    orderless: true,
    scenario: ({ a, b, c }, t, len, rand) => ({
      a: a + (t >= len - 30 ? gaussian(rand) * 4 : 0),
      b: b + (t >= len - 30 ? gaussian(rand) * 4 : 0),
      c,
    }),
  },
]

const report = { trials, scenarios: [] }
for (const item of scenarios) {
  const topK = item.topK ?? 1
  let top1 = 0
  let setOk = 0
  let orderOk = 0
  let rhoSum = 0
  let shareSum = 0
  for (let seed = 1; seed <= trials; seed++) {
    const result = runStream(seed, item.scenario)
    const sorted = [...result.attribution].sort(
      (x, y) => Math.abs(y.contribution) - Math.abs(x.contribution)
    )
    if (sorted[0].dimension === item.expectedOrder[0]) top1++
    if (item.expectedOrder.every((name) => sorted.slice(0, topK).some((x) => x.dimension === name))) {
      setOk++
    }
    if (item.expectedOrder.length > 1 && !item.orderless) {
      const map = Object.fromEntries(result.attribution.map((x) => [x.dimension, x.contribution]))
      let ordered = true
      for (let i = 0; i + 1 < item.expectedOrder.length; i++) {
        if (!(Math.abs(map[item.expectedOrder[i]]) > Math.abs(map[item.expectedOrder[i + 1]]))) {
          ordered = false
        }
      }
      if (ordered) orderOk++
      rhoSum += spearman(
        ['a', 'b', 'c'].map((name) => Math.abs(map[name] ?? 0)),
        item.magnitudes
      )
    }
    const causal = result.attribution.find((x) => x.dimension === item.expectedOrder[0])
    shareSum += Math.abs(causal ? causal.contribution : 0)
  }
  const entry = {
    name: item.name,
    trials,
    meanCausalAbsContribution: shareSum / trials,
    topK,
    topKSet: setOk,
  }
  if (!item.orderless) {
    entry.top1 = top1
    entry.top1Rate = top1 / trials
  }
  if (item.expectedOrder.length > 1 && !item.orderless) {
    entry.ordered = orderOk
    entry.meanSpearman = rhoSum / trials
  }
  report.scenarios.push(entry)
  const top = item.orderless ? '' : `top1=${String(top1).padStart(2)}/${trials} `
  const extra = item.expectedOrder.length > 1
    ? ` set=${setOk}/${trials}${item.orderless ? '' : ` ordered=${orderOk}/${trials} rho=${(rhoSum / trials).toFixed(3)}`}`
    : ''
  console.log(
    `${item.name.padEnd(32)} ${top}` +
    `share=${(shareSum / trials).toFixed(3)}${extra}`
  )
}
writeFileSync(outPath, JSON.stringify(report, null, 2))
console.log(`wrote ${outPath}`)
