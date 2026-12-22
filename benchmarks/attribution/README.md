# Synthetic Attribution Benchmark

Reproducible ground-truth check of multivariate dimension attribution.

## Why

Leave-one-out attribution (`DimensionAttributor`) has no labelled ground truth
on public anomaly datasets: labels mark time ranges, not the responsible
dimension. This benchmark therefore streams seeded causal AR(1) processes with
three dimensions (`a`, `b`, `c`) through the production `createDetector()`
stack and injects a known causal change on chosen dimensions. The expected
ranking is known by construction.

## Run

```bash
pnpm -r build
node benchmarks/attribution/run.mjs /tmp/attribution-results.json 30
```

Arguments:

- `out.json` (default `attribution-results.json`)
- `trials` (default `30`; seeds `1..trials`)

Each trial generates 400 samples of three independent AR(1) processes
(`x_t = 0.85 x_{t-1} + 0.5 N(0,1)`, seeded LCG + Box-Muller) and runs the
detector with drift detection disabled. The stress set covers 21 scenarios:

| Scenario | Injection | Expected |
|----------|-----------|----------|
| `point_spike_a` | `a += 10` on the final point | `a` ranked first |
| `point_spike_c` | `c += 8` on the final point | `c` ranked first |
| `point_spike_negative_a` | `a -= 10` on the final point | `a` ranked first |
| `two_dim_magnitude_order` | `a += 12`, `b += 5` on the final point | `a > b > c` (order, rho) |
| `sustained_level_shift_30` | `a += 4` for the last 30 points | `a` ranked first |
| `sustained_level_shift_60` | `a += 4` for the last 60 points | `a` ranked first |
| `sustained_level_shift_120` | `a += 4` for the last 120 points | `a` ranked first |
| `sustained_level_shift_30_negative` | `a -= 4` for the last 30 points | `a` ranked first |
| `sustained_level_shift_30_b` | `b += 4` for the last 30 points | `b` ranked first |
| `sustained_level_shift_5` | `a += 4` for the last 5 points | `a` ranked first |
| `sustained_variance_30` | `a += N(0,4)` for the last 30 points | `a` ranked first |
| `sustained_variance_30_b` | `b += N(0,4)` for the last 30 points | `b` ranked first |
| `sustained_variance_60` | `a += N(0,4)` for the last 60 points | `a` ranked first |
| `gradual_ramp_30` | `a` ramps `+0..5` over 30 points | `a` ranked first |
| `gradual_ramp_60` | `a` ramps `+0..5` over 60 points | `a` ranked first |
| `variance_shift_on_c` | `c += N(0,4)` for the last 30 points | `c` ranked first |
| `two_dim_opposite_shift_30` | `a += 6`, `b -= 2` for 30 points | `a` first, `|a| > |b|`, top-2 = `{a,b}` |
| `two_dim_opposite_shift_30_eq` | `a += 4`, `b -= 4` for 30 points | top-2 = `{a,b}` |
| `two_dim_same_shift_30` | `a += 4`, `b += 4` for 30 points | top-2 = `{a,b}` |
| `two_dim_variance_order` | `a += N(0,4)`, `b += N(0,2)` for 30 points | `a > b`, top-2 = `{a,b}` |
| `sustained_both_var_shift` | `a += N(0,4)`, `b += N(0,4)` for 30 points | top-2 = `{a,b}` |

Reported fields per scenario: `top1` / `top1Rate` (omitted for orderless
equal-magnitude scenarios), `meanCausalAbsContribution` (mean `|contribution|`
of the first named causal dimension), `topK` / `topKSet` (all causal
dimensions in the top `K`), and for ordered multi-dimension scenarios
`ordered` and `meanSpearman` (absolute contributions vs absolute injected
magnitudes).

## Latest results (30 trials, default context 256)

| Scenario | Top-1 | Share | Top-2 set | Ordered | Mean rho |
|----------|------:|------:|----------:|--------:|---------:|
| `point_spike_a` | 30/30 | 0.872 | - | - | - |
| `point_spike_c` | 30/30 | 0.810 | - | - | - |
| `point_spike_negative_a` | 30/30 | 0.879 | - | - | - |
| `two_dim_magnitude_order` | 30/30 | 0.816 | 30/30 | 30/30 | 1.000 |
| `sustained_level_shift_30` | 30/30 | 0.888 | - | - | - |
| `sustained_level_shift_60` | 30/30 | 0.882 | - | - | - |
| `sustained_level_shift_120` | 30/30 | 0.819 | - | - | - |
| `sustained_level_shift_30_negative` | 30/30 | 0.902 | - | - | - |
| `sustained_level_shift_30_b` | 30/30 | 0.882 | - | - | - |
| `sustained_level_shift_5` | 30/30 | 0.751 | - | - | - |
| `sustained_variance_30` | 30/30 | 0.919 | - | - | - |
| `sustained_variance_30_b` | 30/30 | 0.917 | - | - | - |
| `sustained_variance_60` | 30/30 | 0.906 | - | - | - |
| `gradual_ramp_30` | 30/30 | 0.830 | - | - | - |
| `gradual_ramp_60` | 30/30 | 0.883 | - | - | - |
| `variance_shift_on_c` | 30/30 | 0.919 | - | - | - |
| `two_dim_opposite_shift_30` | 30/30 | 0.832 | 27/30 | 30/30 | 0.950 |
| `two_dim_opposite_shift_30_eq` | - | 0.503 | 30/30 | - | - |
| `two_dim_same_shift_30` | - | 0.486 | 30/30 | - | - |
| `two_dim_variance_order` | 30/30 | 0.762 | 30/30 | 30/30 | 1.000 |
| `sustained_both_var_shift` | - | 0.506 | 30/30 | - | - |

The same streams pinned the earlier attribution context and evidence fixes:
the 64-point context with a trailing-point slice attributed sustained
30-point level shifts only 20/30 times (default 256: 29/30 before this
stress iteration, 30/30 now). The stress set then exposed two remaining
gaps: a 120-point sustained shift was absorbed by the adaptive point-window
scale and attributed only 8/30 times, and simultaneous two-dimension changes
with a weaker secondary shift (about 2.1 robust sigma) lost the second
dimension from the top two in 6/30 trials. `DimensionAttributor` now masks
with the causal context median, blends raw evidence additively with the
normalized delta share (`|delta|/sum|delta| + 2 * evidence`), and receives
reliability-weighted dispersion expansion (trailing 32-sample std over point
scale) plus causal level displacement (`contextDisplacementEvidence`:
first-half baseline median vs recent 32-sample median in robust-scale units,
2-sigma floor, log-compressed). The remaining `two_dim_opposite_shift_30`
top-2 misses occur when the secondary `-2` shift sits just above the 2-sigma
evidence floor; primary top-1 and magnitude ordering stay 30/30. See
`docs/BENCHMARK.md` §4.30 and §4.32 and `docs/ACCEPTANCE.md` §1.33 and §1.35.
