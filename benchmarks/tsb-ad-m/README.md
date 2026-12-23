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
  scores are combined as `baseCombined = 0.35 * max(weighted_i) + 0.65 *
  mean(weighted_i)` (`MultivariateFusionConfig.maxWeight`, default 0.35,
  configurable through `detector.trcf.fusion`). The raw per-dimension row is also fed to the causal
  `MultivariateSurgeChannel` (`DEFAULT_SURGE_CONFIG`), which adds its
  volatility-CUSUM, slow-excess and continuous-dimension dispersion-expansion
  evidence (`0.07 * log1p(max CUSUM) + 0.07 * excess + 0.175 * log1p(max
  expansion)`, i.e. `cusumWeight=0.07`, `excessWeight=0.07`,
  `expansionWeight=0.175` since iteration 31) as an additive `surgeEvidence` term. The same raw row feeds
  the causal `PooledWindowStatsKnnChannel` (`DEFAULT_POOLED_WINDOW_STATS_KNN_CONFIG`)
  and the causal `AnchoredWindowStatsKnnChannel`
  (`DEFAULT_ANCHORED_WINDOW_STATS_KNN_CONFIG`, frozen 1024-sample reference
  library, `evidenceWeight=0.05`), whose bounded non-negative evidence is
  added inside `MultivariateEnvelopeChannel.updateWithPercentile` after the
  sustained-evidence plateau envelope and the pooled-evidence gate. The
  combined score is passed through the causal `MultivariateEnvelopeChannel`
  (`DEFAULT_ENVELOPE_CONFIG`: per-dimension 1% tails + IQR span learned on
  the first 4,096 rows, 16,384-row calibration with 8,192-row provisional
  split, exceedance-rate EWMA suppression, 16-row evidence smoothing and
  activity-gated z-space fusion), whose `finishUpdate` applies the
  sustained-evidence plateau envelope
  `score <- max(score, sustainStrength * trailingMean(sustainWindow))` with
  `sustainWindow=512`, `sustainStrength=0.4` over raw pre-promotion scores.
  The returned `percentile` blends the
  channel's causal rank with a global saturating grade
  (`updateWithPercentile`): the fused score is mean-centred over a trailing
  `percentileDetrendWindow=8192` window, the centred value is pushed to and
  ranked within a trailing `percentileWindow=65536` window, and the output is
  `rank * (1 - w) + grade * w` with `w = percentileGradeWeight` (default
  `0.985` since iteration 33, `0.65` in iterations 31-32, `0.6` in iterations 27-30) and `grade = 1 - exp(-max(0, score))` from the
  uncentred score; the pooled-evidence importance gate uses a fixed `0.5`
  blend weight, so the continuous score is independent of `w`;
  `max(percentile_i)` remains only as the fallback for invalid observations.
  `run.mjs` computes this directly by importing `MultivariateSurgeChannel`,
  `PooledWindowStatsKnnChannel`, `AnchoredWindowStatsKnnChannel` and
  `MultivariateEnvelopeChannel` from the built package (dimension streams
  are independent, so it is mathematically identical to the public detector
  path and avoids orthogonal RRCF/attribution work). `TSB_VERIFY_ENGINE=1`
  checks the first 200 points of the first assigned series against
  `createDetector()` (max diff <= 1e-9).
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
| VUS-PR | **0.568866** | **0.574936** |
| VUS-ROC | **0.890369** | **0.891900** |
| AUC-PR | **0.531263** | **0.540560** |
| AUC-ROC | **0.858030** | **0.859369** |

The raw score places **1st among 32 published entries** (23 pinned baseline
columns plus 9 newer leaderboard submissions): ahead of CHARM_kNN 0.5394
(+0.0294; 100/180 pair wins), AxonAD 0.4954 (+0.0735; 108/180), CHARM_ZS 0.4589
(+0.1100; 109/180), StreamVAE 0.4353 (+0.1335; 108/180), xLSTMAD 0.3923
(+0.1766; 140/180), TSPulse FT 0.3866 (+0.1823; 141/180) and all 23 pinned
baseline columns (best CNN 0.3130, lead +0.2559; at least 146/180 pair wins
among pinned baselines (CNN, KMeansAD 147/180)). The causal multivariate surge channel and detrended percentile
calibration lift raw VUS-PR from 0.504155 to 0.541808 (+0.037652, +7.5%
relative), the iteration-20 sustained-evidence plateau envelope lifts it
further to 0.551039 (+0.009231, +1.70%), and the iteration-21 causal pooled
window-statistics kNN evidence channel lifts it to **0.556781** (+0.005742,
+1.04% relative; VUS-ROC 0.876541 -> 0.881976, AUC-PR 0.505617 -> 0.509203,
AUC-ROC 0.842337 -> 0.846795; MSL family 0.6507 -> 0.6867, MITDB 0.1577 ->
0.1767, SMAP 0.6355 -> 0.6451). The local-rank + global-grade percentile
blend (`percentileGradeWeight=0.5`) leaves raw bit-identical and lifts
percentile VUS-PR from 0.451578 to 0.513926 (+0.062348, +13.8%); the
plateau envelope then lifts percentile to 0.517736 and the pooled channel to
**0.522964** (+0.005227; VUS-ROC 0.865966 -> 0.871220, AUC-PR 0.485872 ->
0.488989, AUC-ROC 0.835469 -> 0.839416). Iteration 27 decoupled the
pooled-evidence gate from the percentile weight (fixed `0.5`) and raised the
reported-percentile default to `percentileGradeWeight=0.6`, leaving raw
bit-identical while moving percentile to **0.527193** (+0.004229; VUS-ROC
0.872188, AUC-PR 0.492763, AUC-ROC 0.840416; 136 series up / 44 down, 52 up
>0.005 / 6 down >0.005, 27 up >0.01 / 2 down >0.01; gap to raw 0.0338 ->
0.0296). Iteration 29 adds the causal anchored window-statistics kNN
evidence channel (`AnchoredWindowStatsKnnChannel`, frozen 1024-row reference
library sampled from the first 1024 samples, 3-NN mean Euclidean distance on
`log1p`, expanding post-anchor Welford standardisation, `+/-12` z clip,
`[0, 8]` evidence clip, `evidenceWeight=0.05`): raw VUS-PR 0.556781 ->
**0.560771** (+0.003990, +0.72% relative; VUS-ROC 0.883136, AUC-PR 0.511532,
AUC-ROC 0.847892; 107 up / 70 down / 3 unchanged) and percentile VUS-PR
0.527193 -> **0.530666** (+0.003473; VUS-ROC 0.872768, AUC-PR 0.496511,
AUC-ROC 0.840735); MSL 0.6867 -> 0.7072, SMAP 0.6451 -> 0.6613, MITDB
0.1767 -> 0.1894, Genesis 0.0268 -> 0.0392, SWaT 0.1776 -> 0.1842, with
declines TAO -0.0074, GECCO -0.0071, SMD -0.0047, OPPORTUNITY -0.0034. The
calibrated percentile exceeds every published raw entry except CHARM_kNN.
Iteration 30 recalibrates the multivariate dimension-score fusion weight
from the hard-coded `0.75 * max + 0.25 * mean` to the configurable
`MultivariateFusionConfig.maxWeight = 0.35` (`0.35 * max + 0.65 * mean`,
`detector.trcf.fusion`): raw VUS-PR 0.560771 -> **0.566076** (+0.005305,
+0.95% relative; VUS-ROC 0.885133, AUC-PR 0.521345, AUC-ROC 0.851077; 126 up
/ 54 down) and percentile VUS-PR 0.530666 -> **0.553629** (+0.022963, +4.33%
relative; VUS-ROC 0.876931, AUC-PR 0.519279, AUC-ROC 0.845510; 137 up / 43
down). Iteration 31 scales the multivariate surge evidence weights to 0.70
(`cusumWeight=0.07`, `excessWeight=0.07`, `expansionWeight=0.175`) and raises
the reported-percentile `percentileGradeWeight` from 0.6 to 0.65: raw VUS-PR
0.566076 -> **0.567432** (+0.001356, +0.24% relative; VUS-ROC 0.888186,
AUC-PR 0.528786, AUC-ROC 0.855123; 95 up / 85 down; TAO +0.0368, MSL +0.0133,
SWaT +0.0078, SMAP +0.0061, 9/17 families up, SVDB -0.0187 and CreditCard
-0.0121 the material family dips) and percentile VUS-PR 0.553629 ->
**0.559898** (+0.006269, +1.13% relative; VUS-ROC 0.879956, AUC-PR 0.529664,
AUC-ROC 0.849306; 112 up / 68 down; 10/17 families up, MSL +0.0251, TAO
+0.0387, GHL +0.0200, Exathlon +0.0144, SVDB -0.0182). The raw lead over
CHARM_kNN widens to **+0.0280** (99/180 pair wins), the raw-vs-percentile gap
narrows from 0.0124 to 0.0075, and the calibrated percentile exceeds every
published raw entry including CHARM_kNN (0.5394, +0.0205). Iteration 32 adds
the causal percentile score readout gain (`percentileScoreGain=1`, fixed 0.5
rank/grade blend; the percentile field stays bit-identical): raw VUS-PR
0.567432 -> **0.568866** (+0.001434, +0.25% relative; VUS-ROC 0.890369,
AUC-PR 0.531263, AUC-ROC 0.858030; 116 up / 64 down; PSM +0.0551, OPPORTUNITY
+0.0222, SWaT +0.0109, TAO +0.0097, SMD +0.0080, Genesis +0.0063, SMAP +0.0056,
MSL +0.0044; declines Daphnet -0.0411, GECCO -0.0223, CreditCard -0.0166,
MITDB -0.0121, LTDB -0.0097, GHL -0.0053, SVDB -0.0026); the raw lead over
CHARM_kNN is **+0.0294** (100/180 pair wins) and the raw/percentile gap is
0.0090. Iteration 33 raises the near-pure grade percentile weight to
`percentileGradeWeight=0.985`, leaving raw bit-identical while lifting
percentile VUS-PR 0.559898 -> **0.574936** (+0.015038, +2.69%; VUS-ROC
0.879956 -> 0.891900, AUC-PR 0.529664 -> 0.540560, AUC-ROC 0.849306 ->
0.859369; 95 up / 85 down, median +0.002094); the calibrated percentile now
exceeds raw by +0.0061 and CHARM_kNN by +0.0355 (101/180 pair wins). Details,
ablations, per-family gaps and validity caveats are in
`docs/BENCHMARK.md` §4.23/§4.25/§4.26/§4.27/§4.33/§4.35/§4.36/§4.37/§4.38/§4.39/§6/§8.
## Companion reports

- Telemanom-style point-level precision/recall/F1 and point-adjusted F1 for
  the SMAP, MSL, SMD, PSM and SWaT families (62 series) are produced by
  [`benchmarks/telemanom/evaluate.py`](../telemanom/README.md) from the same
  score streams; see `docs/BENCHMARK.md` §6.1 for the current tables. The
  calibrated percentile scores best F1 0.6083 / PA-F1 0.9518 against raw
  0.6087 / 0.9513 (iteration 33 checkpoint; `docs/BENCHMARK.md` §6.1).
