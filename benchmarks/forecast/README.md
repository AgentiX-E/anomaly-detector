# Rolling-Origin Forecast Backtest

Reproducible accuracy and uncertainty check of the production forecasting
stack (`createDetector().forecast()`).

## Why

The detector's calibration modes use point predictions, 10/90% intervals and
residuals, so forecast quality and interval calibration matter independently
of anomaly ranking. This benchmark evaluates the default `AnofoxForecaster`
(auto model selection + deterministic fallback chain) on rolling origins of
the official NAB series.

## Run

Requires a local clone of the official Numenta NAB repository:
`git clone https://github.com/numenta/NAB`.

```bash
pnpm -r build
node benchmarks/forecast/run.mjs /path/to/NAB /tmp/forecast-results.json
python3 benchmarks/forecast/evaluate.py /tmp/forecast-results.json
```

Environment overrides:

- `FORECAST_CONTEXT=256` — context length in samples (integer >= 8)
- `FORECAST_HORIZON=8` — forecast horizon in samples (positive integer)
- `FORECAST_WINDOWS=8` — evenly spaced origins per series

`run.mjs` walks all NAB CSV files, skips series shorter than
`context + horizon`, takes `windowsPerSeries` evenly spaced origins, fits a
fresh `createDetector()` per window and stores `pred`, `q10`, `q90`, realized
`future` values, the in-sample naive scale and the selected model name.

## Evaluation

`evaluate.py` reports:

- **MASE** (`m=1`): `mean(|y - yhat|) / naiveScale`, where `naiveScale` is the
  mean absolute first difference of the 256-sample in-sample context. Windows
  with zero scale are skipped (`skippedZeroScale`) rather than dividing by 0.
- **CRPS (normalized)**: Gaussian CRPS with `mu = pred` and
  `sigma = max((q90 - q10) / (2 * z_0.9), 1e-9)`, divided by `naiveScale`.
- **Pinball (normalized)**: mean of the 0.1 and 0.9 pinball losses on `q10`
  and `q90`, divided by `naiveScale`.
- **90% interval coverage**: pooled fraction of realized points inside
  `[q10, q90]` (swapped if needed), per-window mean, per-horizon coverage and
  10/50/90th percentile coverage across windows. Since iteration 23 the
  production path applies a causal dispersion-consistency guard
  (`forecast/intervals.ts`): each interval side is capped at
  `1.2 * sigma_context * (1 + 0.15 * (h - 1))`, where `sigma_context` is the
  population standard deviation of the observed 256-sample context. This
  prevents model-implied intervals from becoming implausibly wide when the
  fitted model misreads a regime, while narrow intervals and asymmetry are
  preserved.
- **Interval score (normalized)**: Gneiting & Raftery interval score with
  `alpha=0.1` (`width + (2/alpha) * penalty`), divided by `naiveScale`.
- **Interval width (normalized)** and per-folder slices.

## Latest results

NAB 58 series, 464 windows (8 per eligible series), horizon 8, context 256.
Models selected: AutoForecaster 400, CrostonForecaster 64 (this counter
includes all 464 windows, even the 9 skipped by the zero-scale filter).
455 valid windows, 9 skipped zero-scale, 0 failures.

| Metric | Value |
|--------|------:|
| MASE mean / median | 1.9646 / 0.7329 |
| CRPS (normalized) | 2.0666 |
| Pinball (normalized) | 0.9170 |
| Interval score (normalized) | 26.4129 |
| Interval width (normalized) | 10.2678 |
| Coverage pooled | 0.9113 |
| Coverage per horizon (h=1..8) | 0.8989, 0.9077, 0.9143, 0.9011, 0.8989, 0.9209, 0.9165, 0.9319 |
| Coverage window percentiles p10 / p50 / p90 | 0.75 / 1.00 / 1.00 |

| NAB folder | Windows | MASE median | Coverage | Interval score (norm.) | Interval width (norm.) |
|------------|--------:|------------:|---------:|-----------------------:|-----------------------:|
| `artificialNoAnomaly` | 32 | 0.3419 | 0.9180 | 178.0062 | 39.9785 |
| `artificialWithAnomaly` | 48 | 1.0817 | 0.9167 | 25.6875 | 11.5599 |
| `realAWSCloudwatch` | 135 | 0.6296 | 0.9259 | 12.5013 | 7.5535 |
| `realAdExchange` | 48 | 1.1051 | 0.8906 | 13.8070 | 8.4500 |
| `realKnownCause` | 56 | 0.9766 | 0.8683 | 21.4490 | 7.7298 |
| `realTraffic` | 56 | 0.7752 | 0.8951 | 12.1524 | 6.8356 |
| `realTweets` | 80 | 0.8024 | 0.9344 | 10.7073 | 7.4584 |

Relative to the uncapped iteration-22 baseline (CRPS 2.2143, pinball 1.0080,
interval score 27.9261, width 12.3927, pooled coverage 0.9316), the causal
dispersion guard lowers CRPS by 6.7%, pinball by 9.0%, normalized interval
score by 5.4% and width by 17.1%, while pooled coverage stays above 0.91
(nominal 90% target). Per-window coverage still has a wide spread (p10 =
0.75), and the no-anomaly artificial series retain large normalized widths
(40.0) because their naive scale is nearly zero. These numbers are a
reproduction baseline, not a claim of forecast SOTA; the production detection
ranking does not depend on them.

## Foundation-model same-protocol comparison (TimesFM-ts 3.x)

`run-timesfm.mjs` runs the production `TimesfmNodeAdapter` (backed by the
`@agentix-e/timesfm-node` 3.x multi-model runtime) on the identical NAB
origins, 256-sample context and 8-step horizon and writes the same JSON
schema. Select the model family with `FORECAST_FAMILY` (`timesfm` default,
`chronos2` or `chronos3`):

```bash
TIMESFM_MODEL_PATH=/path/to/timesfm-2.5.onnx \
  node benchmarks/forecast/run-timesfm.mjs /path/to/NAB /tmp/forecast-timesfm.json
FORECAST_FAMILY=chronos3 TIMESFM_MODEL_PATH=/path/to/chronos-3-small.onnx \
  node benchmarks/forecast/run-timesfm.mjs /path/to/NAB /tmp/forecast-chronos3.json
python3 benchmarks/forecast/evaluate.py /tmp/forecast-chronos3.json
```

Model files are not vendored; download the verified `timesfm-onnx-2.5.zip`,
`chronos-2-onnx.zip` or `chronos-3-small-onnx.zip` release assets (or run
`npx timesfm setup` / `chronos2 setup` / `chronos3 setup --size small`) and
pass the extracted `.onnx` path. On the same 464 windows (58 series, 455
valid, 9 skipped zero-scale, 0 failures) the zero-shot runs produced:

| Metric | Anofox default | TimesFM 2.5 | Chronos-2 | Chronos-3 small |
|--------|---------------:|------------:|----------:|----------------:|
| MASE mean / median | 1.9646 / 0.7329 | 1.6958 / 0.5772 | 1.6504 / 0.5877 | **1.5515 / 0.5547** |
| CRPS (normalized) | 2.0666 | 1.5055 | 1.4709 | **1.4366** |
| Pinball (normalized) | 0.9170 | 0.6540 | 0.6271 | **0.6187** |
| Interval score (normalized) | 26.4129 | 23.2442 | 22.2504 | **21.3578** |
| Interval width (normalized) | 10.2678 | 2.9165 | **2.8335** | 3.3916 |
| Coverage pooled | **0.9113** | 0.8297 | 0.7750 | 0.8462 |
| Coverage window p10 / p50 / p90 | 0.75 / 1.00 / 1.00 | 0.50 / 0.875 / 1.00 | 0.50 / 0.875 / 1.00 | 0.625 / 0.875 / 1.00 |

Chronos-3 small is the strongest zero-shot family on point accuracy, CRPS,
pinball and interval score, and Chronos-2 produces the narrowest intervals,
but all three families under-cover the nominal 90% target (pooled 0.7750-0.8462
versus the production stack's 0.9113). The production stack therefore keeps
Anofox auto-selection as the default forecaster and exposes all three
TimesFM-ts families as opt-in adapters rather than replacing it. These
numbers are zero-shot single-seed comparisons on NAB, not fine-tuned
foundation-model claims.
