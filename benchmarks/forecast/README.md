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
  10/50/90th percentile coverage across windows.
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
| CRPS (normalized) | 2.2143 |
| Pinball (normalized) | 1.0080 |
| Interval score (normalized) | 27.9261 |
| Interval width (normalized) | 12.3927 |
| Coverage pooled | 0.9316 |
| Coverage per horizon (h=1..8) | 0.9231, 0.9407, 0.9407, 0.9209, 0.9231, 0.9363, 0.9297, 0.9385 |
| Coverage window percentiles p10 / p50 / p90 | 0.75 / 1.00 / 1.00 |

| NAB folder | Windows | MASE median | Coverage | Interval score (norm.) | Interval width (norm.) |
|------------|--------:|------------:|---------:|-----------------------:|-----------------------:|
| `artificialNoAnomaly` | 32 | 0.3419 | 0.9375 | 178.5664 | 40.6161 |
| `artificialWithAnomaly` | 48 | 1.0817 | 0.9219 | 26.1730 | 12.0990 |
| `realAWSCloudwatch` | 135 | 0.6296 | 0.9556 | 14.9219 | 10.4636 |
| `realAdExchange` | 48 | 1.1051 | 0.9115 | 16.3675 | 11.8939 |
| `realKnownCause` | 56 | 0.9766 | 0.8772 | 21.8294 | 9.0230 |
| `realTraffic` | 56 | 0.7752 | 0.9308 | 13.1336 | 9.1743 |
| `realTweets` | 80 | 0.8024 | 0.9453 | 12.2241 | 9.4458 |

Pooled coverage is close to the nominal 90% target (0.9316), but per-window
coverage has a wide spread (p10 = 0.75), and the no-anomaly artificial series
have very large normalized interval widths (40.6) because their naive scale
is nearly zero. These numbers are a reproduction baseline, not a claim of
forecast SOTA; the production detection ranking does not depend on them.
