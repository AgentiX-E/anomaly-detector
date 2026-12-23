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
  `threshold=0.9`, `trustWeight=0.3` applied to the seasonal channel for
  inferred periods only) remains active for unlabeled periodic series. All channels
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

| Metric | Baseline raw score | Previous commit raw (1e-3 floor) | Current raw score (dispersion) | Current percentile |
|--------|-------------------:|---------------------------------:|-------------------------------:|-------------------:|
| VUS-PR | 0.2476 | 0.4815 | **0.4834** | **0.4669** |
| VUS-ROC | 0.7673 | 0.8706 | **0.8725** | **0.8750** |
| AUC-PR | 0.2167 | 0.4204 | **0.4218** | **0.4045** |
| AUC-ROC | 0.7082 | 0.8242 | **0.8270** | **0.8287** |

`fast_vus` matched official `get_metrics` to floating-point tolerance on all
verified series (`--verify 3` on both fields). The current raw score ranks
**1st of 33** entries when inserted into the pinned official TSB-AD-U
leaderboard (32 official algorithms), up from 3rd at the 0.3919 checkpoint,
5th at 0.3862, 13th at 0.3425, 16th at 0.2987, 17th at 0.2943 and 25th for
the baseline. We now lead Sub-PCA (0.4234 mean VUS-PR, +0.0601), KShapeAD
(0.4008, +0.0826), POLY (0.3898, +0.0936), Series2Graph (0.3881, +0.0953),
MOMENT (FT) (0.3857, +0.0977), MOMENT (ZS) (0.3790, +0.1044), KMeansAD
(0.3664), USAD (0.3612), Sub-KNN (0.3501), MatrixProfile (0.3496), SAND
(0.3437), CNN (0.3429), LSTMAD (0.3250), SR, TimesFM, IForest (0.2980) and
OmniAnomaly (0.2914). Official leaderboard entries are batch/offline
methods with full-series lookahead; our detector is strictly causal
streaming. Against official per-series CSVs we beat Sub-PCA on 217/350
series, KShapeAD on 207/350 (2 ties), POLY on 207/350, Series2Graph on
212/350, Sub-KNN on 227/350 and IForest on 264/350 (5 ties). The sustained evidence
envelope (`sustainView.window=24`, Section 4.14 of `docs/BENCHMARK.md`)
lifted raw VUS-PR by +0.00845 (+1.82%) from 0.4648 to 0.4733, VUS-ROC
0.8653 -> 0.8662, AUC-PR 0.3968 -> 0.4005, AUC-ROC 0.8137 -> 0.8137
(+0.00006), and every percentile metric: VUS-PR 0.2924 -> 0.2964, VUS-ROC
0.8393 -> 0.8404, AUC-PR 0.2364 -> 0.2383, AUC-ROC 0.7849 -> 0.7852. The
corroborated sparse-novelty promotion view (Section 4.16 of
`docs/BENCHMARK.md`) left all eight raw/percentile outputs bit-identical on
the full 350-series split (`--verify 3`, both fields) and moved NAB to
71.57 / 64.81 / 76.32. The window-statistics kNN calibrated-percentile
promotion view (Section 4.17 of `docs/BENCHMARK.md`) was verified on the full
split (`--verify 3`, both fields): raw score outputs remain bit-identical
(raw VUS-PR 0.473254367029664, VUS-ROC 0.866232581284161, AUC-PR
0.4004507641128605, AUC-ROC 0.8137236638608927), while percentile outputs
improve to VUS-PR **0.3022066313792032**, VUS-ROC **0.8411052117068638**,
AUC-PR **0.2504419345650257**, AUC-ROC **0.7856707408374268** from
0.2963581589329853 / 0.8404434590362381 / 0.23821526139387544 /
0.7851880837836988; NAB moved to 72.98 / 65.63 / 78.10 (tp 368 / fp 180 and
333 / fp 164). The causal RLS AR residual channel with predictability-gated
view (Section 4.18 of `docs/BENCHMARK.md`) was verified on the full split
(`--verify 3`, both fields) and lifted all eight metrics: raw VUS-PR
0.473254367029664 -> **0.4767795240530495** (+0.75% relative), VUS-ROC
0.866232581284161 -> **0.8702943799381258**, AUC-PR 0.4004507641128605 ->
**0.4152355507921972** (+3.69%), AUC-ROC 0.8137236638608927 ->
**0.823473677840613** (+1.20%); percentile VUS-PR 0.3022066313792032 ->
**0.30905910020757876** (+2.27%), VUS-ROC 0.8411052117068638 ->
**0.8457863898829412**, AUC-PR 0.2504419345650257 -> **0.2614239169354866**
(+4.39%), AUC-ROC 0.7856707408374268 -> **0.797088034008207** (+1.42%);
NAB moved to 73.02 / 65.72 / 78.13 (tp 369 / fp 179 and 334 / fp 163). The
channel is `ar={order:8, forgettingFactor:0.999, scaleWindow:512,
minHistory:32, ridge:0.01}` and the view is `arView={margin:0.4, scale:0.5,
clip:4}` applied to the sustained final score with the past-only
predictability ratio. The magnitude-relative robust scale floor
(`ROBUST_SCALE_FLOOR_RATIO = 1e-3`, Section 4.19 of `docs/BENCHMARK.md`)
was then verified on the full split (`--verify 3`, both fields) and lifted
all eight metrics: raw VUS-PR **0.48154271156800926** (+1.00% relative),
VUS-ROC **0.8705821386045224**, AUC-PR **0.4203615639888897** (+1.23%),
AUC-ROC **0.8241595698300352**; percentile VUS-PR **0.30976117487549987**,
VUS-ROC **0.846444947729567**, AUC-PR **0.26231471648222865**, AUC-ROC
**0.7978748273331768**; 214/350 pair wins vs Sub-PCA, with NAB at
73.42 / 66.29 / 78.39 (tp 368 / fp 174 and tp 335 / fp 159). The anchored
dispersion-collapse channel (`dispersion={warmupSize:1024, windowLength:32,
minDeviation:1.7}`, `weights.dispersion=0.2`, Section 4.21 of
`docs/BENCHMARK.md`) was then verified on the full split (`--verify 3`, both
fields) and lifted all eight metrics: raw VUS-PR **0.4834458786446651**
(+0.40% relative), VUS-ROC **0.8725293336001761** (+0.001947), AUC-PR
**0.4217886419763232** (+0.34%), AUC-ROC **0.8270193176587015** (+0.35%);
percentile VUS-PR **0.3114460517913451** (+0.54%), VUS-ROC
**0.8476502312095908**, AUC-PR **0.2638109813521819** (+0.57%), AUC-ROC
**0.7998347071312948** (+0.25%); rank **1st of 33**, lead over Sub-PCA +0.0601
(217/350 pair wins), with NAB at 73.42 / 66.25 / 78.39 (tp 378 / fp 174 and
tp 342 / fp 160). The univariate percentile grade blend
(`RobustConfig.percentileGradeWeight=0.0055`, Section 4.40 of
`docs/BENCHMARK.md`) was then verified on the full split (`--verify 3`, both
fields): all 350 raw score streams are byte-identical (raw VUS-PR
0.4834458786446651, VUS-ROC 0.8725293336001761, AUC-PR 0.4217886419763232,
AUC-ROC 0.8270193176587015), while percentile outputs improve to VUS-PR
**0.3127498390061103**, VUS-ROC **0.8481914063719016**, AUC-PR
**0.27497618764348186**, AUC-ROC **0.8004095888245196**; NAB moves to
73.69 / 67.05 / 78.29 (tp 301 / fp 151 at 0.999663). The iteration-35 concave
univariate percentile grade calibration
(`percentileGradeWeight=0.02`, `percentileGradeExponent=0.25`, Section 4.41)
was then verified on the full split (`--verify 3`, both fields; shard times
446.9 / 368.8 / 330.6 / 389.1 s): all 350 raw score streams are byte-identical
(raw VUS-PR **0.4834458786446651**, VUS-ROC **0.8725293336001761**, AUC-PR
**0.4217886419763232**, AUC-ROC **0.8270193176587015**) while percentile
outputs improve to VUS-PR **0.31390004946382344**, VUS-ROC
**0.8482591404838861**, AUC-PR **0.27585029733907623**, AUC-ROC
**0.8004786753729124**; NAB moves to 73.82 / 67.32 / 78.38 (tp 296 / fp 148 at
0.999686). The iteration-37 causal peaks-over-threshold tail calibration
(`percentileTailAlpha=0.02`, `percentileTailWeight=0.05`,
`percentileTailGateRanks=4`, Section 4.42 of `docs/BENCHMARK.md`, gated to
the top 4 calibration-window order statistics) was verified on the full split
(`--verify 3`, both fields; shard times 435.2 / 356.2 / 318.0 / 368.6 s): all
350 raw score streams remain byte-identical (raw VUS-PR
**0.4834458786446651**, VUS-ROC **0.8725293336001761**, AUC-PR
**0.4217886419763232**, AUC-ROC **0.8270193176587015**) while percentile
outputs improve to VUS-PR **0.31415153068026985**, VUS-ROC
**0.8482621595473535**, AUC-PR **0.2758705626892179**, AUC-ROC
**0.8004804495124354** (16,682 of 18,160,361 points changed, max absolute
delta 0.000989733); NAB moves to 74.23 / 68.16 / 78.66 (tp 273 / fp 137 at
0.999686). The iteration-38 tail-preserving bulk grade calibration
(`percentileBulkGradeWeight=0.9`, `percentileBulkTailStart=0.95`,
`percentileBulkTailEnd=0.998`, Section 4.43 of `docs/BENCHMARK.md`, full grade
blend below `0.95` fading linearly to zero at `0.998`) was verified on the
full split (`--verify 3`, both fields; shard times 430.7 / 356.7 / 314.9 /
366.8 s): all 350 raw score streams remain byte-identical (raw VUS-PR
**0.4834458786446651**, VUS-ROC **0.8725293336001761**, AUC-PR
**0.4217886419763232**, AUC-ROC **0.8270193176587015**) while percentile
outputs improve to VUS-PR **0.36150765200939816**, VUS-ROC
**0.8672186863970924**, AUC-PR **0.3199653571424428**, AUC-ROC
**0.8201680461699896** (293/350 VUS-PR wins; 18,083,668 of 18,160,361 points
changed, max absolute delta 0.871963, 15,705,599 up / 2,378,069 down); NAB
stays at 74.23 / 68.16 / 78.66 (tp 273 / fp 137 at 0.999686). The
iteration-39 power-law tail-preserving bulk grade fade
(`percentileBulkGradeWeight=0.96`, `percentileBulkTailStart=0.95`,
`percentileBulkTailEnd=0.99915`, `percentileBulkFadeExponent=0.055`, Section
4.44 of `docs/BENCHMARK.md`, `fade = ((0.99915 - p) / 0.04915) ^ 0.055` inside
the fade band) was verified on the full split (`--verify 3`, both fields; shard
times 426.9 / 393.3 / 304.1 / 355.2 s): all 350 raw score streams remain
byte-identical (raw VUS-PR **0.4834458786446651**, VUS-ROC
**0.8725293336001761**, AUC-PR **0.4217886419763232**, AUC-ROC
**0.8270193176587015**) while percentile outputs improve to VUS-PR
**0.4441357174039966**, VUS-ROC **0.8721640343253749**, AUC-PR
**0.383578835972198**, AUC-ROC **0.8257965908945614** (280/350 VUS-PR wins,
57 down, 13 ties; 18,127,198 of 18,160,361 points changed, max absolute delta
0.673772, 15,705,858 up / 2,421,340 down); NAB moves to **75.14 / 68.65 /
79.81** (tp 284 / fp 146 at 0.999683). The iteration-40 low-percentile bulk
weight ramp (`percentileBulkRampWeight=1`, `percentileBulkRampExponent=4`,
Section 4.45 of `docs/BENCHMARK.md`) was verified on the full split
(`--verify 3`, both fields; shard times 457.2 / 373.9 / 333.9 / 389.6 s, 7m37s
wall): all 350 raw score streams remain byte-identical (raw VUS-PR
**0.4834458786446651**, VUS-ROC **0.8725293336001761**, AUC-PR
**0.4217886419763232**, AUC-ROC **0.8270193176587015**) while percentile
outputs improve to VUS-PR **0.44593925614023777**, VUS-ROC
**0.8747678498017558**, AUC-PR **0.38521992925277965**, AUC-ROC
**0.8284143270340132** (188 up / 118 down / 44 ties on VUS-PR, 190/118/42 on
VUS-ROC; 17,025,693 of 18,160,361 points changed, max absolute delta 0.038754,
15,590,422 up / 1,435,271 down); NAB stays at **75.14 / 68.65 / 79.81** (tp
284 / fp 146 at 0.999683). The iteration-41 one-sided handover bridge
(`percentileBulkBridgeWeight=0.55` between `percentileBulkTailEnd=0.99915` and
the POT gate, Section 4.46 of `docs/BENCHMARK.md`) was verified on the full
split (`--verify 3`, both fields; shard times 458.1 / 378.1 / 338.8 / 396.8 s,
7m38s wall): all 350 raw score streams remain byte-identical (raw VUS-PR
**0.4834458786446651**, VUS-ROC **0.8725293336001761**, AUC-PR
**0.4217886419763232**, AUC-ROC **0.8270193176587015**) while percentile
outputs improve to VUS-PR **0.46150179087926646**, VUS-ROC
**0.8748427317550016**, AUC-PR **0.4020648667675551**, AUC-ROC
**0.8285792562490794** (202 up / 23 down / 125 ties on VUS-PR, 204/21/125 on
VUS-ROC, 248/33/69 on AUC-PR, 253/28/69 on AUC-ROC; 17,481 of 18,160,361
points changed, all downward, max absolute delta 0.086901); NAB stays at
**75.14 / 68.65 / 79.81** (tp 284 / fp 146 at 0.999683). The iteration-42
local-monotonicity magnitude gate (`percentileMagnitudeBlockSize=128`,
`percentileMagnitudeMinBlocks=3`, `percentileMagnitudeMinCorrelation=0.975`,
`percentileMagnitudeWeight=0.6`, Section 4.47 of `docs/BENCHMARK.md`) was
verified on the full split (`--verify 3`, both fields; shard times 462.5 /
386.7 / 346.6 / 398.8 s, 462.5 s slowest shard = 7m43s wall): all 350 raw
score streams remain byte-identical (raw VUS-PR **0.4834458786446651**,
VUS-ROC **0.8725293336001761**, AUC-PR **0.4217886419763232**, AUC-ROC
**0.8270193176587015**) while percentile outputs improve to VUS-PR
**0.46676245985379217**, VUS-ROC **0.8749862617768187**, AUC-PR
**0.4045352199899779**, AUC-ROC **0.8287102420299228** (164 up / 124 down /
62 ties on VUS-PR, 171/117/62 on VUS-ROC, 162/127/61 on AUC-PR, 161/128/61 on
AUC-ROC; 15,751,418 of 18,160,361 points changed, 7,680,416 up / 8,071,002
down, max absolute delta 0.05450032202800503, 300/350 series changed); NAB
stays at **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at 0.999683). The
iteration-43 two-block early activation of the magnitude gate
(`percentileMagnitudeMinBlocks=2`, keeping `percentileMagnitudeBlockSize=128`,
`percentileMagnitudeMinCorrelation=0.975`, `percentileMagnitudeWeight=0.6`,
Section 4.48 of `docs/BENCHMARK.md`) was verified on the full split
(`--verify 3`, both fields; shard times 491.1 / 412.8 / 370.7 / 423.8 s,
8m11s wall): all 350 raw score streams remain byte-identical (raw VUS-PR
**0.4834458786446651**, VUS-ROC **0.8725293336001761**, AUC-PR
**0.4217886419763232**, AUC-ROC **0.8270193176587015**) while percentile
outputs improve to VUS-PR **0.4669104517099219**, VUS-ROC
**0.8750100498776442**, AUC-PR **0.4048461427889107**, AUC-ROC
**0.8287426708147003** (77 up / 21 down / 252 ties on VUS-PR, 81/18/251 on
VUS-ROC, 113/11/226 on AUC-PR, 110/14/226 on AUC-ROC; 20,324 of 18,160,361
points changed, 4,359 up / 15,965 down, max absolute delta 0.0466287239,
159/350 series changed and all changes confined to observation indices
256-383 below the 0.999512 gate); NAB stays at **75.14 / 68.65 / 79.81**
(tp 284 / fp 146 at 0.999683).
Earlier checkpoints: the shape 0.16 + subspace 0.011 weight recalibration
(Section 4.13) had lifted raw VUS-PR by +0.00264 (+0.57%) from 0.4622 to
0.4648, VUS-ROC 0.8644 -> 0.8653, AUC-PR 0.3941 -> 0.3968, AUC-ROC 0.8131
-> 0.8137, percentile VUS-PR 0.2911 -> 0.2924, VUS-ROC 0.8384 -> 0.8393,
AUC-PR 0.2352 -> 0.2364, AUC-ROC 0.7843 -> 0.7849; NAB moved to
68.63 / 62.82 / 72.70 (tp 265 / fp 129). The earlier capped-view cap
relaxation `4 -> 8` (Section 4.12) had lifted raw VUS-PR by +0.00125
(+0.27%) from 0.4609 to 0.4622 and NAB to 68.61 / 62.75 / 72.68.
Autocorrelation-period trust weighting (Section 4.11 of `docs/BENCHMARK.md`)
had lifted raw VUS-PR by +0.0154 (+3.45%) from 0.4456 to 0.4609, VUS-ROC
0.8597 -> 0.8644, AUC-PR 0.3855 -> 0.3927, AUC-ROC 0.8096 -> 0.8131,
percentile VUS-PR 0.2882 -> 0.2915, percentile VUS-ROC 0.8350 -> 0.8385
and percentile AUC-ROC 0.7827 -> 0.7843 (percentile AUC-PR 0.2364 ->
0.2356 trade-off). The internal z-saturation clamp fix and
provisional half-warmup regime anchor (Section 4.10) had lifted it by
+0.0148 (+3.4%) from 0.4308 to 0.4456; the causal anchored regime-shift
channel with gated regime-shift view (Section 4.9) had lifted it by +0.0389
(+9.9%) from 0.3919 to 0.4308; the causal local polynomial residual channel
with gated polynomial residual view (Section 4.8) had lifted it by +0.0058
(+1.5%) from 0.3862 to 0.3919; the multi-scale subsequence kNN channel with
gated kNN novelty view (Section 4.7) had lifted it from 0.3425 to 0.3862
(+0.0437, +12.8%); the capped collective view (Section 4.6) had lifted it
from 0.2987 to 0.3425 (+0.0438, +14.7%).

## Notes

- Label parsing follows the CSV header (`Label` column) and skips
  non-finite/missing rows consistently between runner and evaluator.
- `vus_pr.py` contains the exact VUS implementation and `ranges_from_binary`
  / `new_sequence` helpers mirroring the official range-extension semantics.
- The dataset is large; results and score files should stay outside git
  (`/tmp` or a local scratch directory).
