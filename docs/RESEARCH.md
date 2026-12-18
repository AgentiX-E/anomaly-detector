# Research Background, Competitive Landscape and SOTA Roadmap

This document records the literature review, competitor source analysis,
benchmark landscape, empirical findings from the NAB campaign, quantified
gaps to the state of the art, and a concrete replication plan for every
non-SOTA capability.

## 1. Benchmark landscape

### 1.1 Authoritative datasets and measures

| Benchmark | Paper / source | Scale | Measure | Why it matters | Status for us |
|-----------|----------------|-------|---------|----------------|---------------|
| **NAB** | Ahmad et al., *Unsupervised real-time anomaly detection for streaming data*, Neurocomputing 2017 ([repo](https://github.com/numenta/NAB)) | 58 series, 365,558 points, 120 labeled anomalies (116 windows), 15% probation | Cost-matrix reward with window-position sigmoid; normalized 0-100 | Streaming, reward-based, penalizes both FP and FN, rewards early detection | **Implemented & measured** (67.16 / 60.25 / 71.72) |
| **TSB-AD** | Liu & Paparrizos, *The Elephant in the Room: Towards a Reliable Time-Series Anomaly Detection Benchmark*, NeurIPS 2024 D&B ([repo](https://github.com/TheDatumOrg/TSB-AD)) | 1070 series, 40 datasets, univariate + multivariate | **VUS-PR** (recommended by the paper) over 40 algorithms incl. foundation models | Largest curated benchmark; exposes point-adjust inflation and flawed datasets | **Not yet run** — P1 |
| **TSB-UAD / VUS** | Paparrizos et al., VLDB 2022 ([repo](https://github.com/TheDatumOrg/TSB-UAD), [VUS](https://github.com/TheDatumOrg/VUS)) | Univariate collections | VUS / VUS-PR, range-based measures | Formalizes range-aware evaluation; standard toolkit | **Not yet run** — P1 |
| **SMAP / MSL** | Hundman et al., *Detecting Spacecraft Anomalies Using LSTMs and Nonparametric Dynamic Thresholding*, KDD 2018 | NASA telemetry channels, point anomalies | Point-level P/R/F1 (telemanom) | Classic multivariate telemetry evaluation | **Not yet run** (multivariate) |
| **SMD** | Su et al., *Robust Anomaly Detection for Multivariate Time Series through Stochastic Recurrent Neural Network* (OmniAnomaly), KDD 2019 | 28 server entities, 38 dimensions | Point-level P/R/F1 | Standard server-metric benchmark | **Not yet run** (multivariate) |
| **PSM / SWaT / WADI** | Abdulaal et al. (PSM), Goh et al. (SWaT), iTrust | Industrial/IT telemetry | Point/range F1 | Domain-shift and collective anomalies | Backlog |
| **UCR Anomaly Archive** | Wu & Keogh, *Current Time Series Anomaly Detection Benchmarks are Flawed and are Creating a False Sense of Security*, ICDM 2021 | 250+ series, one anomaly each | Single-point detection threshold-free metrics | Designed to remove labeling artifacts | Backlog |

### 1.2 Metric caveats that shape our design

1. **Point-adjusted F1 (PA-F1) is inflated** when anomalies are contiguous:
   one true-positive point turns the whole labeled window into TPs
   (Lai et al., *Revisiting Time Series Outlier Detection*, NeurIPS 2021;
   TSB-AD 2024). We report AP/AUC/F1best/RF1 alongside PA-F1 and never tune
   against PA-F1 alone.
2. **Threshold-free ranking metrics (AP, AUC) ignore cross-series
   comparability**, while NAB's global threshold sweep is sensitive to it.
   Our detector therefore emits both a raw unbounded score and a causal
   percentile; the NAB harness uses the latter.
3. **Range-based measures** (RF1, VUS/VUS-PR) reward overlap with the whole
   anomaly range and correct for fragmented detections; planned as the P1
   acceptance metric on TSB-AD.

## 2. Competitor and baseline analysis

Sources inspected: NAB's reference submissions and detectors
(`nab/detectors/{knncad,windowedGaussian,twitterADVec,numenta}` and their
`results/` score files), the RRCF dependency `@beshu-tech/trcf-ts`, and the
public repositories below. Each row lists the algorithmic idea we can reuse
and the concrete replication plan.

| Competitor / method | Source | Core mechanism | Strength shown on NAB | Weakness | What we learn / replication plan |
|---------------------|--------|----------------|-----------------------|----------|----------------------------------|
| **ARTime** | [markNZed/ARTimeNAB.jl](https://github.com/markNZed/ARTimeNAB.jl), `ARTime.jl` + `AdaptiveResonanceCompact.jl` | Online fuzzy-ART (DVFA) prototype memory on decimated Haar/level windows with adaptive vigilance, confidence and anomaly masking; threshold optimization | #1 published: 74.9 / 65.1 / 80.4 | Reference detector normalizes with full-series min/max (non-causal lookahead); threshold tuning; no multivariate | **Replicated (causal multi-scale variant)**: `PrototypeNoveltyEnsemble` implements warmup-range normalization, complement-coded fuzzy ART, adaptive `rhoUb`/`rhoLb`, confidence and masking across two decimated scales (step 8 weight 4, step 12 weight 1); fused at detector weight 5 it raised NAB from 58.65 to **64.65 / 54.98 / 70.56** (single scale) and then **67.16 / 60.25 / 71.72** (ensemble) with raw AP up 0.2206 and calibrated AP up 0.1758. Our Python port scored ~67.3 with global lookahead normalization; the causal variant is the fair online comparison. Next: causal AR residual + EVT tail. |
| **Numenta HTM** | [numenta/nupic](https://github.com/numenta/nupic) / NAB `numenta` detector | Online spatial pooler + temporal memory predicting next bits; likelihood-based anomaly score | 70.5-69.7 Standard; best-in-class on contextual patterns | Heavy runtime, many hyperparameters, Python/C++ stack | Study **sequence prediction residue**: use a lightweight online predictor (AR + seasonal) rather than a full HTM; evaluate a multi-step prediction-error signal in the robust detector. |
| **CAD OSE** | [smirmik/CAD](https://github.com/smirmik/CAD) | Contextual Anomaly Detection using Extreme Value Theory (EVT) threshold + collective anomaly windows | 69.9 / 67.0 / 73.2; best Low FP of the leaderboard | Requires offline distribution fit; sensitivity to window length | Add **EVT/SPOT-style tail thresholding** on the calibrated percentile and a collective-window aggregation of consecutive evidence (replication target: close Low FP gap 60.25 -> >= 64 while keeping Standard >= 67.16). |
| **earthgecko Skyline** | [earthgecko/skyline](https://github.com/earthgecko/skyline) | Ensemble of windowed statistics (mean/std, first/second derivative, ratios) with voting | 58.2 / 46.2 / 63.9 | Offline-ish, many rules, noisy on short series | Build a **rank-normalized multi-signal ensemble** (point, diff, seasonal, residual) and test learned/weighted fusion on top of causal percentiles; compare with fixed weights. |
| **KNN CAD** | NAB `nab/detectors/knncad` ([repo](https://github.com/numenta/NAB)) | k-NN distance in lagged space + conformal-style threshold | 58.0 / 43.4 / 64.8 | O(n^2) memory; lag/window sensitive | Prototype an O(n log n) **suffix/embedding distance** channel for shape anomalies on TSB-AD; keep optional to preserve streaming latency. |
| **Relative Entropy** | HP Labs 2011; NAB submission | Windowed entropy / distribution divergence | 54.6 / 47.6 / 58.8 | Slow adaptation, weak on point anomalies | Use **distribution divergence** (e.g., robust KS/ADWIN) as a complementary drift/collective score; we already have ADWIN/KSWIN for drift — expose their statistics as fusion inputs. |
| **Random Cut Forest** | Guha et al., ICML 2016; NAB `results/randomCutForest`; `@beshu-tech/trcf-ts` | Ensemble of random cut trees; anomaly score = expected depth | 51.7 / 38.4 / 59.7; matches our raw AP | Needs normalization, blind to seasonality; bounded scores | We already run RRCF in parallel. **Calibrate RRCF score with the same causal percentile** and test rank fusion with the robust score (our current code uses robust output as primary score). |
| **Twitter ADVec** | Twitter AnomalyDetection (S-H-ESD) | STL decomposition + seasonal hybrid extreme studentized deviate | 47.1 / 33.6 / 53.5 | Offline STL, batch, fixed seasonality | Our online seasonal phase residual is the streaming analogue; validate on series with strong seasonality and compare STL residual distribution. |
| **Windowed Gaussian** | NAB `windowedGaussian_detector.py` | Moving Gaussian z-score | 39.6 / 20.9 / 47.4 | Hard threshold; scale explosion on spikes | Baseline that our robust median/IQR dual-window detector already dominates in AP; keep as regression sanity check. |
| **Modern deep TSAD** | Anomaly Transformer (ICLR 2022), DCdetector (KDD 2023), TimesNet (ICLR 2023), TranAD (VLDB 2022), USAD (KDD 2020), OmniAnomaly (KDD 2019) | Reconstruction/prediction with attention/convolutional encoders; association discrepancy | Strong on multivariate SMD/SMAP/MSL/PSM in original papers, but TSB-AD finds simpler methods often win on VUS-PR | Training cost, leakage/point-adjust bias, poor zero-shot streaming | Evaluate on multivariate TSB-AD-M/SMD with a **streaming-compatible** lightweight autoencoder or projection residual; do not adopt blindly — require VUS-PR improvement under a fixed protocol. |
| **Foundation models** | TimesFM (Das et al., ICML 2024; `@agentix-e/timesfm-*`), Chronos (Ansari et al., 2024), MOMENT (Goswami et al., ICML 2024) | Pretrained time-series forecasters used zero-shot or fine-tuned | TSB-AD reports foundation models competitive on point anomalies | Inference cost, context limits, calibration of forecast quantiles | We already integrate TimesFM 2.x (Node + Web). Next: use TimesFM interval breach + normalized residual as a calibrated channel in `ForecastGuidedCalibrator`; measure on TSB-AD point-anomaly subset. |
| **Benchmark suites** | Merlion (Salesforce), Kats (Meta), ADTK, PyOD, TimeEval | Libraries + evaluation harnesses | Broad coverage, established reporting | Mostly Python; not embedded streaming/browser | Borrow harness design (VUS-PR adapter, dataset index) rather than runtime dependencies. |

## 3. Our detector architecture and what the data showed

The production path is `TrcfDetector` (RRCF via trcf-ts) + `RobustResidualDetector`
(causal robust statistics) + calibration modes + optional forecasters.

`RobustResidualDetector` combines six causal channels:

1. **Point deviation** `|x - median(window)| / (IQR/1.349)` over a 1024-point
   exact-order-statistics window.
2. **Seasonal residual** against the median of the same phase over previous
   cycles (phase period inferred online from timestamps: 24h / 7d / 1h,
   e.g. 5-min data -> 288 samples), with a fast and an 8x-subsampled long
   residual window (`max(fastZ, longZ)`) so sustained anomalies cannot inflate
   the scale immediately.
3. **First-difference deviation** robust z-score of level shifts.
4. **Optional time-aligned seasonal phases** (`timeAligned`) that advance by
   elapsed nominal steps and tolerate gaps.
5. **Context channels** (`ContextChannels`, weight `windowMean=0.1, shape=0.2`):
   `windowMeanZ` is the robust z-score of the K=8 recent-window mean;
   `shapeZ` compares an 8-step downsampled 16-length normalized window (plus
   Haar detail coefficients) against running mean/std of past shape windows.
6. **Prototype-novelty ensemble** (`PrototypeNoveltyEnsemble`, weight `5`):
   weighted average of two causal fuzzy-ART memory channels. Scale A
   (`step=8`, `window=8`, `warmupWindows=100`, `chomp=0.04`, weight 4) and
   scale B (`step=12`, `window=8`, `warmupWindows=120`, `chomp=0.075`, weight
   1). Each scale learns its range during warmup then freezes it, quantizes
   to 80 levels with a running-median dead-band, forms 8-point Haar feature
   windows (16-d), and matches against a complement-coded fuzzy-ART prototype
   memory (activation `featureSim^3 * energySim^2`, adaptive vigilance,
   anomaly masking, `maxCategories=2048`). Output is a sparse confidence in
   `[0, 1]`; legacy single-scale configs/states restore as a one-scale
   ensemble.

Signals are combined as
`score = ramp * (sum(w_i * log1p(z_i)) + w_novelty * novelty)` with
`point=0.2, seasonal=1, diff=0.1, seasonalDiff=0`, no hard cap on z, and a
warmup ramp capped at `min(period, minHistory)`; outputs are:

- `score`: unbounded weighted signal (raw ranking metric).
- `grade = 1 - exp(-score)`: bounded severity used by adaptive thresholding.
- **`percentile`**: causal average percentile rank of `score` over the last
  `calibrationWindow` (default 8192) samples, with a bounded-grade tie-break
  inside a percentile bucket (`rank * (1 - eps) + grade * eps`,
  `eps = 1/(2*(W+1))`), returned as `DetectionResult.percentile` and
  `AnalyzedPoint.scorePercentile`.

### 3.1 Key empirical findings

1. **Monotone squashing cannot fix NAB.** Raw score, grade, global rank and
   normal-CDF transforms all produced 1.67-2.89 Standard because NAB sweeps one
   global threshold and these transforms preserve the global ordering. The
   extreme tail was dominated by isolated natural spikes in bursty series.
2. **Causal per-series percentile calibration fixes cross-series
   comparability** (2.89 -> 54.39 Standard, 59.62 Low FN). Window length
   matters; see the calibration table in `docs/BENCHMARK.md`.
3. **Ties at the top matter.** `rank(pct=True)` assigns 1.0 to every new
   window maximum; adding a bounded-grade tie-break recovered AP
   (0.1543 -> 0.1592) and slightly improved NAB standard (54.34 -> 54.39).
4. **Sustained/residual signals help, but persistence smoothing hurts.**
   EMA smoothing before ranking dropped NAB to 16-43 because it blurs sharp
   onsets; the dual residual window achieves persistence without smearing.
5. **NAB windows are padded**: injected events often start near the middle of
   the labeled window, so "late-looking" detections at relative position 0.5
   are structurally expected rather than a latency bug.
6. **Context channels are a clean win**: adding `windowMeanZ`/`shapeZ` lifted
   NAB from 54.39 / 47.05 / 59.62 to 58.65 / 51.60 / 62.99 while raw AP rose
   0.2113 -> 0.2201 and calibrated AP 0.1592 -> 0.1632.
7. **Weekly residual channel was falsified and reverted**: weight 0.5 produced
   57.67 / 49.27 / 63.54 with tp=285, fp=235 versus 58.65 / 51.60 / 62.99 with
   fp=157; it triggered false positives on bursty series (grok, rogue agent
   key up/down, ambient machine temperature) and was removed entirely.
8. **ARTime gap is mostly non-causal normalization plus fuzzy-ART memory.**
   Reading `ARTime.jl` / `AdaptiveResonanceCompact.jl` showed full-series
   min/max normalization (`dmin`/`dmax`) at detector construction, i.e.
   lookahead, and a DVFA prototype memory with adaptive vigilance. Our Python
   port scores ~67.3 with lookahead normalization; the strictly causal
   warmup-range single-scale variant moved NAB from 58.65 to
   **64.65 / 54.98 / 70.56** (+6.00 Standard, +3.38 Low FP, +7.57 Low FN;
   raw AP 0.2198, calibrated AP 0.1625). A two-scale fuzzy-ART ensemble
   (step 8/12, chomp 0.04/0.075, weights 4:1, detector weight 5) then reached
   **67.16 / 60.25 / 71.72** (+2.51 Standard, +5.27 Low FP, +1.16 Low FN),
   raising raw AP to 0.2206 and calibrated AP to 0.1758. The TS channel and
   ensemble match the Python reference bit-exactly (max abs diff 0.0 over all
   58 series).
9. **Other channels screened offline and rejected**: temporal smoothing and
   aggregation (all degraded), shape kNN novelty (best 59.04 offline),
   multi-scale shape prototypes (59.02), CUSUM level-shift (59.43 vs 58.71
   offline baseline) — single-feature gains too small for added parameter
   surface.
10. **Average speed** is ~0.17 ms/point on NAB including all channels and the
    8192-sample calibration window (61.7 s for 365,558 points).

## 4. Quantified gaps to SOTA and replication plan

| Capability / metric | Current | SOTA reference | Gap | Competitor to study | Concrete replication plan (with acceptance gate) |
|---------------------|---------|----------------|-----|---------------------|--------------------------------------------------|
| NAB Standard | 67.16 | ARTime 74.9 (Numenta HTM 70.5, CAD OSE 69.9) | -7.74 (-10.3%) | ARTime (fuzzy ART), CAD OSE | **P0**: add causal AR(p) residual + EVT/SPOT tail threshold + collective evidence window; gate: NAB Standard >= 70 with no AP regression; ARTime's remaining advantage is partly non-causal min/max normalization. |
| NAB Low FP | 60.25 | CAD OSE 67.0 (ARTime 65.1) | -6.75 (-10.1%) | CAD OSE | **P0**: collective-window aggregation + extreme-value tail trimming on percentile; gate: Low FP >= 64 while Standard >= 67.16. |
| NAB Low FN | 71.72 | ARTime 80.4 (Numenta HTM 75.2) | -8.68 (-10.8%) | ARTime | **P0**: causal AR residual + masking schedule tuning; gate: Low FN >= 76 while Low FP >= 60.25. |
| Within-series AP (raw score) | 0.2206 | RCF 0.2099 (we lead) | +0.0107 | RCF / Numenta | **P1**: keep raw AP >= 0.215 across all fusion changes; gate: no regression beyond 0.005. |
| Within-series AP (calibrated percentile) | 0.1758 | RCF 0.2099 (raw) | -0.0341 | CAD OSE / Relative Entropy | **P1**: hybrid calibration preserving magnitude (tail index + percentile blend); gate: percentile AP >= 0.20 and NAB >= 67.16. |
| Range metrics (RF1 / VUS-PR) | RF1 0.2630 (raw), VUS-PR not measured | TSB-AD leaders (PaAno 0.53 VUS-PR; LEAP 0.6194 TSB-AD-U / 0.5179 M), TSB-UAD toolkit | unknown | TSB-AD / TSB-UAD / VUS | **P1**: port harness to TSB-AD-U (1070 series), implement official VUS-PR; gate: report full table, no silent subsetting. |
| Multivariate detection | RRCF + per-dimension robust max/mean, no public benchmark | OmniAnomaly / USAD / TranAD / TimesNet on SMD/SMAP-MSL | unknown | TSB-AD-M, OmniAnomaly | **P2**: SMD + SMAP/MSL harness, per-dimension percentile fusion; gate: F1 and VUS-PR reported on all entities, latency < 2 ms/point. |
| Attribution | Leave-one-out Shapley (deterministic) | Kernel SHAP / Deep SHAP | unquantified | SHAP literature | **P2**: synthetic ground-truth attribution benchmark (known causal dimensions); gate: rank correlation >= 0.9 on synthetic, Shapley axioms tests stay green. |
| Forecasting | AutoETS/AutoARIMA/Theta/Croston fallback + TimesFM 2.x Node/Web | Chronos / MOMENT / TimesFM fine-tuned | unquantified | TimesFM 2.x, Chronos | **P2**: rolling-origin backtest with MASE/CRPS on NAB/TSB series; gate: fallback chain never fails on >=2 points, interval coverage within nominal +-5%. |
| Scale / performance | ~0.17 ms/point (detection only) | embedded libraries ~sub-ms | on target | — | Keep gate: < 1 ms/point univariate on CI benchmark. |

## 5. Next-step roadmap (ordered by leverage)

1. **P0 — Signal quality (next gate: Standard >= 70, Low FP >= 64, Low FN >= 76).**
   - Achieved in the current iteration: multi-scale prototype-novelty
     ensemble brought NAB to 67.16 / 60.25 / 71.72 (Standard >= 60 and
     Low FP >= 60 gates passed; Low FN 71.72 vs >= 74 stretch gate).
     Remaining P0 work: robust AR(p)/Holt residual channel, EVT/SPOT-style
     tail thresholding on `percentile`, and a collective evidence window to
     close CAD OSE's Low FP lead and ARTime's Standard/Low FN lead.
   - Validate on synthetic injections (level shift, ramp, seasonal phase
     change, collective spikes) and NAB simultaneously; reject any channel
     that fails the raw-AP regression gate (weekly residual is the reference
     rejected case).
   - Acceptance: NAB Standard >= 70, Low FP >= 64, raw AP >= 0.215, core
     coverage >= 95% per dimension, all tests green.
2. **P1 — Benchmark breadth.**
   - Implement TSB-AD-U evaluation (`benchmarks/tsb-ad/`) with the official VUS
     / VUS-PR implementation; add a `docs/BENCHMARK.md` table.
   - Add percentile calibration experiment that preserves within-series AP
     (tail-index tie-break / hybrid rank-z).
3. **P2 — Multivariate and foundation-model channels.**
   - SMD + SMAP/MSL harness, compare RRCF+robust vs lightweight streaming
     autoencoder; keep only if VUS-PR/F1 improves.
   - TimesFM interval-breach residual channel in `ForecastGuidedCalibrator`.

## 6. References

- Ahmad, Lavin, Purdy, Agha. *Unsupervised real-time anomaly detection for
  streaming data.* Neurocomputing, 2017.
- Paparrizos, Boniol, Palpanas, Tsay, Elmore, Franklin. *Volume Under the
  Surface: A New Accuracy Evaluation Measure for Time-Series Anomaly
  Detection.* PVLDB 2022.
- Paparrizos et al. *TSB-UAD: An End-to-End Benchmark Suite for Univariate
  Time-Series Anomaly Detection.* PVLDB 2022.
- Liu, Paparrizos. *The Elephant in the Room: Towards a Reliable Time-Series
  Anomaly Detection Benchmark.* NeurIPS 2024 D&B.
- Guha, Mishra, Roy, Schrijvers. *Robust Random Cut Forest Based Anomaly
  Detection on Streams.* ICML 2016.
- Hundman et al. *Detecting Spacecraft Anomalies Using LSTMs and
  Nonparametric Dynamic Thresholding.* KDD 2018.
- Su et al. *Robust Anomaly Detection for Multivariate Time Series through
  Stochastic Recurrent Neural Network.* KDD 2019.
- Xu et al. *Anomaly Transformer: Time Series Anomaly Detection with
  Association Discrepancy.* ICLR 2022.
- Yang et al. *DCdetector: Dual Attention Contrastive Representation Learning
  for Time Series Anomaly Detection.* KDD 2023.
- Tuli et al. *TranAD: Deep Transformer Networks for Anomaly Detection in
  Multivariate Time Series Data.* VLDB 2022.
- Audibert et al. *USAD: UnSupervised Anomaly Detection on Multivariate Time
  Series.* KDD 2020.
- Wu et al. *TimesNet: Temporal 2D-Variation Modeling for General Time Series
  Analysis.* ICLR 2023.
- Das et al. *A Decoder-Only Foundation Model for Time-Series Forecasting*
  (TimesFM). ICML 2024.
- Ansari et al. *Chronos: Learning the Language of Time Series.* 2024.
- Goswami et al. *MOMENT: A Family of Open Time-series Foundation Models.*
  ICML 2024.
- Lai et al. *Revisiting Time Series Outlier Detection: Definitions and
  Benchmarks.* NeurIPS 2021.
- Wu, Keogh. *Current Time Series Anomaly Detection Benchmarks are Flawed and
  are Creating a False Sense of Security.* ICDM 2021.
- Carpenter, Grossberg, Rosen. *Fuzzy ART: Fast Stable Learning and
  Categorization of Analog Patterns by an Adaptive Resonance System.* Neural
  Networks, 1991.
- ARTime reference implementation (Julia): markNZed/ARTimeNAB.jl
  (`ARTime.jl`, `AdaptiveResonanceCompact.jl`), inspected for the causal
  prototype-novelty replication.
