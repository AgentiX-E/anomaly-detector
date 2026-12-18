# NAB Benchmark Harness

Reproducible evaluation of the detector on the Numenta Anomaly Benchmark (NAB).

## Requirements

- The official NAB repository (labels, profiles and the `nab` Python package):
  `git clone https://github.com/numenta/NAB`
- Python 3 with `numpy`, `pandas`, `scikit-learn`
- Built workspace: `pnpm -r build`

The NAB data is **not** vendored here. Point the runner at your local clone.

## Run

```bash
node benchmarks/nab/run.mjs /path/to/NAB /tmp/nab-results.json
python3 benchmarks/nab/evaluate.py \
  --results /tmp/nab-results.json \
  --nab-dir /path/to/NAB \
  --score percentile
```

`run.mjs` streams all 58 CSV files (365,558 points) through
`createDetector()` and stores both the raw robust `score` and the causal
`percentile` output. `evaluate.py` reports:

- **Official NAB scores** (standard, reward_low_FP_rate, reward_low_FN_rate)
  using the unmodified `nab.sweeper.Sweeper`, 15% probation and the profile
  cost matrices from `NAB/config/profiles.json`.
- **Point/range self-metrics** over the 52 series that contain anomalies:
  AP, AUC, best-F1, range-based F1 (RF1) and point-adjusted F1 (PA-F1).

Add `--fast` to skip the F1/RF1/PA-F1 threshold sweep (about 2s instead of 14s).

## Reference implementation details

- `probability`-style scoring for NAB uses the detector's **causal percentile**
  (`DetectionResult.percentile`): the average percentile rank of the raw score
  among the previous `calibrationWindow` (8192) scores, with a bounded-grade
  tie-break. This turns the unbounded raw score into a cross-series comparable
  `[0, 1]` score using past data only.
- Run with drift detection and multivariate attribution disabled, matching the
  univariate NAB protocol; both are orthogonal to the anomaly score.
- Reference NAB commit used for the numbers in `docs/BENCHMARK.md`:
  `ea702d75cc2258d9d7dd35ca8e5e2539d71f3140`.

## Latest results (see `docs/BENCHMARK.md`)

| Profile | Score |
|---------|------:|
| Standard | **54.39** |
| Reward Low FP | **47.05** |
| Reward Low FN | **59.62** |

Random Cut Forest reference submission on the same scorer: 51.66 / 38.4 / 59.7
(official leaderboard: 51.7 / 38.4 / 59.7).
