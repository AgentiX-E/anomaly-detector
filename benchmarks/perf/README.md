# Performance and state-size contract

Deterministic throughput and persisted-state benchmark for the built core
detector. The harness uses fixed-seed synthetic streams (no external data, no
labels, no random wall-clock jitter) and is wired into the reusable quality
workflow as the `performance` job.

## Usage

```bash
pnpm -r build
node benchmarks/perf/run.mjs [out.json]
# or
pnpm perf
```

Exit code is non-zero if any gate fails. The companion micro-benchmarks run
via `pnpm --filter @agentix-e/anomaly-detector-core bench`
(`packages/anomaly-detector-core/bench/detect.bench.ts`) and report steady
state operations per second per hot path.

## Workloads and gates

| Workload | What runs | Gate |
|----------|-----------|------|
| `univariate` | 12,000 points through `createDetector({detector:{drift:{enabled:false},attribution:{enabled:false}}})` — the identical path used by `benchmarks/nab/run.mjs` | `<= 1.0 ms/point` |
| `multivariate` | 6,000 rows x 3 dimensions through per-dimension `RobustResidualDetector` + `DimensionReliability`, max/mean fusion, `MultivariateEnvelopeChannel.updateWithPercentile`, `MultivariateSurgeChannel`, `PooledWindowStatsKnnChannel` and `AnchoredWindowStatsKnnChannel` — the pipeline used by `benchmarks/tsb-ad-m/run.mjs` | `<= 1.0 ms/row` |
| `state` | `createDetector().getState()` after the univariate stream; size of the binary `detectorState` and exact post-restore prediction of the next point | `<= 4 MiB` state, next `score`/`percentile` diff `<= 1e-9` |

The univariate gate matches the documented budget in `docs/ACCEPTANCE.md`
(`< 1 ms/point univariate on CI benchmark`). The multivariate gate leaves a
wide safety margin over the measured fused-pipeline cost and guards against
accidental quadratic or per-row allocation regressions.

## Measured (latest `pnpm perf`, iteration 42)

| Metric | Value |
|--------|------:|
| Univariate | 0.220016 ms/point (4,545 points/s; runs 0.219-0.257 across host load) |
| Multivariate (3 dims) | 0.153660 ms/row (prior iterations 0.149-0.160) |
| Saturated binary detector state | 1,825,611 bytes (~1.74 MiB; +567 bytes from the serialized magnitude-gate config fields and block-correlation accumulators, on top of the iteration-41 bridge field, iteration-40 ramp fields, iteration-39 fade-exponent and iteration-38 weight/start/end fields; timestamp-digit variation of +/-2 bytes across runs) |
| `getState()` / `setState()` | 11.478 ms / 42.242 ms |
| Post-restore prediction diff | exact restore (`exact true`) |

State-size saturation is covered by
`packages/anomaly-detector-core/test/unit/perf.test.ts`: after calibration
windows fill at 8,192 points, 2,048 further points may grow the binary state
by at most 15% and the total must stay below 4 MiB. That unit budget is
deliberately looser than the dedicated harness gate (8 ms/point vs 1 ms/point)
so parallel test workers cannot make it flaky while still catching accidental
O(n^2) loops or unbounded buffers. Both the `performance` CI job and
`pnpm perf` enforce the strict gate.

`pnpm bench` previously failed with `No test files found`; the core package
now ships `bench/detect.bench.ts` using the Vitest 5 benchmark context
(`test('...', async ({ bench }) => bench(...).run())`), so the workspace
benchmark command is functional and runs in CI.
