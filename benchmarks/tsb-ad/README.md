# TSB-AD Univariate Benchmark Harness

Reproducible evaluation of the detector on the Time-Series Anomaly Detection
Benchmark (TSB-AD-U), the NeurIPS 2024 D&B benchmark by Liu and Paparrizos.

## Requirements

- The official TSB-AD repository (metadata, file lists, official metrics, and
  leaderboard tables): `git clone https://github.com/TheDatumOrg/TSB-AD`
- The TSB-AD-U dataset archive from the same repository releases, extracted
  so that `<TSB-AD>/Datasets/TSB-AD-U/` contains the CSV series.
- Python 3 with `numpy`, `pandas`, `scikit-learn` (for AP/AUC reporting).
- Built workspace: `pnpm -r build`.

The dataset and the reference repository are **not** vendored here. Point the
scripts at your local clone.

## Protocol

- Evaluation split: `Datasets/File_List/TSB-AD-U-Eva.csv` (350 series,
  18,160,361 points). Every listed series is evaluated; there is no subsetting.
- Each series is streamed once in time order through a fresh
  `RobustResidualDetector` (the univariate scorer used by `createDetector`),
  with timestamp `0` so period inference stays idle. All channels are causal:
  no future points or labels are used for scoring.
- Raw `score` and causally calibrated `percentile` are stored interleaved as
  little-endian Float64 pairs (`[score, percentile]` per point) in
  `<outDir>/<stem>.f64`.
- The official sliding window `find_length_rank(values, rank=1)` is computed
  per series exactly as in the official benchmark runners.
- VUS-PR and VUS-ROC are computed by `vus_pr.py::fast_vus`, a vectorized
  reimplementation of `RangeAUC_volume_opt` from
  `TSB_AD/evaluation/basic_metrics.py` using the same 250 quantile thresholds
  and every sliding-window width from `0` to `windowSize`. `--verify N`
  cross-checks the first `N` series against official `get_metrics`.

## Run

```bash
node benchmarks/tsb-ad/run.mjs \
  /path/to/TSB-AD/Datasets/TSB-AD-U \
  /path/to/TSB-AD/Datasets/File_List/TSB-AD-U-Eva.csv \
  /tmp/tsb-results

python3 benchmarks/tsb-ad/evaluate.py \
  --scores /tmp/tsb-results \
  --data-dir /path/to/TSB-AD/Datasets/TSB-AD-U \
  --file-list /path/to/TSB-AD/Datasets/File_List/TSB-AD-U-Eva.csv \
  --tsb-repo /path/to/TSB-AD \
  --field score \
  --verify 3 \
  --out /tmp/tsb-summary.json \
  --csv /tmp/tsb-per-series.csv
```

`--field score` (default) evaluates the unbounded raw score; `--field
percentile` evaluates the causal percentile output. The raw score preserves
within-series ordering and is the primary TSB-AD ranking signal.

The runner supports sharding for faster full-split scans:

```bash
# Four parallel shards: shardIndex 0..3, shardCount 4
node benchmarks/tsb-ad/run.mjs <dataDir> <fileList> /tmp/tsb-results 0 4
node benchmarks/tsb-ad/run.mjs <dataDir> <fileList> /tmp/tsb-results 1 4
node benchmarks/tsb-ad/run.mjs <dataDir> <fileList> /tmp/tsb-results 2 4
node benchmarks/tsb-ad/run.mjs <dataDir> <fileList> /tmp/tsb-results 3 4
```

`TSB_USE_ENGINE=1` switches the runner to `createDetector()`; for univariate
points both paths return identical scores and percentiles, while the direct
detector avoids the multivariate RRCF cost on 18M+ points.

## Latest results (see `docs/BENCHMARK.md`)

| Metric | Baseline raw score | Current raw score | Current percentile |
|--------|-------------------:|------------------:|-------------------:|
| VUS-PR | 0.2476 | **0.2827** | 0.2245 |
| VUS-ROC | 0.7673 | **0.8136** | 0.7958 |
| AUC-PR | 0.2167 | **0.2408** | 0.1853 |
| AUC-ROC | 0.7082 | **0.7605** | 0.7412 |

`fast_vus` matched official `get_metrics` to floating-point tolerance on all
verified series. The current raw score would rank 18th of 33 entries when
inserted into the pinned official TSB-AD-U leaderboard (32 official
algorithms), up from 25th for the previous commit. The leader is Sub-PCA
(0.4234 mean VUS-PR), followed by KShapeAD (0.4008), POLY (0.3898),
Series2Graph (0.3881) and MOMENT (FT) (0.3857). Official leaderboard entries
are batch/offline methods with full-series lookahead; our detector is strictly
causal streaming. Per-series, we beat Sub-PCA on 152/350 series and KShapeAD
on 165/350.

## Notes

- Label parsing follows the CSV header (`Label` column) and skips
  non-finite/missing rows consistently between runner and evaluator.
- `vus_pr.py` contains the exact VUS implementation and `ranges_from_binary`
  / `new_sequence` helpers mirroring the official range-extension semantics.
- The dataset is large; results and score files should stay outside git
  (`/tmp` or a local scratch directory).
