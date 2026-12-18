# Scientific Verification & Acceptance Criteria

Every capability has (a) a falsifiable scientific check and (b) a concrete
pass/fail criterion. The table is the release gate: an item is only "done"
when its automated test/benchmark passes with the numbers below.

## 0. Automated gate summary

| Gate | Command | Criterion | Current status |
|------|---------|-----------|----------------|
| Unit + integration | `pnpm -r test:coverage` | 100% pass; statements/branches/functions/lines >= 95% per package | **PASS**: 283 tests (core 250, node 18, web 15); core 99.53 / 97.32 / 100 / 99.89; node 97.58 / 96.19 / 100 / 100; web 99.20 / 99.12 / 100 / 100 |
| Browser (real Chromium) | `pnpm --filter @agentix-e/anomaly-detector-core test:browser` and `...-web test:browser` | 10 tests pass in headless Chromium | **PASS**: 6 core + 4 web |
| Static | `pnpm -r lint && pnpm -r typecheck && pnpm -r build` | zero errors, no suppressions | **PASS** |
| Official NAB | `benchmarks/nab` (`docs/BENCHMARK.md`) | Standard >= 51.7 (RCF baseline), all 3 profiles reported, reproducible | **PASS**: 54.39 / 47.05 / 59.62 |
| Regression | rerun NAB after every scoring change | Standard drop <= 0.5 and raw AP drop <= 0.005 vs previous row | enforced manually per iteration |

Test policy: no module mocking of the code under test, no skipped tests, no
`continue-on-error` / `|| true` in CI. DI seams (custom `IForecaster`,
injected WASM `loadModule`, deterministic TimesFM `modelInstance`) exercise the
real production code paths; browser WASM loading is verified through a real
`file:` fetch shim in Node and a real Chromium run.

## 1. Streaming detection — RobustResidualDetector

**Scientific check**
- Synthetic truth streams: constant + noise (null), point spikes, level
  shifts (up/down), ramps, seasonal phase shifts, variance changes, collective
  spike trains, missing/out-of-order timestamps.
- Measure: point z-score separation before/after injection, detection
  latency (first point with `grade > threshold`), false-alarm rate on null,
  AP/AUC/F1 on NAB, score monotonicity under `saturateZ`/`grade`.
- Verify exact order statistics: `RollingWindow.quantile` matches brute-force
  sorted order statistics on the same values.

**Criteria**
1. `saturateZ` is strictly increasing on finite z > 0, equals `log1p(z)`, has
   no hard cap (ties at the top destroy ranking); non-finite/<=0 -> 0.
2. `gradeFromScore` in `[0, 1)`, monotone, `score -> infinity => grade -> 1`.
3. Non-finite input returns neutral signal and does not mutate state.
4. On synthetic level shift/seasonal injection, injected point score is an
   order of magnitude above the pre-injection median z (unit-tested).
5. NAB raw-score AP >= 0.20 (previous RCF-only 0.13); current 0.2113.
6. Average detection latency on NAB scan <= 1 ms/point; current 0.15 ms/point.

**Existing tests**: `test/unit/detect/robust.test.ts`,
`test/unit/detect/trcf-detector.test.ts`, `test/unit/detect/trcf-extra.test.ts`,
`test/unit/detect/edge-cases.test.ts`, `test/unit/detect/final-branches.test.ts`.

## 2. Incremental / streaming semantics and state persistence

**Scientific check**
- Split a stream at random points, serialize with `getState()`, restore into a
  fresh detector, continue; compare every subsequent `score`, `grade`,
  `percentile`, `isAnomaly` exactly.
- Replay identical context twice; context ingestion must be idempotent
  (points at or before `lastProcessedTimestamp` / at or after current point
  are ignored).
- Legacy state migration: restore states missing newer fields
  (`longResidualWindow`, `calibrationWindow`, per-dimension `robustStates`).

**Criteria**
1. Restored stream output matches continuous stream within `1e-12` for all
   fields, including percentile calibration history.
2. Bounded memory: each window capacity is fixed (`windowSize`,
   `calibrationWindow`, diff cap 256, seasonalDiff cap 512); timestamps buffer
   <= 32; sampling stride 8.
3. Out-of-order ingestion does not duplicate points; non-finite timestamps
   fall back to processing order safely.
4. State version unsupported / malformed throws explicit error; engine state
   version 1..2 accepted, `calibrationParams` round-trips.
5. Calibration history round-trips exactly (unit test compares restored next
   percentile to `1e-12`).

**Existing tests**: `robust.test.ts` (state round-trip, legacy/minimal states,
timeAligned gaps), `trcf-extra.test.ts` (multivariate state restore,
upgrade), `engine.test.ts` (state round-trip, version rejection).

## 3. Seasonal detection and phase alignment

**Scientific check**
- Timestamp inference: 5 min -> 288, 1 h -> 24, 30 min -> 48, 1 min -> 60,
  2 days -> 4, 7 days -> 0 (outside supported candidate range), invalid
  delta -> 0.
- Explicit period path and inferred period path produce the same residuals.
- `timeAligned: true` advances phase by elapsed nominal steps: jitter rounds
  to one step, gaps skip phases, backward timestamps still advance by one.
- Seasonal residual uses `max(fastZ, longZ)` where `longZ` samples every 8th
  residual so sustained anomalies cannot inflate its scale quickly.

**Criteria**
1. Phase history bounded by `seasonalCycles` (default 7).
2. Warmup ramp = `min(1, count / (period || minHistory))` suppresses
   cold-start false positives without changing asymptotic score.
3. `timeAligned` is opt-in (default false) and preserves alignment through
   gaps; synthetic phase-shift series produce large `seasonalZ`.
4. Seasonality period inference never returns negative; validation rejects
   invalid `seasonalPeriod`, `seasonalCycles`, `minHistory`, weights,
   `calibrationWindow`, non-boolean `timeAligned`.

**Existing tests**: `robust.test.ts` (phase inference, seasonal signal,
timeAligned gaps/backwards, config validation).

## 4. Score calibration — causal percentile (`percentile`)

**Scientific check**
- `percentile = rankPct * (1 - eps) + grade * eps`, with
  `rankPct = avgRank(score) / windowSize` over the causal rolling window of
  raw scores (current point included), `eps = 1 / (2 * (W + 1))`.
- Tie handling matches average-rank percentile: values `[1,2,2,3]` ->
  ranks `1/4, 2.5/4, 2.5/4, 4/4`; values below min -> 0, above max -> 1.
- NAB official sweep comparison across calibration windows (see
  `docs/BENCHMARK.md`).

**Criteria**
1. Output in `[0, 1]` always; non-finite scores never enter the window.
2. Causal: uses only current and past scores; no future leakage; verified by
   restored-stream equivalence and prefix invariance.
3. Tie-break preserves ordering inside equal percentile buckets
   (`eps < 1/W`), tested via `rankPercentile` and percentile range assertions.
4. NAB Standard >= 51.7 with the calibrated percentile (current 54.39) and
   all three profiles reported.
5. Configurable `calibrationWindow` (integer >= 16, default 8192), validated
   and persisted in state.

**Existing tests**: `robust.test.ts` (rank percentile ties, boundedness,
state persistence/legacy), `trcf-extra.test.ts`, `engine.test.ts`
(`DetectionResult.percentile`, `AnalyzedPoint.scorePercentile`).

## 5. Drift detection (ADWIN / KSWIN)

**Scientific check**
- ADWIN: synthetic stationary stream -> no drift; mean shift of known
  magnitude -> drift detected within bounded delay; window size cap enforced;
  variance computed from `totalSquares`; config validation.
- KSWIN: two-sample Kolmogorov-Smirnov statistic computed in O(n log n);
  `computeKs` matches brute-force CDF difference; stationary vs shifted
  distributions.

**Criteria**
1. Stationary stream: 0 false drifts over 5000 points (deterministic seed).
2. Shift stream: drift flagged within 2x configured window; `DriftInfo`
   contains detector name, timestamp, pre/post means.
3. `getState`/`setState` round-trip and legacy states missing fields restore
   with defaults; `reset` restores initial state.
4. Invalid config (`minWindowSize`, `delta`, `alpha`, `windowSize`,
   `maxWindowSize`) throws.

**Existing tests**: `test/unit/detect/drift.test.ts`, `drift-extra.test.ts`,
`drift-edge.test.ts`.

## 6. Multivariate attribution (leave-one-out Shapley)

**Scientific check**
- Shapley axioms on synthetic linear/nonlinear score functions: efficiency,
  symmetry, dummy player, and magnitude ordering.
- Masking a dimension must not mutate RRCF trees or online statistics
  (stateless evaluation via `deviationZ` and stateless score).

**Criteria**
1. `contribution` in `[-1, 1]`; `confidence` in `[0, 1]`; empty dimension or
   all-masked returns neutral 0 contributions.
2. Non-finite/constant dims handled without NaN; baseline 0 does not divide by
   zero (`counts[i] ? sum / counts[i] : 0`).
3. Deterministic output for identical inputs; input state unchanged
   (verified by comparing subsequent detection scores to a clean twin).
4. Attribution disabled -> `[]` and no attribution overhead.

**Existing tests**: `attribution.test.ts`, `attribution-edge.test.ts`,
`attribution-extra.test.ts`, `trcf-extra.test.ts`.

## 7. Forecast layer, fallback chain and adapters

**Scientific check**
- Input validation of series values/timestamps/horizon.
- Failure/fallback chain: `AutoForecaster -> AutoARIMA -> Theta -> Naive`,
  short series (<10 observations) and constant series (AutoETS empty output)
  must still yield finite predictions; prediction intervals length mismatch
  clears `q10/q90`; if all models fail, last error is thrown.
- TimesFM 2.x Node adapter: `loadModule` DI seam covers successful
  init/compile/providers, missing package, missing API, throw; web adapter
  supports `modelPath`/`modelUrl`, provider mapping (`webgpu` -> webgpu+wasm,
  `wasm` -> wasm, `webgl` -> webgl+wasm), missing module paths, and the
  default browser WASM loader is exercised with a `fetch` file shim in Node
  plus a real Chromium browser test.

**Criteria**
1. `validateForecastInput` throws `TypeError` for non-array, `RangeError` for
   invalid horizon, non-finite values, <2 points.
2. All fallback outcomes deterministic; empty interval arrays are `[]` not
   `NaN`; no infinite loops.
3. `createNodeDetector` / `createWebDetector` inject the TimesFM adapter via
   `forecaster.adapter` only when present; user adapter wins.
4. Browser bundle loads real WASM in Chromium; Node path uses `createRequire`.
5. Coverage >= 95% per dimension in node and web packages, no mocks.

**Existing tests**: `forecast/validation-predict.test.ts`,
`forecast/anofox-adapter.test.ts`, `forecast/auto-select*.test.ts`,
`forecast/browser-*.test.ts`, `engine-browser.test.ts`,
`packages/anomaly-detector-node/test/*`, `packages/anomaly-detector-web/test/*`,
browser suites.

## 8. Calibration modes and engine orchestration

**Scientific check**
- Forecast-guided: residual ratio and interval breach (`q10/q90` both finite,
  0.90 interval), probability OR fusion with hit-rate history.
- Anomaly-guided: contamination windows only mark points after
  `contaminationThreshold` consecutive anomalies (integer >= 1); refit on
  clean residuals; validation for threshold.
- Joint: weighted fusion of grade/spread/hitRate/drift; weights validated,
  hit rate starts at 0.5 with empty history, clamps to [0, 1].
- Engine: AbortSignal checked between stages, hook exceptions routed to
  `onError` without masking results, errors in each stage reported with stage
  name; `<2` context points skip forecasting with a neutral result; warmup
  replays 32 points; reset clears detector + calibrator.

**Criteria**
1. Calibration outputs finite in `[0, 1]`; `intervalBreached` false when
   intervals absent; `residual` finite for overflow inputs (1e6 scale).
2. Deterministic mode-specific unit expectations match analytic formulas.
3. Errors: invalid point throws before state mutation; stage errors surface
   through promise rejection; hooks never crash `analyze`.
4. `analyze` returns all `AnalyzedPoint` fields including `scorePercentile`,
   `jointConfidence`, `forecasterUsed` (`none` when skipped).

**Existing tests**: `test/unit/calibrate/*` (5 files), `test/unit/engine.test.ts`,
`test/unit/engine-browser.test.ts`.

## 9. Browser runtime axis

**Criteria**
1. Real headless Chromium (Playwright) executes core detect/calibrate/utils
   test suite: 6 tests pass.
2. Real Chromium loads web TimesFM adapter tests: 4 tests pass.
3. No DOM-only API leakage in Node: Node tests never load browser adapter;
   runtime detection is `window !== 'undefined' && document !== 'undefined'`.
4. CI runs browser tests (`.github/workflows/_quality.yml` / `ci.yml`).

## 10. Benchmark acceptance

For any scoring or algorithm change:
1. Rebuild, run `node benchmarks/nab/run.mjs` and `evaluate.py` with
   `--score percentile` and `--score score`.
2. Record all three profiles plus AP/AUC/F1best/RF1/PA-F1.
3. Accept only if: no correctness/coverage regression; Standard change not
   below -0.5 vs last accepted baseline unless an explicit revert decision is
   logged; any claimed improvement must be reproducible from the committed
   harness on the pinned NAB commit.
4. Do not use test sets for hyperparameter selection beyond documented NAB
   protocol; record experiments in `docs/BENCHMARK.md`.

## 11. Product & repository hygiene

1. All docs/comments/commits in English; commit author `Lambertyan`.
2. No secrets in code/.env/git; API keys via env only. Check before push.
3. No hard-coded dataset lengths or magic thresholds: seasonal period derived
   from timestamps; calibration window configurable; weights configurable and
   validated; drift thresholds configurable.
4. Process/dependency alerts reviewed each iteration; lockfile always in sync
   with `package.json` so `pnpm install --frozen-lockfile` passes in CI.
5. Public API changes are additive and documented; README and docs tables
   match measured numbers.
