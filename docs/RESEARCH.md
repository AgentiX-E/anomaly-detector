# Research Background, Competitive Landscape and SOTA Roadmap

This document records the literature review, competitor source analysis,
benchmark landscape, empirical findings from the NAB campaign, quantified
gaps to the state of the art, and a concrete replication plan for every
non-SOTA capability.

## 1. Benchmark landscape

### 1.1 Authoritative datasets and measures

| Benchmark | Paper / source | Scale | Measure | Why it matters | Status for us |
|-----------|----------------|-------|---------|----------------|---------------|
| **NAB** | Ahmad et al., *Unsupervised real-time anomaly detection for streaming data*, Neurocomputing 2017 ([repo](https://github.com/numenta/NAB)) | 58 series, 365,558 points, 120 labeled anomalies (116 windows), 15% probation | Cost-matrix reward with window-position sigmoid; normalized 0-100 | Streaming, reward-based, penalizes both FP and FN, rewards early detection | **Implemented & measured** (54.39 / 47.05 / 59.62) |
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
| **ARTime** | [markNZed/ARTimeNAB.jl](https://github.com/markNZed/ARTimeNAB.jl) | Autoregressive forecasting residual + threshold optimization (Julia) | #1 published: 74.9 / 65.1 / 80.4 | Forecasting latency, threshold tuning, no multivariate | Add a causal **robust AR(p) residual channel** next to the seasonal-naive residual; residual z enters the same rank-calibrated fusion. Acceptance: beat 54.39 on NAB without hurting AP. |
| **Numenta HTM** | [numenta/nupic](https://github.com/numenta/nupic) / NAB `numenta` detector | Online spatial pooler + temporal memory predicting next bits; likelihood-based anomaly score | 70.5-69.7 Standard; best-in-class on contextual patterns | Heavy runtime, many hyperparameters, Python/C++ stack | Study **sequence prediction residue**: use a lightweight online predictor (AR + seasonal) rather than a full HTM; evaluate a multi-step prediction-error signal in the robust detector. |
| **CAD OSE** | [smirmik/CAD](https://github.com/smirmik/CAD) | Contextual Anomaly Detection using Extreme Value Theory (EVT) threshold + collective anomaly windows | 69.9 / 67.0 / 73.2; best Low FP of the leaderboard | Requires offline distribution fit; sensitivity to window length | Add **EVT/SPOT-style tail thresholding** on the calibrated percentile and a collective-window aggregation of consecutive evidence (replication target: close Low FP gap 47.05 -> >= 60). |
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

`RobustResidualDetector` combines four causal signals:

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

Signals are combined with fixed weights (`point=0.2, seasonal=1, diff=0.1,
seasonalDiff=0`), squashed by `log1p(z)` without a hard cap, multiplied by a
warmup ramp, and exposed as:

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
6. **Average speed** is 0.15 ms/point on NAB including the 8192-sample
   calibration window.

## 4. Quantified gaps to SOTA and replication plan

| Capability / metric | Current | SOTA reference | Gap | Competitor to study | Concrete replication plan (with acceptance gate) |
|---------------------|---------|----------------|-----|---------------------|--------------------------------------------------|
| NAB Standard | 54.39 | ARTime 74.9 (Numenta HTM 70.5, CAD OSE 69.9) | -20.5 (-27.4%) | ARTime, CAD OSE | **P0**: add robust AR residual channel + EVT tail threshold; gate: NAB Standard >= 60 with no AP regression on the 52-series suite, deterministic unit tests. |
| NAB Low FP | 47.05 | CAD OSE 67.0 (ARTime 65.1) | -19.95 | CAD OSE | **P0**: window-aggregated evidence + extreme-value threshold on percentile; gate: Low FP >= 55 while Standard >= 54.39. |
| NAB Low FN | 59.62 | ARTime 80.4 (Numenta HTM 75.2) | -20.78 | ARTime | **P0**: AR residual + lower threshold sensitivity in low-FN profile; gate: Low FN >= 65. |
| Within-series AP (raw score) | 0.2113 | RCF 0.2099 (we lead slightly) | +0.0014 | RCF / Numenta | **P1**: multivariate-aware scoring; gate: no drop below 0.20 after fusion changes. |
| Within-series AP (calibrated percentile) | 0.1592 | RCF 0.2099 (raw) | -0.0507 | CAD OSE / Relative Entropy | **P1**: calibrate without discarding magnitude information (e.g., tail index + percentile blend); gate: percentile AP >= 0.20 and NAB >= 54.39. |
| Range metrics (RF1 / VUS-PR) | RF1 0.2556 (raw), VUS-PR not measured | TSB-AD leaders, TSB-UAD toolkit | unknown | TSB-AD / TSB-UAD | **P1**: port `benchmarks/nab` to TSB-AD-U (1070 series), implement VUS-PR; gate: report full table, no silent subsetting. |
| Multivariate detection | RRCF + per-dimension robust max/mean, no public benchmark | OmniAnomaly / USAD / TranAD / TimesNet on SMD/SMAP-MSL | unknown | TSB-AD-M, OmniAnomaly | **P2**: SMD + SMAP/MSL harness, per-dimension percentile fusion; gate: F1 and VUS-PR reported on all entities, streaming latency < 2 ms/point. |
| Attribution | Leave-one-out Shapley (deterministic) | Kernel SHAP / Deep SHAP | unquantified | SHAP literature | **P2**: synthetic ground-truth attribution benchmark (known causal dimensions); gate: rank correlation >= 0.9 on synthetic, Shapley axioms tests stay green. |
| Forecasting | AutoETS/AutoARIMA/Theta/Croston fallback + TimesFM 2.x Node/Web | Chronos / MOMENT / TimesFM fine-tuned | unquantified | TimesFM 2.x, Chronos | **P2**: rolling-origin backtest with MASE/CRPS on NAB/TSB series; gate: fallback chain never fails on >=2 points, interval coverage within nominal +-5%. |
| Scale / performance | 0.15 ms/point (detection only) | embedded libraries ~sub-ms | on target | — | Keep gate: < 1 ms/point univariate on CI benchmark. |

## 5. Next-step roadmap (ordered by leverage)

1. **P0 — Signal quality (target NAB >= 60 Standard).**
   - Add a robust exponential/Holt trend predictor residual and a causal
     AR(p) residual to `RobustResidualDetector`; validate on synthetic
     injections (level shift, ramp, seasonal phase change, collective spikes)
     and NAB simultaneously.
   - Add EVT/SPOT-style tail thresholding on `percentile` plus a collective
     evidence window (max/mean over k consecutive anomalies) in the detector
     output layer; mirror CAD OSE's Low FP strength.
   - Acceptance: NAB Standard >= 60, Low FP >= 55, core coverage >= 95% per
     dimension, all existing tests pass.
2. **P1 — Benchmark breadth.**
   - Implement TSB-AD-U evaluation (`benchmarks/tsb-ad/`) with VUS-PR using the
     official TSB-AD package; add `docs/BENCHMARK.md` table.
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
