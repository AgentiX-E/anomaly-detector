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
  with timestamp `0` so timestamp-based period inference stays idle; causal
  autocorrelation period inference (`AutoPeriodEstimator`, default
  `threshold=0.9`) remains active for unlabeled periodic series. All channels
  are causal: no future points or labels are used for scoring.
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

| Metric | Baseline raw score | Previous commit raw | Current raw score | Current percentile |
|--------|-------------------:|--------------------:|------------------:|-------------------:|
| VUS-PR | 0.2476 | 0.3425 | **0.3862** | 0.2613 |
| VUS-ROC | 0.7673 | 0.8293 | **0.8439** | 0.8198 |
| AUC-PR | 0.2167 | 0.2995 | **0.3283** | 0.2059 |
| AUC-ROC | 0.7082 | 0.7747 | **0.7906** | 0.7644 |

`fast_vus` matched official `get_metrics` to floating-point tolerance on all
verified series (`--verify 3`). The current raw score ranks **5th of 33**
entries when inserted into the pinned official TSB-AD-U leaderboard (32
official algorithms), up from 13th at the 0.3425 checkpoint, 16th at the
0.2987 checkpoint, 17th at the 0.2943 checkpoint and 25th for the baseline.
Above us are Sub-PCA (0.4234 mean VUS-PR), KShapeAD (0.4008), POLY (0.3898)
and Series2Graph (0.3881, gap -0.0019); we lead MOMENT (FT) (0.3857),
MOMENT (ZS) (0.3790), KMeansAD (0.3664), USAD (0.3612), Sub-KNN (0.3501),
MatrixProfile (0.3496), SAND (0.3437), CNN (0.3429), LSTMAD (0.3250), SR,
TimesFM, IForest (0.2980) and OmniAnomaly (0.2914). Official leaderboard
entries are batch/offline methods with full-series lookahead; our detector is
strictly causal streaming. At the 0.2878 checkpoint a per-series comparison
beat Sub-PCA on 155/350 series, KShapeAD on 167/350 and MatrixProfile on
162/350. The multi-scale subsequence kNN channel with gated kNN novelty view
(Section 4.7 of `docs/BENCHMARK.md`) lifted raw VUS-PR by +0.0437 (+12.8%)
from 0.3425 to 0.3862; the previous capped collective view (Section 4.6) had
lifted it from 0.2987 to 0.3425 (+0.0438, +14.7%).

## Notes

- Label parsing follows the CSV header (`Label` column) and skips
  non-finite/missing rows consistently between runner and evaluator.
- `vus_pr.py` contains the exact VUS implementation and `ranges_from_binary`
  / `new_sequence` helpers mirroring the official range-extension semantics.
- The dataset is large; results and score files should stay outside git
  (`/tmp` or a local scratch directory).
