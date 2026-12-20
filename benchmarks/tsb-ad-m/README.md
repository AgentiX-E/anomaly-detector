# TSB-AD Multivariate Benchmark Harness

Reproducible evaluation of the detector on the Time-Series Anomaly Detection
Benchmark multivariate split (TSB-AD-M), the NeurIPS 2024 D&B benchmark by
Liu and Paparrizos.

## Requirements

- The official TSB-AD repository (metadata, file lists, official metrics):
  `git clone https://github.com/TheDatumOrg/TSB-AD`
- The TSB-AD-M dataset archive from the same repository releases, extracted
  so that `<TSB-AD-M>/` contains the CSV series.
- Python 3 with `numpy`, `pandas`, `scikit-learn`
- Built workspace: `pnpm -r build`

The dataset and the reference repository are **not** vendored here.

## Protocol

- Evaluation split: `Datasets/File_List/TSB-AD-M-Eva.csv` (180 series,
  19,588,816 observed rows, 245,823,278 feature-cell updates, 2-248
  dimensions, median 19). Every listed series is evaluated.
- Rows with any missing field are dropped exactly like `pandas.read_csv(...)
  .dropna()` in the official runners; features are all columns except `Label`.
  The TSB-AD-M split contains no missing cells, so all 19,588,816 rows are
  scored and every score stream length matches `pandas` exactly.
- The public detector's multivariate robust fusion
  (`TrcfDetector.processMultivariateRobust`) runs one fresh causal
  `RobustResidualDetector` per dimension on the same rows. Each dimension's
  score is weighted by a causal `DimensionReliability` weight: continuous
  channels (three or more distinct observed values) keep weight `1`, while
  binary channels (at most two distinct values) are scaled by
  `1 / (1 + changeRate / 5e-4)` so high-frequency indicator chatter cannot
  dominate max/mean fusion while quiet flags keep their weight. The weighted
  scores are combined as `baseCombined = 0.75 * max(weighted_i) + 0.25 *
  mean(weighted_i)` and passed
  through the causal `MultivariateEnvelopeChannel`
  (`DEFAULT_ENVELOPE_CONFIG`: per-dimension 1% tails + IQR span learned on
  the first 4,096 rows, 16,384-row calibration with 8,192-row provisional
  split, exceedance-rate EWMA suppression, 16-row evidence smoothing and
  activity-gated z-space fusion). The returned `percentile` is the channel's
  causal rank of the fused score over a trailing `percentileWindow=32768`
  window (`updateWithPercentile`: `rank * (1 - eps) + grade * eps`, with
  `eps = 1 / (2 * (percentileWindow + 1))` and `grade = 1 - exp(-score)`);
  `max(percentile_i)` remains only as the fallback for invalid observations.
  `run.mjs` computes this directly by importing `MultivariateEnvelopeChannel`
  from the built package (dimension streams are independent, so it is
  mathematically identical to the public detector path and avoids orthogonal
  RRCF/attribution work). `TSB_VERIFY_ENGINE=1` checks the first 200 points
  of the first assigned series against `createDetector()` (max diff <= 1e-9).
- Raw `score` and causal `percentile` are stored interleaved as little-endian
  Float64 pairs (`[score, percentile]` per row).
- The official sliding window `find_length_rank(first_feature, rank=1)` is
  computed per series exactly as in `benchmark_exp/Run_Detector_M.py`.
- VUS-PR and VUS-ROC use the vectorized `benchmarks/tsb-ad/vus_pr.py::fast_vus`
  implementation verified against official `get_metrics` via `--verify N`.

## Run

```bash
node benchmarks/tsb-ad-m/run.mjs \
  /path/to/TSB-AD/Datasets/TSB-AD-M \
  /path/to/TSB-AD/Datasets/File_List/TSB-AD-M-Eva.csv \
  /tmp/tsb-ad-m-results

python3 benchmarks/tsb-ad-m/evaluate.py \
  --scores /tmp/tsb-ad-m-results \
  --data-dir /path/to/TSB-AD/Datasets/TSB-AD-M \
  --file-list /path/to/TSB-AD/Datasets/File_List/TSB-AD-M-Eva.csv \
  --tsb-repo /path/to/TSB-AD \
  --field score \
  --verify 3 \
  --out /tmp/tsb-ad-m-summary.json \
  --csv /tmp/tsb-ad-m-per-series.csv
```

Repeat `evaluate.py` with `--field percentile` for the calibrated output.
The runner supports sharding (`shardIndex shardCount`, as in the univariate
harness) and resuming (`TSB_RESUME=1`). Engine verification:
`TSB_VERIFY_ENGINE=1 node benchmarks/tsb-ad-m/run.mjs <mini-list> <out>`
prints `engine verification: first 200 points match (max diff <= 1e-9)`.

## Latest results (see `docs/BENCHMARK.md` §6)

All 180 series, official `TSB-AD-M-Eva.csv`, `--verify 3`:

| Metric | Raw `score` | Causal `percentile` |
|--------|------------:|--------------------:|
| VUS-PR | **0.504155** | **0.378460** |
| VUS-ROC | **0.854155** | **0.844787** |
| AUC-PR | **0.470559** | **0.362180** |
| AUC-ROC | **0.818432** | **0.810714** |

The raw score places **2nd among 32 published entries** (23 pinned baseline
columns plus 9 newer leaderboard submissions): behind CHARM_kNN 0.5394
(-0.0353; 83/180 pair wins) and ahead of AxonAD 0.4954 (+0.0088; 78/180),
CHARM_ZS 0.4589 (+0.0452; 93/180), StreamVAE 0.4353 (+0.0688; 93/180),
xLSTMAD 0.3923 (+0.1119; 114/180), TSPulse (FT) 0.3866 (+0.1176; 108/180)
and all 23 pinned baseline columns (best CNN 0.3130, lead +0.1912; at least
128/180 pair wins). Causal per-dimension reliability weighting lifts raw
VUS-PR from 0.442530 to 0.504155 (+0.061625, +13.9% relative; VUS-ROC
0.836132 -> 0.854155, AUC-PR 0.414631 -> 0.470559, AUC-ROC 0.799426 ->
0.818432), driven by SMAP (0.3466 -> 0.6124) and MSL (0.3079 -> 0.6153)
whose binary indicator channels previously dominated max/mean fusion. The
causal online percentile output rises from 0.355073 to 0.378460 (+0.023387,
+6.6%; VUS-ROC 0.822113 -> 0.844787). Details, ablations, per-family gaps
and validity caveats are in `docs/BENCHMARK.md` §6/§8.
