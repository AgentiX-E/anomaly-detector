# Architecture

## Pipeline

```
DataPoint + Context
  │
  ├──→ IDetector ──→ DetectionResult
  │        ├─ RRCF (trcf-ts) + RobustResidualDetector (causal robust signals)
  │        ├─ Causal percentile calibration (score -> percentile [0,1])
  │        ├─ Attribution (leave-one-out Shapley)
  │        └─ Drift (ADWIN / KSWIN)
  │
  ├──→ IForecaster ──→ ForecastResult { predicted, q10, q90, modelName }
  │        ├─ Node: anofox WASM + optional timesfm-node 3.x (TimesFM 2.5 / Chronos-2 / Chronos-3)
  │        └─ Browser: browser anofox WASM + optional timesfm-web 3.x
  │
  └──→ ICalibrator ──→ AnalyzedPoint
           ├─ ForecastGuided | AnomalyGuided | JointConfidence
           └─ fields: score, grade, scorePercentile, jointConfidence, residual, ...
```

All three components are DI tokens — replaceable via `createDetector(config)`.

## Runtime Detection

`createDetector()` auto-detects the runtime and selects the correct forecaster:
- **Browser** → `BrowserAnofoxForecaster` — fetches WASM via
  `import('@sipemu/anofox-forecast')` + `init()`; injectable `loadModule`.
  Vite consumers must set `optimizeDeps.exclude: ['@sipemu/anofox-forecast']`
  so the wasm-bindgen `new URL(..., import.meta.url)` resolves to the real
  binary; initialization failures are wrapped with this guidance.
- **Node.js** → `AnofoxForecaster` — loads WASM via `createRequire()` +
  `readFile()`; injectable `loadModule`. Node built-ins are loaded lazily
  inside `getWasmModule()` (dynamic `node:module` / `node:fs/promises`
  imports) so importing the shared `forecast` entry in a browser bundle never
  evaluates Node-only code; invoking it in a browser rejects with an
  actionable error pointing to `BrowserAnofoxForecaster`. CJS builds enable
  tsup `shims` so `import.meta.url` is rewritten instead of failing at
  require time.

Detection, calibration, and utilities are pure JS with zero platform
dependencies — tested in real Chromium.

## Modules

```
core/src/
├── detect/
│   ├── robust.ts          RobustResidualDetector (point/seasonal/diff z,
│   │                      dual residual windows, percentile calibration)
│   ├── rolling-window.ts  RollingWindow (exact order statistics)
│   ├── context.ts         ContextChannels (window-mean z, shape novelty, trend z)
│   ├── neighbor.ts        ShapeNeighborChannel (causal subsequence KNN)
│   ├── subspace.ts        SubspaceResidualChannel (causal window-subspace residual)
│   ├── knn.ts             MultiScaleKnnChannel (causal multi-scale subsequence kNN)
│   ├── poly.ts            PolynomialResidualChannel (causal local polynomial residual)
│   ├── regime.ts          AnchoredRegimeChannel (frozen warmup window-mean anchor)
│   ├── dispersion.ts      DispersionShiftChannel (anchored one-sided log-dispersion collapse + raw recent std)
│   ├── envelope.ts        MultivariateEnvelopeChannel (causal warmup envelope, activity-gated fusion + detrended fused-score percentile rank)
│   ├── surge.ts           MultivariateSurgeChannel (causal multivariate dispersion/CUSUM surge evidence)
│   ├── pooled-window-stats-knn.ts PooledWindowStatsKnnChannel (causal pooled-window-statistics kNN novelty evidence)
│   ├── anchored-window-stats-knn.ts AnchoredWindowStatsKnnChannel (causal anchored-window-statistics kNN novelty evidence)
│   ├── multivariate-fusion.ts Multivariate dimension-score fusion (configurable max/mean weight)
│   ├── reliability.ts     DimensionReliability (causal per-dimension binary-chatter weighting)
│   ├── period.ts          AutoPeriodEstimator (causal ACF period inference)
│   ├── novelty.ts         PrototypeNoveltyEnsemble (multi-scale causal fuzzy-ART)
│   ├── window-stats-knn.ts WindowStatsKnnChannel (causal window-statistics kNN)
│   ├── ar.ts              ArResidualChannel (causal RLS AR residual + predictability)
│   ├── trcf-detector.ts   RRCF + robust fusion + attribution + drift wiring
│   ├── attribution.ts     DimensionAttributor (leave-one-out Shapley + optional direct evidence)
│   └── drift.ts           ADWIN + KSWIN detectors
├── forecast/
│   ├── anofox-adapter.ts  Node WASM adapter + fallback chain
│   ├── browser-adapter.ts Browser WASM adapter + loadModule DI
│   ├── predict.ts         predictWithFallback()
│   ├── validation.ts      validateForecastInput / normalizeForecastArray
│   └── auto-select.ts     AutoModelSelector
├── calibrate/
│   ├── forecast-guided.ts Forecast residual + interval-breach fusion
│   ├── anomaly-guided.ts  Contamination-window detection
│   └── joint.ts           Weighted joint confidence + hit-rate tracker
├── visualize/             Framework-agnostic ChartData + SparklineData
├── utils/                 classifyByLevels() + suppressFlapping()
├── engine.ts              createDetector() factory — DI wiring, AbortSignal,
│                          hooks, warmup, versioned state
└── types.ts               All interfaces (IDetector, IForecaster, ICalibrator,
                           IAnomalyDetector, DetectionResult, AnalyzedPoint)
```

## Detection signals and scoring

1. **RRCF** (`@beshu-tech/trcf-ts`) — multivariate correlation detection and
   raw baseline score.
2. **RobustResidualDetector** — causal, distribution-free statistics:
   - point deviation: `|x - median| / (IQR / 1.349)` over exact order statistics;
   - seasonal residual: same-phase median over previous cycles with period
     inferred online from timestamp deltas (24h, 7d, 1h candidates); when no
     timestamp cycle exists, a causal autocorrelation estimator
     (`AutoPeriodEstimator`, default `history=1024`, `updateInterval=256`,
     `maxLag=128`, peak `threshold=0.9`; autocorrelation-inferred period
     evidence is weighted by `trustWeight=0.3` in the seasonal channel while
     explicit or timestamp-derived periods keep full weight) discovers the dominant repeating lag
     from past values only and backfills phases from already-observed history;
     fast and 8x-subsampled long residual windows combined by `max`;
   - difference deviation: robust z of first differences;
   - optional time-aligned seasonal phase stepping (`timeAligned`);
   - **context channels** (`ContextChannels`): `windowMeanZ` (robust z of the
     K=8 recent-window mean), `shapeZ` (8-step downsampled, 16-length
     normalized window plus Haar detail novelty against running moments), and
     `trendZ` (robust z of the residual from least-squares extrapolation of
     the trailing 64 samples, scaled against the last 512 residuals);
     weights `0.1`, `0.2` and `0.05`;
   - **subsequence-neighbour channel** (`ShapeNeighborChannel`): every
     `stride=4` samples a z-normalised window of length 64 is compared with
     up to 256 causal prototypes stored in a flat ring buffer; emits the
     nearest-neighbour Euclidean distance (weight `0.4`);
   - **window-subspace residual channel** (`SubspaceResidualChannel`): every
     8 samples a causally normalised 128-length window is embedded; the
     dominant 8 eigenvectors of the rolling 512-embedding covariance are
     refreshed every 128 embeddings (Householder tridiagonalisation + implicit
     QL), and the residual energy outside that subspace is robustly
     standardised against the past 512 residuals; detector weight `0.01`
     applied to `log1p(max(0, z - 1))`;
   - **prototype-novelty ensemble** (`PrototypeNoveltyEnsemble`): weighted
     average of two causal fuzzy-ART memories (scale A `step=8`,
     `warmupWindows=100`, `chomp=0.04`, weight 4; scale B `step=12`,
     `warmupWindows=120`, `chomp=0.075`, weight 1). Each scale decimates the
     stream, normalizes by its warmup-learned range, quantizes with a
     running-median dead-band, encodes 8-point Haar windows, and matches a
     complement-coded fuzzy-ART prototype memory with adaptive vigilance;
     emits sparse confidence in `[0, 1]`; detector weight `5`; bare
     single-scale configs/states are wrapped for backward compatibility;
   - **capped collective view** (`cappedView` config): keeps the linear
     `log1p` scoring view intact and computes a second view that clips
     standard channel evidence at `cap=8` (the NAB plateau and TSB knee of
     the cap sweep), multiplies the collective
     `windowMean`/`subspace` contributions by `windowMeanScale=5` /
     `subspaceScale=20`, and takes over only when it exceeds
     `linearTotal` by `margin=0.3`:
     `baseTotal = max(linearTotal, cappedTotal - margin * linearTotal)`;
   - **multi-scale subsequence kNN channel** (`MultiScaleKnnChannel`): five
     causal window scales (window length / stride / library size:
     `64/4/512`, `128/4/256`, `256/8/256`, `32/4/512`, `512/16/256`)
     normalise each sampled window to zero mean and unit population standard
     deviation, compare it with the recent `librarySize` normalised windows
     (strict FIFO ring; the current window is inserted after measuring; the
     distance is held between samples), and average
     `min(log1p(distance), distanceCap=2.2)` across scales; state keeps only
     the raw tail needed to rebuild every library deterministically;
   - **gated kNN novelty view** (`knnView` config): promotes the kNN distance
     only when it clears a relative margin over the current score:
     `knnTotal = max(baseTotal, (1 - margin) * baseTotal + scale * knnScore)`,
     defaults `knnView={scale:0.82, margin:0.52}`;
   - **local polynomial residual channel** (`PolynomialResidualChannel`): the
     trailing `windowLength=64` samples (including the current one) are
     fitted by least squares with a `degree=2` polynomial in scaled positions
     `s_j = (j - 63) / 64` in `[-1, 0]`; the residual from the fitted endpoint
     value at `s = 0` is robustly standardised against the previous 512
     residuals (median centre, IQR/1.349 with 10-90 fallback and `1e-9`
     floor, clamp `1e6`, zero before `minHistory=32`);
   - **gated polynomial residual view** (`polyView` config): promotes the
     clipped log polynomial residual only when it clears a relative margin:
     `polySignal = min(log1p(polyZ), clip)`,
     `gatedTotal = max(knnTotal, (1 - margin) * knnTotal + scale * polySignal)`,
     defaults `poly={windowLength:64, degree:2, scaleWindow:512, minHistory:32}`
     and `polyView={scale:0.5, margin:0.5, clip:4}`; `polyView.scale=0`
     disables the view completely;
   - **anchored regime-shift channel** (`AnchoredRegimeChannel`): freezes a
     baseline anchor `center = median(mu_warmup)` and
     `scale = 1.4826 * MAD(mu_warmup)` (fallbacks: IQR/1.349, population
     standard deviation, 1.0) from the trailing `windowLength=64` means over
     the first `warmupSize=1024` samples, then emits
     `min(|mu_t - center| / scale, 1e6)` for every subsequent trailing window
     mean (zero before the anchor freezes, or when fewer than 8 warmup means
     exist; non-finite inputs hold `lastZ`). A deterministic provisional
     anchor frozen at half warmup (`floor(warmupSize / 2)`, enabled when at
     least 8 early means exist) covers early-onset shifts before the full
     anchor is available; its scale is inflated by
     `sqrt(warmupSize / earlyWarmupSize)` and rebuilt from the retained
     `warmupMeans` on `setState`. Normalising by the warmup window-mean
     dispersion instead of the point MAD keeps periodic baselines quiet while
     preserving sustained level shifts that adaptive rolling baselines absorb;
   - **gated regime-shift view** (`regimeView` config): promotes the clipped
     log anchored z only when it clears a relative margin:
     `regimeSignal = min(log1p(regimeZ), clip)`,
     `regimeTotal = max(gatedTotal, (1 - margin) * gatedTotal + scale *
     regimeSignal)`, `score = ramp * regimeTotal`, defaults
     `regime={warmupSize:1024, windowLength:64}` and
     `regimeView={scale:0.6, margin:0.35, clip:5}`; `regimeView.scale=0`
     disables the view completely;
   - **sustained evidence envelope** (`sustainView` config): applied to the
     ramped final score as
     `score = max(raw, mean(raw[t-23..t]))` with `window=24`, lifting
     sustained moderately elevated evidence and its neighbors while keeping
     instantaneous onset peaks unchanged; one bounded ring of at most
     `window` scalars is serialized; `window=1` disables the envelope exactly;
   - **corroborated sparse-novelty promotion view** (`noveltyView` config):
     a bounded causal rolling window (`noveltyWindow`, capacity
     `calibrationWindow=8192`) ranks clamped sparse prototype novelty in
     `[0, 1]`; its tie-broken percentile replaces the base calibrated
     `percentile` only when `percentile >= minPercentile` (default `0.8`),
     `windowMeanZ > minWindowMeanZ` (default `4`) and the novelty percentile
     is strictly higher. `score` is never modified; the novelty window
     round-trips in state and legacy snapshots restore empty;
   - **causal window-statistics kNN channel** (`WindowStatsKnnChannel`):
     six dyadic raw-window scales (`16/1`, `32/2`, `64/4`, `128/8`,
     `256/16`, `512/32`; window length / stride), `librarySize=128`,
     `neighbors=3`, `distanceWindow=1024`, `minHistory=16`. Each sampled
     window is summarised by `[std, range, max, min, mean]`, standardised by
     causal Welford running mean/variance, compared with a bounded FIFO
     library via the mean squared Euclidean distance to the `neighbors`
     closest summaries, and robustly z-scored against the causal history of
     previous distances (clamped to `[0,1e6]`). The channel emits the
     maximum per-scale z-score (`statsKnnScore`); scoring happens before
     insert, so no future window ever affects a score;
   - **window-statistics calibrated-percentile promotion view**
     (`statsKnnView` config): a second bounded causal order-statistic window
     (`statsWindow`, capacity `calibrationWindow=8192`) ranks clamped
     `statsKnnScore` with the same average-rank tie-break; the base
     `percentile` is replaced by `statsPercentile` only when
     `statsPercentile > percentile` and either
     `percentile >= highTailPercentile` (default `0.995`) or
     (`percentile >= minPercentile` (0.8),
     `statsPercentile >= minStatsPercentile` (0.9) and
     `windowMeanZ > minWindowMeanZ` (4)). `score` is never modified;
   - **causal RLS AR residual channel** (`ArResidualChannel`): predicts the
     first difference from its previous `order=8` differences plus intercept
     with recursive least squares (`forgettingFactor=0.999`,
     `ridge=0.01`); the residual is robustly z-scored against a causal
     `scaleWindow=512` residual window (`minHistory=32`, clamp `[0,1e6]`) and
     a past-only predictability ratio
     `quality = clamp(1 - var(residual)/var(target), 0, 1)` is computed from a
     separate 512-sample target/residual window (`arZ`, `arQuality`);
   - **predictability-gated AR residual view** (`arView` config): applied to
     the sustained final score as
     `score = max(sustained, (1 - margin * quality) * sustained + scale *
     quality * min(log1p(arZ), clip))` with defaults
     `arView={margin:0.4, scale:0.5, clip:4}`; `quality=0` leaves the score
     unchanged and `quality=1` matches the relative-margin view family, so
     the raw continuous score (and its calibrated percentile) changes only
     when the series has predictable local dynamics;
   - **anchored dispersion-collapse channel** (`DispersionShiftChannel`):
     tracks the trailing population standard deviation over `windowLength=32`
     observations in log space
     (`log(sqrt(max(0, mean(x^2) - mean(x)^2)) + 1e-12)`) and standardises
     its downward collapse against a frozen warmup anchor over
     `warmupSize=1024` samples (`center = median`, `scale = 1.4826 * MAD`
     with `IQR / 1.349` and population-std fallbacks, floor `0.05`), plus a
     provisional half-warmup anchor at `floor(warmupSize / 2) = 512` with
     scale inflated by `sqrt(warmupSize / earlyWarmup) = sqrt(2)`. It emits
     only one-sided collapse evidence
     `dispersionZ = clamp(max(0, (center - logStd) / scale - minDeviation), 0, 1e6)`
     with defaults `dispersion={warmupSize:1024, windowLength:32,
     minDeviation:1.7}` and `weights.dispersion=0.2`, entering both the linear
     score and the capped collective view; non-finite inputs hold `lastZ`;
     the ring, warmup log-dispersions, anchors and held value are bounded and
     serialisable; importantly, adaptive rolling scales absorb a sustained
     constant plateau, while the frozen anchor keeps the dispersion deficit
     visible for the whole sustained event;
   - **per-dimension reliability weighting** (`DimensionReliability`,
     multivariate path only): each dimension's fused contribution is scaled by
     a causal weight in `(0, 1]`. A channel that has shown three or more
     distinct values is continuous and keeps weight `1`; a binary channel
     (at most two distinct values) keeps weight `1 / (1 + rate / 0.0005)`
     where `rate` is the fraction of observed transitions that changed state.
     Quiet/constant flags keep most of their weight, while routine
     high-frequency indicator chatter is smoothly suppressed so a single flip
     cannot dominate `max` fusion; the weighted score sets the `max`/`mean`
     terms (combined by `MultivariateFusionConfig.maxWeight=0.35` max plus
     `0.65` mean via `fuseMultivariateBaseScore`, configurable through
     `detector.trcf.fusion`) and the fused `grade` (`gradeFromScore(weightedScore)`), while the
     raw dimension percentile remains untouched (`reliabilityStates` is
     serialised per dimension and restored defensively); non-finite inputs do
     not advance state;
   - **multivariate warmup-envelope channel** (`MultivariateEnvelopeChannel`,
     multivariate path only): learns per-dimension `quantile=0.01` lower/upper
     envelopes and `1/IQR` span from the first `warmupSize=4096` rows,
     tracks a causal per-dimension exceedance-rate EWMA (`rateAlpha=1e-5`,
     `rateScale=0.05`) and provisional activity over `[calibrationSplit=8192,
     calibrationSize=16384)`, and after calibration emits per-row maximum
     `min(excess / IQR, maxExcess=10) * exp(-rate / rateScale)` smoothed by a
     `smoothing=16` trailing mean. A cumulative activity estimate (prior
     `activityPrior=4096`, evidence threshold `activityThreshold=0.01`)
     produces `gate = 1 / (1 + (activity / activityFloor)^activityPower)`
     (`activityFloor=0.02`, `activityPower=2`); base and envelope scores are
     z-standardised with causal Welford statistics (`scaleFloor=1e-3`) and
     fused as `fused = baseMean + baseScale * (baseZ + gate * (envZ - baseZ))`.
     Before `calibrationSize` the base score is returned unchanged. Bounded
     state: a `warmupSize * dimensions` Float64 buffer until freeze, then
     `5 * dimensions + smoothing` scalars plus running moments, all fully
     serialisable as `envelopeState`; the univariate path is untouched. The
     channel also keeps a bounded `percentileWindow=65536` trailing
     `RollingWindow` of fused scores and returns a causal percentile
     `rank * (1 - w) + grade * w` with `w = percentileGradeWeight` (default
     `0.985` since iteration 33; `0.65` in iterations 31-32; `0.6` in iterations 27-30; `0.5` at introduction) and
     `grade = 1 - exp(-score)`) through `updateWithPercentile`,
     replacing the per-dimension maximum percentile; the window serialises as
     `percentileValues` and is restored defensively. Since iteration 32 the
     returned continuous score carries a causal percentile readout gain
     `score * (1 + percentileScoreGain * readoutPercentile)` with
     `percentileScoreGain=1` and a fixed `0.5` rank/grade blend weight for
     `readoutPercentile`; the gain is applied only to the returned value, never
     to the sustain/centring/percentile rings, and because the fixed weight
     does not follow `percentileGradeWeight` the public score stays
     independent of the reported percentile weight (setting the gain to 0
     restores the pre-gain score bit-for-bit). The fused score is
     mean-centred over a trailing `percentileDetrendWindow=8192` ring
     (`scoreMeanRing`/`scoreMeanSum`) before the percentile rank, while the
     saturating `grade = 1 - exp(-score)` still uses the raw fused
     score; an additive `surgeEvidence` argument is added to the fused score
     before both the envelope statistics and the percentile window. An
     optional `pooledEvidence` argument is added after the sustained envelope
     with an importance gate `1 - pct` computed from the baseline causal
     percentile of the candidate score via
     `RollingWindow.rankPercentileIncluding` (no mutation of either ring
     before the real push), so the pooled channel only promotes points the
     baseline has not already ranked near the top; that gate uses a fixed
     `0.5` grade weight so reweighting the reported percentile leaves the
     continuous score bit-identical. An optional `anchoredEvidence` argument
     is added after the sustained plateau envelope and the pooled-evidence
     gate, before the detrending/percentile ring, so the anchored channel
     shifts both the score and the calibrated percentile deterministically.
     The fused score is what
     the percentile window ranks. A causal
     sustained-evidence plateau envelope (`sustainWindow=512`,
     `sustainStrength=0.4`) then replaces the emitted score with
     `max(score, sustainStrength * mean)`, where `mean` is the trailing mean
     of the raw pre-promotion scores stored in a bounded `sustainRing`
     (`sustainRing`/`sustainSum` serialised in state; the ring never stores
     promoted values, so the envelope cannot self-reinforce); the promotion
     runs before centring and ranking so the score and percentile are both
     functions of the promoted stream;
   - **causal pooled window-statistics kNN channel**
     (`PooledWindowStatsKnnChannel`, multivariate path only): six dyadic
     windows `{16,32,64,128,256,512}` with strides `{1,2,4,8,16,32}` (each
     scale evaluated sixteen times per window span) summarise every window as
     five cross-channel, cross-time pooled statistics
     `[std, range, max, min, mean]`; a bounded `librarySize=1024` reservoir
     library of past summaries (LCG replacement `state = imul(state, 1664525)
     + 1013904223`) standardises the current summary by the library column
     mean/sd (floor `1e-8`) and computes the mean Euclidean distance to the
     `neighbors=3` closest reference rows (`minLibrary=16`). Each scale's
     `log1p(distance)` stream is causally standardised by expanding Welford
     moments once `standardizeMinHistory=64` evaluations exist (sd floor
     `1e-4`), clipped to `+/-clipZ=12`, those per-scale z-scores are clipped
     to `[evidenceClipLow=0, evidenceClipHigh=8]` and averaged, then scaled
     by `evidenceWeight=0.4`; the current summary is scored before it is
     inserted into the reservoir, so no future observation influences a
     score. State (ring/buffers/library/moments per scale) is bounded and
     fully serialisable;
   - **causal anchored window-statistics kNN channel**
     (`AnchoredWindowStatsKnnChannel`, multivariate path only): six dyadic
     windows `{16,32,64,128,256,512}` with strides `{1,2,4,8,16,32}` compute
     the same pooled `[std, range, max, min, mean]` summary from four
     incremental ring statistics. The first `anchorWindow=1024` samples fill
     a frozen per-scale reference library of at most `librarySize=1024`
     evenly spaced summaries (`minLibrary=8`). After the anchor, the first
     query freezes reference column mean/inverse sd (floor `1e-8`) and
     pre-normalises the library; every query's mean Euclidean distance to the
     `neighbors=3` closest reference rows is `log1p`-transformed and
     causally standardised by expanding post-anchor Welford moments (sd floor
     `1e-4`), clipped to `+/-clipZ=12`, clipped to
     `[evidenceClipLow=0, evidenceClipHigh=8]`, averaged over scales and
     scaled by `evidenceWeight=0.05`. The scalar is added to the fused score
     after the sustained plateau envelope and pooled-evidence gate and before
     the detrending/percentile ring. State is bounded and serialisable;
   - **multivariate surge channel** (`MultivariateSurgeChannel`, multivariate
     path only): a strictly causal, training-free fast channel summed into the
     fused score (`DEFAULT_SURGE_CONFIG`: `dispersionWindow=64`,
     `standardizeWindow=2048`, `standardizeFloor=0.05`, `clip=5`,
     `cusumAllowance=0.25`, `baselineWindow=4096`, `expansionWindow=32`,
     `expansionWarmup=1024`, `expansionMinDeviation=0.5`, weights
     `cusumWeight=0.07`, `excessWeight=0.07`, `expansionWeight=0.175`
     (0.70 of the iteration-22 calibration, iteration 31)). Per
     dimension it keeps four bounded rings and computes numerically stable
     `centeredVariance` relative to the oldest ring value (avoiding
     catastrophic cancellation on flat windows); the 64-window `logStd` is
     z-standardised against a 2048-sample trailing mean/std, clipped to
     `+/-5`, and fed to a one-sided CUSUM `max(0, cusum + z - 0.25)`. A second
     term anchors the 32-window `logStd` against the robust median/MAD anchor
     frozen at `expansionWarmup=1024` samples, contributing positive
     `(logStd - center) / scale - 0.5` only for continuous dimensions (three
     or more distinct values). Writing `x = log1p(max_cusum)` over dimensions
     and `expansion = log1p(max_expansion)`, the emitted evidence is
     `0.1 * x + 0.1 * max(0, x - mean_4096(x)) + 0.25 * expansion`;
   - warmup ramp `min(1, count / (period ? Math.min(period, minHistory) : minHistory))`;
   - `linearTotal = sum(w_i * log1p(z_i)) + sum(w_c * c)` with no hard cap
     (`novelty` is bounded in `[0, 1]`, `neighbor` is a non-negative
     distance passed through `log1p`); the seasonal term weight is
     `w.seasonal * autoPeriod.trustWeight` when the period was inferred only
     by autocorrelation (no timestamp cycle and no explicit
     `seasonalPeriod`), and `w.seasonal` otherwise; gated with the capped view, the kNN
     novelty view, the polynomial residual view and the anchored regime-shift
     view above, then passed through the sustained evidence envelope and the
     predictability-gated AR residual view (with the dispersion channel
     included in both the linear and capped-collective totals); every
     internal channel z-score (`point`, `diff`, `seasonal`, `seasonalDiff`
     and all collective channels) is saturated at `1e6` before scoring so no
     channel can dominate through log-scale overflow; the returned signal
     clamps the same fields identically;
   - `grade = 1 - exp(-score)`;
   - `percentile` = causal average percentile rank over the last
     `calibrationWindow` (default 8192) raw scores, tie-broken with `grade`
     inside same-percentile buckets, always in `[0, 1]`; optionally promoted
     to the causal sparse-novelty percentile under the corroborated
     `noveltyView` gate above, and then to the causal window-statistics
     percentile under the `statsKnnView` gate. After those gates the reported
     percentile is blended once with a power of the saturating main grade:
     `percentile = (1 - w) * percentile + w * pow(grade, exponent)` with
     `w = RobustConfig.percentileGradeWeight` (default `0.02`, validated in
     `[0, 1]`) and `exponent = RobustConfig.percentileGradeExponent` (default
     `0.25`, validated finite and `> 0`); `0` recovers pure rank calibration,
     `exponent = 1` with `w = 1` reports `grade`, and `score` / `grade` are
     unchanged. In the extreme rank tail (`percentile >= 1 -
     percentileTailGateRanks / calibrationWindow`, default 4 top order
     statistics), points strictly above the causal `1 - percentileTailAlpha`
     quantile (default `0.02`) of the past calibration window are blended
     once with a generalized Pareto tail percentile:
     `percentile = (1 - w_tail) * percentile + w_tail * (1 - alpha * exp(-z))`
     where `w_tail = percentileTailWeight` (default `0.05`, validated in
     `[0, 1]`; `0` disables), `z = (score - threshold) / sigma` and the shape
     `xi` (moment fit on prior-window excesses, clipped to `[-0.5, 0.45]`,
     `|xi| < 1e-9` exponential limit) comes from at least 8 excesses;
     `percentileTailGateRanks` is a non-negative integer (default `4`, `0`
     disables the gate). Below that tail the rank plateau is then blended
     towards the saturating grade with a power-law tail-preserving fade:
     `percentile = percentile + w_bulk * fade * (grade - percentile)` where
     `w_bulk = percentileBulkGradeWeight` (default `0.96`, validated in
     `[0, 1]`; `0` recovers the tail-only calibration), `fade = 1` for
     `percentile <= percentileBulkTailStart` (default `0.95`, validated in
     `[0, 1)`) and `fade = ((percentileBulkTailEnd - percentile) /
     (percentileBulkTailEnd - percentileBulkTailStart)) ^
     percentileBulkFadeExponent` for larger percentiles
     (`percentileBulkFadeExponent`: default `0.055`, validated finite `> 0`),
     decaying to `0` at `percentileBulkTailEnd` (default `0.99915`, validated in
     `(percentileBulkTailStart, 1]`), with the result clamped to `[0, 1]`.
     The extreme-tail threshold ordering at or above `percentileBulkTailEnd`
     stays bit-identical while cross-series magnitude resolution is restored
     in the bulk; `percentileBulkFadeExponent = 1` recovers the earlier linear
     fade. Below `percentileBulkTailStart` the weight is not constant but
     ramps from `percentileBulkRampWeight` (default `1`, validated in `[0, 1]`)
     at percentile 0 to `w_bulk` at the start as
     `w = rampWeight + (w_bulk - rampWeight) * (percentile / start) ^
     percentileBulkRampExponent` (`percentileBulkRampExponent`: default `4`,
     validated finite `> 0`), keeping the broad low-percentile bulk close to
     the monotone grade ordering; `rampWeight == w_bulk` recovers the constant
     bulk weight bit-for-bit and `start = 0` skips the ramp. Between
     `percentileBulkTailEnd` and the POT tail gate
     `1 - percentileTailGateRanks / calibrationWindow` a one-sided bridge
     (`percentileBulkBridgeWeight`: default `0.55`, validated in `[0, 1]`)
     applies `percentile += bridgeWeight * (grade - percentile)` only when
     `grade < percentile`, closing the handover gap without ever lifting a
     value into the gated tail; the gap is empty when the gate is disabled or
     `tailGate <= percentileBulkTailEnd`, and `0` disables the bridge.
     Below the POT gate a causal local-monotonicity gate accumulates raw
     `score` and the base percentile in blocks of
     `percentileMagnitudeBlockSize` (default `128`, validated integer `>= 16`)
     and averages each completed block's Pearson correlation. Once at least
     `percentileMagnitudeMinBlocks` blocks (default `2`: the iteration-43
     two-block early activation, validated integer `>= 1`) exist and their
     mean reaches `percentileMagnitudeMinCorrelation`
     (default `0.975`, validated in `[0, 1]`), values below `tailGate` are
     refined by `percentile += percentileMagnitudeWeight * (min(grade *
     tailGate, cap) - percentile)` (`percentileMagnitudeWeight`: default
     `0.6`, validated in `[0, 1]`; `0` disables), clamped to
     `tailGate * (1 - 1e-12)` so the refinement never enters the gated tail.
     The gate state and block accumulators round-trip through state and
     reset to closed defaults on legacy snapshots. `score` and `grade` are
     never modified.
3. **Adaptive threshold** on `grade`: `max(0.5, quantile(1 - anomalyRate))`
   of recent grade history (0.8 during cold start).

State (`TrcfDetector.getState()` / `Engine.getState()`) serializes all
detector windows (including calibration history, context channels,
subsequence-neighbour prototypes, causal subspace channel, multi-scale kNN
libraries, polynomial residual channel, anchored regime-shift anchor,
prototype-novelty ensemble memory, sustained evidence ring, novelty
percentile window, window-statistics kNN channel and stats percentile window,
causal RLS AR residual channel and anchored dispersion-collapse channel
window/warmup/anchor state, the multivariate `envelopeState` snapshot,
`surgeState`, per-dimension `reliabilityStates`, the bounded multivariate
attribution context (`recentDimensionPoints`), plus the capped-view,
kNN-view, polynomial-view, regime-view, sustain-view, novelty-view,
stats-kNN, stats-kNN-view, AR, AR-view, dispersion and surge configs)
and calibration parameters with schema version checks and backward-compatible
fallbacks.

**Attribution** is leave-one-out Shapley over the causal per-dimension robust
deviation score. It masks each dimension with its per-dimension causal context
median (invalid entries ignored) and uses the full bounded multivariate
context (`DetectorConfig.detector.attribution.contextSize`, default 256,
positive integer); it never mutates detector state, and context restoration
is persisted with malformed-entry filtering and size trimming. Sustained
regime changes that the adaptive point-window scale has absorbed are supplied
as optional per-dimension direct evidence: `dispersionExpansion()` measures
the excess of the trailing 32-sample raw standard deviation over the
point-window robust scale (`max(0, shortStd / longScale - 1.5)`), and
`contextDisplacementEvidence()` compares the recent 32-sample context median
with the first-half baseline in robust-scale units (`MAD * 1.4826`, then IQR,
then standard deviation; 2-sigma floor, log-compressed, saturated when the
scale is zero). `TrcfDetector` sums both, weights them by
`DimensionReliability`, and `DimensionAttributor` adds raw evidence scaled by
2 to the normalized absolute delta share while preserving the delta sign; with
zero evidence the delta-only path is unchanged.

## Forecasting and fallback

`predictWithFallback()` tries models in order
`AutoForecaster -> AutoARIMA -> Theta -> Naive`; short series (<10 points)
and constant series (empty AutoETS output) fall through to `NaiveForecaster`.
Intervals with mismatched length are cleared to `[]`; if every model fails the
last error is thrown. `validateForecastInput()` rejects malformed inputs and
normalizes timestamps.

`predictWithFallback` applies the causal dispersion-consistency guard
(`forecast/intervals.ts`) to every model output with complete intervals:
each side is capped at `1.2 * sigma_context * (1 + 0.15 * (h - 1))`, where
`sigma_context` is the population standard deviation of the observed
context. The rolling-origin backtest in `benchmarks/forecast/` measures the
default stack on all 58 NAB series (context 256, horizon 8): MASE median
0.7329, normalized CRPS 2.0666, pinball 0.9170, interval score 26.4129,
normalized width 10.2678 and pooled 90% coverage 0.9113 over 455 valid
windows (0 failures).

TimesFM-ts 3.x adapters (`@agentix-e/timesfm-node` / `@agentix-e/timesfm-web`
>= 3.0.0) support three model families through
`forecaster.timesfm.modelFamily`: `'timesfm'` (default, TimesFM 2.5 via
`TimesFMModel` + `TimesFMNodeEngine` / `TimesFMWebInferenceEngine`),
`'chronos2'` and `'chronos3'` (native Chronos forecasters created by
`createChronos2Forecaster` / `createChronos3Forecaster` with
`maxContext = contextWindow`, `maxHorizon = max(horizon, 256)` and, in the
browser, the mapped execution providers). They support `executionProvider`
selection (`cpu`/`cuda`/`dml` in Node with optional `intraOpNumThreads`;
`webgpu` -> `['webgpu','wasm']`, `wasm` -> `['wasm']`, `webgl` ->
`['webgl','wasm']` in the browser), `modelPath`/`modelUrl` aliases,
`loadModule` and `modelInstance` DI seams, lazy initialization, and an
explicit `>= 3.0.0` error when a Chronos backend is missing. Quantile
extraction accepts both `[series][10][horizon]` (canonical v3 quantile-major)
and legacy `[series][horizon][10]`, preferring quantile-major when a horizon
of 10 makes both layouts 10x10. `createNodeDetector` / `createWebDetector`
inject the adapter through `forecaster.adapter` unless the caller supplies
one.

## Reproducibility and Deterministic Mode

`createDetector({ deterministic: true })` seeds the Random Cut Forest through
`detector.trcf.randomSeed` (default 42, validated positive integer). Both the
`ThresholdedRandomCutForest` threshold predictor and its `OptimizedRCF` forest
receive the same explicit seed (`detect/deterministic-forest.ts` mirrors the
upstream detector configuration with `createTimeSeriesDetector` /
`createMultiVariateDetector` overrides). The emitted `confidence` excludes the
RNG-derived RCF term on the robust path (`max(grade, grade > threshold ? 1 :
0)`) and uses the seeded RCF grade when `robust` is disabled. Emitted
`detectedAt`, `analyzedAt` and `predictedAt` derive from input timestamps
instead of the wall clock, and `analyze(..., { includeTimestamps: false })`
sets `analyzedAt` to `0`. `stripVolatile` removes the three wall-clock fields
and `canonicalJson` serializes plain results with sorted keys and 15
significant-digit numeric rounding. Default mode keeps the upstream
wall-clock-seeded forest and scoring outputs unchanged.

The warm-up contract fixes the adaptive threshold at `0.8` for the first 32
processed points and switches to `max(0.5, quantile(1 - anomalyRate))` over
512 trailing grades from the 33rd point (`detect` and `analyze` alike).
`analyze` derives its forecast horizon as
`max(1, min(32, floor(context.length / 4)))` for contexts with at least 2
finite points; shorter contexts skip forecasting. Intervals are capped per
side by the causal dispersion guard without reordering bounds.

## Calibration Modes

| Mode | Strategy | Best for |
|------|----------|----------|
| `forecast-guided` (default) | Measures deviation from prediction interval; evidence `1 - exp(-residual/3)` fused by probability OR with hit-rate history | Trending metrics (CPU, memory) |
| `anomaly-guided` | Marks contamination windows after `contaminationThreshold` consecutive anomalies, refits on clean data | Sparse spike anomalies |
| `joint` | Weighted fusion: grade + spread + hitRate + drift | Production auto-decision |

All modes output a single `jointConfidence` [0, 1] — the library's boundary
output for caller decision-making. In addition, `DetectionResult.percentile`
and `AnalyzedPoint.scorePercentile` expose the calibrated streaming score.

## Testing

- **Unit**: 756 tests across 3 packages (core 708 across 57 files, node 28, web 20),
  no module mocking of the code under test (DI seams only); README examples
  and synthetic attribution are executable tests; `test/unit/perf.test.ts`
  pins throughput budgets and bounded state growth
- **Browser**: 16 tests in real headless Chromium (Playwright; 12 core + 4 web,
  including multivariate envelope/surge/pooled/anchored-evidence detection and state
  round-trip, end-to-end `createDetector()` browser WASM analysis + state
  restore, multivariate attribution, and 3 built-ESM `dist/` tests that
  import all six subpaths and assert the Node-only `AnofoxForecaster`
  rejection)
  covering detect + calibrate + utils + TimesFM Web adapter; Vite
  `optimizeDeps.exclude` keeps the WASM path resolvable
- **Coverage**: core 99.64% stmts / 99.17% branch / 100% funcs / 99.83% lines
  (`canonical.ts`, `deterministic-forest.ts`, `rolling-window.ts`,
  `anchored-window-stats-knn.ts`, `pooled-window-stats-knn.ts`,
  `dispersion.ts`, `surge.ts`, `multivariate-fusion.ts` all 100 / 100 / 100 /
  100; `envelope.ts` 99.63 / 99.08 / 100 / 100, `robust.ts` 98.66 / 98.31 /
  100 / 99.59); node 100 / 100 / 100 / 100; web 100 / 100 / 100 / 100
  (gate: >=95% per dimension per package)
- **Benchmark**: NAB harness in `benchmarks/nab/` (75.14 / 68.65 / 79.81),
  synthetic attribution harness in `benchmarks/attribution/` (21 scenarios,
  30 trials: 17 single-causal/ordered scenarios 30/30 with shares
  0.751-0.919, equal-magnitude simultaneous top-2 sets 30/30,
  two-dim opposite shift ordered 30/30 with top-2 set 27/30),
  rolling-origin forecast backtest in `benchmarks/forecast/` (MASE median
  0.7329, CRPS 2.0666, pooled coverage 0.9113; same-protocol zero-shot
  foundation models: TimesFM 2.5 median 0.5772 / CRPS 1.5055 / width 2.9165 /
  coverage 0.8297, Chronos-2 0.5877 / 1.4709 / 2.8335 / 0.7750, Chronos-3
  small 0.5547 / 1.4366 / 3.3916 / 0.8462; all under-cover the 0.90 gate, so
  Anofox remains default and the TimesFM-ts 3.x families stay opt-in),
  performance/state-size contract in `benchmarks/perf/` (0.223716 ms/point
  univariate, 0.152547 ms/row for the 3-dim fused
  pipeline, 1,825,610-byte saturated
  state with exact restore) with Vitest micro-benchmarks in
  `packages/anomaly-detector-core/bench/`,
  TSB-AD-U harness in `benchmarks/tsb-ad/` (raw VUS-PR 0.4834, VUS-ROC
  0.8725, rank 1/33; calibrated percentile VUS-PR 0.4669 / VUS-ROC 0.8750,
  AUC-PR 0.4048, AUC-ROC 0.8287) and TSB-AD-M
  multivariate harness in `benchmarks/tsb-ad-m/` (full 180-series split,
  19,588,816 rows / 245,823,278 cell updates; raw VUS-PR 0.5689 / VUS-ROC
  0.8904, causal percentile VUS-PR 0.5749 / VUS-ROC 0.8919; rank 1/32;
  per-dimension `RobustResidualDetector` weighted by causal
  `DimensionReliability`, fused by `0.35 * max + 0.65 * mean`
  (`MultivariateFusionConfig.maxWeight = 0.35`; configurable through
  `detector.trcf.fusion`) plus
  `MultivariateSurgeChannel` evidence, then `MultivariateEnvelopeChannel`,
  with `updateWithPercentile` blending the trailing 65,536-sample centred
  rank (after 8,192-sample mean centring) with the saturating grade via
  `percentileGradeWeight=0.985` (pooled-evidence gate fixed at `0.5`) and
  the emitted score carrying the causal percentile readout gain
  `score * (1 + percentileScoreGain * readoutPercentile)` with
  `percentileScoreGain=1` and a fixed `0.5` readout blend weight, a causal
  sustained-evidence plateau envelope
  `sustainWindow=512`, `sustainStrength=0.4`, and a causal pooled
  window-statistics kNN evidence channel `PooledWindowStatsKnnChannel`
  (`evidenceWeight=0.4`, six dyadic scales, 1024-row reservoir library,
  gated by `1 - baseline percentile`) plus a causal anchored
  window-statistics kNN evidence channel `AnchoredWindowStatsKnnChannel`
  (`evidenceWeight=0.05`, six dyadic scales, frozen 1024-row reference
  library from the first 1024 samples, expanding post-anchor
  standardisation, ungated non-negative evidence))

See `docs/ACCEPTANCE.md` for per-feature scientific checks and gates, and
`docs/RESEARCH.md` for the competitive analysis and SOTA roadmap.
