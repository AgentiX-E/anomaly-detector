# Synthetic Attribution Benchmark

Reproducible ground-truth check of multivariate dimension attribution.

## Why

Leave-one-out attribution (`DimensionAttributor`) has no labelled ground truth
on public anomaly datasets: labels mark time ranges, not the responsible
dimension. This benchmark therefore streams seeded causal AR(1) processes with
three correlated dimensions (`a`, `b`, `c`) through the production
`createDetector()` stack and injects a known causal change on a chosen
dimension. The expected ranking is known by construction.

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
detector with drift detection disabled. Six scenarios inject:

| Scenario | Injection | Expected |
|----------|-----------|----------|
| `point_spike_a` | `a += 10` on the final point | `a` ranked first |
| `point_spike_c` | `c += 8` on the final point | `c` ranked first |
| `two_dim_magnitude_order` | `a += 12`, `b += 5` on the final point | `a > b > c` (magnitude order, Spearman rho 1.0) |
| `sustained_level_shift_30` | `a += 4` for the last 30 points | `a` ranked first |
| `sustained_level_shift_60` | `a += 4` for the last 60 points | `a` ranked first |
| `sustained_variance_30` | `a += N(0,4)` for the last 30 points | `a` ranked first |

Reported fields per scenario: `top1` / `top1Rate`,
`meanCausalAbsContribution` (mean `|contribution|` of the injected
dimension), and for the two-dimension scenario `ordered` and `meanSpearman`.

## Latest results (30 trials, default context 256)

| Scenario | Top-1 | Mean causal share | Ordered | Mean rho |
|----------|------:|------------------:|--------:|---------:|
| `point_spike_a` | 30/30 | 0.871 | - | - |
| `point_spike_c` | 30/30 | 0.836 | - | - |
| `two_dim_magnitude_order` | 30/30 | 0.761 | 30/30 | 1.000 |
| `sustained_level_shift_30` | 29/30 | 0.624 | - | - |
| `sustained_level_shift_60` | 29/30 | 0.548 | - | - |
| `sustained_variance_30` | 30/30 | 0.759 | - | - |

The same synthetic streams pinned the attribution context fix: the previous
64-point window with a trailing-point slice dropped the most recent stored
point and attributed sustained 30-point level shifts only 20/30 times; the
default 256-point causal context raises it to 29/30 and matches a 512-point
context. The variance scenario was the remaining weakness (22/30): the
adaptive point-window robust scale widens during the sustained expansion and
the current-point deviation no longer isolates the changed dimension.
`DimensionAttributor` now accepts optional per-dimension evidence (blended
with normalized leave-one-out delta shares, preserving the delta sign);
`TrcfDetector` supplies causal dispersion-expansion evidence from
`RobustResidualDetector.dispersionExpansion()` (trailing 32-sample std over
robust scale, 1.5x floor, reliability-weighted), raising variance to 30/30
and improving the causal share in every scenario. See
`docs/BENCHMARK.md` §4.30 and `docs/ACCEPTANCE.md` §1.33.
