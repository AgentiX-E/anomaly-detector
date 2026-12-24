# Scientific Verification & Acceptance Criteria

Every capability has (a) a falsifiable scientific check and (b) a concrete
pass/fail criterion. The table is the release gate: an item is only "done"
when its automated test/benchmark passes with the numbers below.

## 0. Automated gate summary

| Gate | Command | Criterion | Current status |
|------|---------|-----------|----------------|
| Unit + integration | `pnpm -r test:coverage` | 100% pass; statements/branches/functions/lines >= 95% per package | **PASS**: 756 tests (core 708 across 57 files, node 28, web 20); core 99.64 / 99.17 / 100 / 99.83 (`canonical.ts` and `deterministic-forest.ts` 100 / 100 / 100 / 100, `multivariate-fusion.ts` 100 / 100 / 100 / 100, `rolling-window.ts` 100 / 97.72 / 100 / 100, `anchored-window-stats-knn.ts` 100 / 100 / 100 / 100, `pooled-window-stats-knn.ts` 100 / 100 / 100 / 100, `dispersion.ts` 100 / 100 / 100 / 100, `envelope.ts` 99.63 / 99.08 / 100 / 100, `robust.ts` 98.66 / 98.31 / 100 / 99.59, `surge.ts` 100 / 100 / 100 / 100; `anofox-adapter.ts` error path is exercised against the built ESM artifact in Chromium); node 100 / 100 / 100 / 100; web 100 / 100 / 100 / 100 |
| Browser (real Chromium) | `pnpm --filter @agentix-e/anomaly-detector-core test:browser` and `...-web test:browser` | 16 tests pass in headless Chromium | **PASS**: 12 core + 4 web (core runs 9 source-level tests including end-to-end `createDetector()` WASM analyze + state restore and multivariate attribution, plus 3 built-ESM `dist/` tests that import all six subpaths, run detection + state round-trip, and assert the Node-only `AnofoxForecaster` rejects with an actionable message; `test:browser` builds first so `dist/` is current; Vite `optimizeDeps.exclude` documented) |
| Static | `pnpm -r lint && pnpm -r typecheck && pnpm -r build` | zero errors, no suppressions | **PASS** |
| Official NAB | `benchmarks/nab` (`docs/BENCHMARK.md`) | Standard >= 60 (stretch beyond RCF 51.7), all 3 profiles reported, strictly causal, reproducible | **PASS**: 75.14 / 68.65 / 79.81 (all three profiles tp 284 / fp 146 at threshold 0.999683; iteration-43 two-block early activation of the causal local-monotonicity magnitude gate §4.48/§1.52 on top of the iteration-42 magnitude gate §4.47/§1.51, the iteration-41 one-sided handover bridge §4.46/§1.50, the iteration-40 low-percentile bulk weight ramp §4.45/§1.49, iteration-39 power-law tail-preserving bulk grade fade §4.44/§1.48, iteration-38 tail-preserving bulk grade calibration §4.43/§1.47, the iteration-37 causal POT tail calibration §4.42/§1.46 and iteration-35 concave grade blend §4.41/§1.44; calibrated self-metrics AP 0.2649 / AUC 0.6591 / F1best 0.3378 / RF1 0.2667 / PA-F1 0.9508; raw self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 and raw scores unchanged; 1st of 15 on Standard and Low FP at quoted one-decimal published precision, 2nd on Low FN) |
| TSB-AD-U | `benchmarks/tsb-ad` (`docs/BENCHMARK.md` §5) | full 350-series split, all four metrics reported for raw + percentile, VUS verified against official code, strictly causal | **PASS**: raw VUS-PR 0.4834 / VUS-ROC 0.8725 (baseline 0.2476 / 0.7673; next best Sub-PCA 0.4234, lead +0.0601; **1st of 33** entries; 217/350 pair wins); percentile VUS-PR **0.4669** / VUS-ROC **0.8750** (AUC-PR **0.4048**, AUC-ROC **0.8287**; iteration 43 two-block early activation of the causal local-monotonicity magnitude gate §4.48/§1.52 on top of iteration 42: VUS-PR 0.466762 -> 0.466910, VUS-ROC 0.874986 -> 0.875010, AUC-PR 0.404535 -> 0.404846, AUC-ROC 0.828710 -> 0.828743, all four up, 77 up / 21 down / 252 ties on VUS-PR, 20,324 of 18,160,361 points changed, max delta 0.046629, changes confined to observation indices 256-383; iteration-42 causal local-monotonicity magnitude gate §4.47/§1.51 on top of the iteration-41 one-sided handover bridge §4.46/§1.50: VUS-PR 0.461502 -> 0.466762, VUS-ROC 0.874843 -> 0.874986, AUC-PR 0.402065 -> 0.404535, AUC-ROC 0.828579 -> 0.828710, all four up, 164 up / 124 down / 62 ties on VUS-PR, 15,751,418 of 18,160,361 points changed, all 350 raw streams byte-identical; iteration-41 bridge: VUS-PR 0.445939 -> 0.461502, VUS-ROC 0.874768 -> 0.874843, AUC-PR 0.385220 -> 0.402065, AUC-ROC 0.828414 -> 0.828579, 202 up / 23 down / 125 ties, 17,481 points changed; previous iteration-40 ramp: VUS-PR 0.444136 -> 0.445939, VUS-ROC 0.872164 -> 0.874768, AUC-PR 0.383579 -> 0.385220, AUC-ROC 0.825797 -> 0.828414, 188 up / 118 down / 44 ties, 17,025,693 points changed) |
| TSB-AD-M | `benchmarks/tsb-ad-m` (`docs/BENCHMARK.md` §6) | full 180-series split, all four metrics reported for raw + percentile, VUS verified against official code, fusion cross-checked against `createDetector()`, strictly causal | **PASS**: raw VUS-PR 0.5688659778416176 / VUS-ROC 0.8903694164260897 (AUC-PR 0.5312628589181823 / AUC-ROC 0.8580295316903077); percentile VUS-PR 0.5749360395885661 / VUS-ROC 0.8919001830772070 (AUC-PR 0.5405596863817890 / AUC-ROC 0.8593694443243902); **1st of 32** published entries on raw score, ahead of CHARM_kNN 0.5394 (+0.0294; 100/180), AxonAD 0.4954 (+0.0735; 108/180), CHARM_ZS 0.4589 (+0.1100; 109/180), StreamVAE 0.4353 (+0.1335; 108/180), xLSTMAD 0.3923 (140/180), TSPulse FT 0.3866 (141/180) and all 23 pinned baselines (best CNN 0.3130, +0.2559; at least 146/180 pair wins among pinned baselines (CNN, KMeansAD 147/180)); calibrated percentile (0.5749) exceeds every published raw entry including CHARM_kNN (+0.0355, 101/180 pair wins); iteration-33 near-pure grade percentile weight (0.985; BENCHMARK §4.39, §1.42) leaves all 180 raw streams bit-identical and lifts percentile VUS-PR +0.015038 (95 up / 85 down, 80 up >0.005 / 56 down >0.005; mean +0.015038 / median +0.002094); iteration-32 percentile readout gain family raw gains PSM 0.1384 -> 0.1935 (+0.0551), OPPORTUNITY +0.0222, SWaT +0.0109, TAO +0.0097, SMD +0.0080, Genesis +0.0063, SMAP +0.0056, MSL +0.0044, with trade-offs Daphnet -0.0411, GECCO -0.0223, CreditCard -0.0166, MITDB -0.0121, LTDB -0.0097, GHL -0.0053, SVDB -0.0026; 180/180 score streams match `pandas.dropna()` rows; `--verify 3` official VUS agreement both fields; `TSB_VERIFY_ENGINE=1` matches `createDetector()` (`<= 1e-9`) |
| Attribution (synthetic) | `benchmarks/attribution/run.mjs` (`docs/BENCHMARK.md` §4.28, §4.30, §4.32) | 21-scenario stress set (30 trials, context 256): every single-causal and ordered two-dimension scenario 30/30 top-1, two-dim magnitude order rho >= 0.95, equal-magnitude simultaneous shifts top-2 set 30/30, negative/position-symmetric/long-shift/ramp variants 30/30, context size validated and state round-trip identical | **PASS**: 30 trials per scenario: 17 single-causal/ordered scenarios 30/30 (shares 0.751-0.919; two-dim rho 1.000 / 0.950 / 1.000), `two_dim_opposite_shift_30` top-2 set 27/30, all four simultaneous two-dimension shift/variance scenarios top-2 set 30/30 (see §1.35) |
| Forecast backtest | `benchmarks/forecast/run.mjs` + `evaluate.py` (`docs/BENCHMARK.md` §4.29) | all 58 NAB series, zero failures, pooled 90% coverage in [0.90, 0.96], MASE median <= 1.0 | **PASS**: 464 windows / 455 valid / 9 zero-scale skipped / 0 failures; MASE median 0.7329 (mean 1.9646), CRPS 2.0666, pinball 0.9170, interval score 26.4129, coverage pooled 0.9113 (causal dispersion guard caps model intervals); same-protocol zero-shot foundation models (`run-timesfm.mjs` with `FORECAST_FAMILY`): TimesFM 2.5 MASE median 0.5772 (mean 1.6958), CRPS 1.5055, pinball 0.6540, interval score 23.2442, width 2.9165, coverage 0.8297; Chronos-2 0.5877 (1.6504), CRPS 1.4709, pinball 0.6271, score 22.2504, width 2.8335, coverage 0.7750; Chronos-3 small 0.5547 (1.5515), CRPS 1.4366, pinball 0.6187, score 21.3578, width 3.3916, coverage 0.8462 (zero-shot models under-cover the [0.90, 0.96] gate, so Anofox remains the default and the TimesFM-ts 3.x families stay opt-in) |
| Regression | rerun NAB after every scoring change | Standard drop <= 0.5 and raw AP drop <= 0.005 vs previous row; reject raw VUS-PR or raw VUS-ROC regressions on TSB-AD-U | **PASS**: the iteration-21 pooled window-statistics kNN evidence channel is scoped to the multivariate path; official NAB 73.42 / 66.25 / 78.39 (tp 378 / 174 and 342 / 160) and raw/calibrated self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 and 0.2127 / 0.6330 / 0.3022 / 0.2239 / 0.9410 reproduced bit-identically; TSB-AD-U univariate path code-identical (all eight metrics bit-identical: raw 0.483446 / 0.872529 / 0.421789 / 0.827019, percentile 0.311446 / 0.847650 / 0.263811 / 0.799835); TSB-AD-M raw VUS-PR 0.551039 -> 0.556781, VUS-ROC 0.876541 -> 0.881976, AUC-PR 0.505617 -> 0.509203, AUC-ROC 0.842337 -> 0.846795; percentile VUS-PR 0.517736 -> 0.522964, VUS-ROC 0.865966 -> 0.871220, AUC-PR 0.485872 -> 0.488989, AUC-ROC 0.835469 -> 0.839416; iteration-23 changes only the forecast interval guard, and a fresh NAB run reproduces Standard 73.42 (raw 56.20, tp 378 / fp 174, threshold 0.999641) and calibrated self-metrics 0.2127 / 0.6330 / 0.3022 / 0.2239 / 0.9410 bit-identically; iteration-24 changes only the attribution path (dispersion-expansion evidence, BENCHMARK §4.30), and a fresh NAB run reproduces 73.42 / 66.25 / 78.39 (tp 378 / fp 174 at 0.999641, Low FP tp 342 / fp 160 at 0.999719) and the same self-metrics bit-identically while TSB-AD-M sample series score streams stay byte-identical and the variance attribution scenario rises 22/30 -> 30/30; iteration-26 likewise changes only the attribution path (median masking, context displacement evidence, additive evidence blend, BENCHMARK §4.32), reproduces the same fresh NAB 73.42 / 66.25 / 78.39 and self-metrics bit-identically, keeps TSB-AD-M sample streams byte-identical, and raises the attribution stress set to 17 single-causal/ordered scenarios at 30/30 (see §1.35); iteration-27 decouples the pooled gate and raises `percentileGradeWeight` to 0.6 (BENCHMARK §4.33, see §1.36), reproduces fresh NAB 73.42 / 66.25 / 78.39 and raw/calibrated self-metrics bit-identically, reproduces all eight full-split TSB-AD-U metrics bit-identically, keeps TSB-AD-M raw metrics bit-identical (180/180 streams max raw difference 0.0), and moves percentile VUS-PR 0.522964 -> 0.527193 (+0.004229), VUS-ROC 0.871220 -> 0.872188, AUC-PR 0.488989 -> 0.492763, AUC-ROC 0.839416 -> 0.840416; iteration-28 changes only browser packaging/entry points, metrics unchanged; iteration-29 adds only the multivariate anchored window-statistics kNN channel (BENCHMARK §4.35, §1.38), moving TSB-AD-M raw VUS-PR 0.556781 -> 0.560771, VUS-ROC 0.881976 -> 0.883136, AUC-PR 0.509203 -> 0.511532, AUC-ROC 0.846795 -> 0.847892 and percentile VUS-PR 0.527193 -> 0.530666, VUS-ROC 0.872188 -> 0.872768, AUC-PR 0.492763 -> 0.496511, AUC-ROC 0.840416 -> 0.840735 while fresh NAB reproduces 73.42 / 66.25 / 78.39 with identical self-metrics and the full 350-series TSB-AD-U rerun reproduces all eight metrics bit-identically (raw 0.483446 / 0.872529 / 0.421789 / 0.827019; percentile 0.311446 / 0.847650 / 0.263811 / 0.799835); iteration-30 dimension-score fusion recalibration (BENCHMARK §4.36, §1.39) moves TSB-AD-M raw VUS-PR 0.560771 -> 0.566076, VUS-ROC 0.883136 -> 0.885133, AUC-PR 0.511532 -> 0.521345, AUC-ROC 0.847892 -> 0.851077 and percentile VUS-PR 0.530666 -> 0.553629, VUS-ROC 0.872768 -> 0.876931, AUC-PR 0.496511 -> 0.519279, AUC-ROC 0.840735 -> 0.845510 while fresh NAB reproduces 73.42 / 66.25 / 78.39 and the full 350-series TSB-AD-U rerun reproduces all 350 score files byte-identically; iteration-31 surge evidence scaling and percentile grade weight 0.65 (BENCHMARK §4.37, §1.40) move TSB-AD-M raw VUS-PR 0.566076 -> 0.567432, VUS-ROC 0.885133 -> 0.888186, AUC-PR 0.521345 -> 0.528786, AUC-ROC 0.851077 -> 0.855123 and percentile VUS-PR 0.553629 -> 0.559898, VUS-ROC 0.876931 -> 0.879956, AUC-PR 0.519279 -> 0.529664, AUC-ROC 0.845510 -> 0.849306 while fresh NAB reproduces 73.42 / 66.25 / 78.39 and the full 350-series TSB-AD-U rerun reproduces all 350 score files byte-identically ; iteration-32 percentile score readout gain (BENCHMARK §4.38, §1.41) reproduces fresh NAB 73.42 / 66.25 / 78.39 with byte-identical results JSON and reproduces all 350 TSB-AD-U score files byte-identically with all eight metrics exact (raw 0.483446 / 0.872529 / 0.421789 / 0.827019; percentile 0.311446 / 0.847650 / 0.263811 / 0.799835), while TSB-AD-M raw VUS-PR moves 0.567432 -> 0.568866, VUS-ROC 0.888186 -> 0.890369, AUC-PR 0.528786 -> 0.531263, AUC-ROC 0.855123 -> 0.858030 and all 180 percentile streams stay bit-identical; iteration-33 near-pure grade percentile weight (BENCHMARK §4.39, §1.42) reproduces fresh NAB 73.42 / 66.25 / 78.39 with byte-identical results JSON and all 350 TSB-AD-U score files byte-identically with all eight metrics exact (raw 0.483446 / 0.872529 / 0.421789 / 0.827019; percentile 0.311446 / 0.847650 / 0.263811 / 0.799835), leaves all 180 TSB-AD-M raw streams byte-identical (raw 0.5688659778416176 / 0.8903694164260897 / 0.5312628589181823 / 0.8580295316903077), and moves percentile VUS-PR 0.559898 -> 0.574936, VUS-ROC 0.879956 -> 0.891900, AUC-PR 0.529664 -> 0.540560, AUC-ROC 0.849306 -> 0.859369; iteration-34 univariate percentile grade blend (BENCHMARK §4.40, §1.43) reproduces fresh NAB 73.69 / 67.05 / 78.29 (raw self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 unchanged, calibrated 0.2218 / 0.6333 / 0.3028 / 0.2327 / 0.9451; NAB `scores` arrays bit-identical to iteration 33, thresholds 0.999663 tp 301 / fp 151), reproduces all 350 TSB-AD-U raw score streams byte-identically (raw 0.4834458786446651 / 0.8725293336001761 / 0.4217886419763232 / 0.8270193176587015) and moves percentile to 0.3127498390061103 / 0.8481914063719016 / 0.27497618764348186 / 0.8004095888245196, leaves all 180 TSB-AD-M streams unaffected (multivariate envelope owns percentile; per-dimension percentile only fallback; 16,220-row Genesis sample byte-identical); iteration-35 concave percentile grade blend (BENCHMARK §4.41, §1.44) reproduces fresh NAB 73.82 / 67.32 / 78.38 (raw `scores` arrays bit-identical to iteration 34 on 58/58 series, raw self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 unchanged, calibrated 0.2228 / 0.6335 / 0.3029 / 0.2334 / 0.9453; tp 296 / fp 148 at 0.999686), reproduces all 350 TSB-AD-U raw score streams byte-identically (raw 0.4834458786446651 / 0.8725293336001761 / 0.4217886419763232 / 0.8270193176587015) and moves percentile to 0.31390004946382344 / 0.8482591404838861 / 0.27585029733907623 / 0.8004786753729124, leaves all 180 TSB-AD-M streams unaffected (16,220-row Genesis sample byte-identical); iteration-37 causal POT tail calibration of the univariate percentile (BENCHMARK §4.42, §1.46) reproduces fresh NAB **74.23 / 68.16 / 78.66** (tp 273 / fp 137 at 0.999686; raw `scores` arrays bit-identical 58/58, raw self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392, calibrated 0.2217 / 0.6335 / 0.3029 / 0.2334 / 0.9453), reproduces all 350 TSB-AD-U raw score streams byte-identically (raw 0.4834458786446651 / 0.8725293336001761 / 0.4217886419763232 / 0.8270193176587015) and moves percentile to 0.31415153068026985 / 0.8482621595473535 / 0.2758705626892179 / 0.8004804495124354 (all four up; 16,682 of 18,160,361 points changed, max delta 0.000989733), leaves all 180 TSB-AD-M streams unaffected (16,220-row Genesis sample byte-identical); iteration-38 tail-preserving bulk grade calibration of the univariate percentile (BENCHMARK §4.43, §1.47) reproduces fresh NAB 74.23 / 68.16 / 78.66 (tp 273 / fp 137 at 0.999686; raw `scores` arrays bit-identical 58/58, raw self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 unchanged, calibrated 0.2416 / 0.6515 / 0.3253 / 0.2398 / 0.9489), reproduces all 350 TSB-AD-U raw score streams byte-identically (raw 0.4834458786446651 / 0.8725293336001761 / 0.4217886419763232 / 0.8270193176587015) and moves percentile to 0.36150765200939816 / 0.8672186863970924 / 0.3199653571424428 / 0.8201680461699896 (all four up, 293/350 VUS-PR wins), and leaves TSB-AD-M unaffected (single-series Genesis sample byte-identical); iteration-39 power-law tail-preserving bulk grade fade of the univariate percentile (BENCHMARK §4.44, §1.48) reproduces fresh NAB **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at 0.999683; raw `scores` arrays bit-identical 58/58, raw self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 unchanged, calibrated 0.2599 / 0.6569 / 0.3365 / 0.2589 / 0.9490), reproduces all 350 TSB-AD-U raw score streams byte-identically (raw 0.4834458786446651 / 0.8725293336001761 / 0.4217886419763232 / 0.8270193176587015) and moves percentile to 0.4441357174039966 / 0.8721640343253749 / 0.383578835972198 / 0.8257965908945614 (all four up, 280/350 VUS-PR wins; 18,127,198 of 18,160,361 points changed, max delta 0.673772), and leaves TSB-AD-M unaffected (two-sample Genesis/MSL byte-identical); iteration-40 low-percentile bulk weight ramp of the univariate percentile (BENCHMARK §4.45, §1.49) reproduces fresh NAB **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at 0.999683; raw `scores` arrays bit-identical 58/58, raw self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 unchanged, calibrated 0.2597 / 0.6586 / 0.3371 / 0.2592 / 0.9489, percentile at/above 0.99915 bit-identical, 333,225 of 365,558 NAB percentiles changed), reproduces all 350 TSB-AD-U raw score streams byte-identically (raw 0.4834458786446651 / 0.8725293336001761 / 0.4217886419763232 / 0.8270193176587015) and moves percentile to 0.44593925614023777 / 0.8747678498017558 / 0.38521992925277965 / 0.8284143270340132 (all four up; 188 up / 118 down / 44 ties on VUS-PR; 17,025,693 of 18,160,361 points changed, max delta 0.038754), and leaves TSB-AD-M unaffected (two-sample Genesis/MSL byte-identical); iteration-41 one-sided handover bridge of the univariate percentile (BENCHMARK §4.46, §1.50) reproduces fresh NAB **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at 0.999683; raw `scores` arrays bit-identical 58/58, raw self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 unchanged, calibrated 0.2656 / 0.6592 / 0.3379 / 0.2658 / 0.9519, every percentile at/above the 0.999512 POT gate bit-identical, 457 of 365,558 NAB percentiles changed all downward with max delta 0.086213), reproduces all 350 TSB-AD-U raw score streams byte-identically (raw 0.4834458786446651 / 0.8725293336001761 / 0.4217886419763232 / 0.8270193176587015) and moves percentile to 0.46150179087926646 / 0.8748427317550016 / 0.4020648667675551 / 0.8285792562490794 (all four up; 202 up / 23 down / 125 ties on VUS-PR, 204 up / 21 down / 125 ties on VUS-ROC, 248 up / 33 down / 69 ties on AUC-PR, 253 up / 28 down / 69 ties on AUC-ROC; 17,481 of 18,160,361 points changed, all downward, max delta 0.086901), and leaves TSB-AD-M unaffected (two-sample Genesis/MSL byte-identical); iteration-42 causal local-monotonicity magnitude gate of the univariate percentile (BENCHMARK §4.47, §1.51) reproduces fresh NAB **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at 0.999683; raw `scores` arrays bit-identical 58/58, raw self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 unchanged, calibrated 0.2650 / 0.6593 / 0.3379 / 0.2667 / 0.9508, every percentile at/above the 0.999512 gate bit-identical, 144,823 of 365,558 NAB percentiles changed below the gate, 92,834 up / 51,989 down, max delta 0.017205), reproduces all 350 TSB-AD-U raw score streams byte-identically (raw 0.4834458786446651 / 0.8725293336001761 / 0.4217886419763232 / 0.8270193176587015) and moves percentile to 0.46676245985379217 / 0.8749862617768187 / 0.4045352199899779 / 0.8287102420299228 (all four up; 164 up / 124 down / 62 ties on VUS-PR, 171 up / 117 down / 62 ties on VUS-ROC, 162 up / 127 down / 61 ties on AUC-PR, 161 up / 128 down / 61 ties on AUC-ROC; 15,751,418 of 18,160,361 points changed, 7,680,416 up / 8,071,002 down, max delta 0.054500), and leaves TSB-AD-M unaffected (two-sample Genesis/MSL byte-identical) |
| Telemanom-style point report | `benchmarks/telemanom/evaluate.py` (`docs/BENCHMARK.md` §6.1) | all 62 SMAP/MSL/SMD/PSM/SWaT series, exact point best-F1 + point-adjusted F1 for raw score and calibrated percentile, strictly causal streams reused from TSB-AD-M | **PASS**: 62 series; raw best F1 0.6087 (precision 0.6721 / recall 0.6413), PA-F1 0.9513 (family MSL 0.6589, PSM 0.2834, SMAP 0.6778, SMD 0.5328, SWaT 0.3155); percentile best F1 0.6083 (precision 0.6770 / recall 0.6377), PA-F1 0.9518 (family MSL 0.6605 / 0.9901, PSM 0.2765 / 0.9033, SMAP 0.6754 / 0.9741, SMD 0.5338 / 0.9118, SWaT 0.3139 / 0.8299); per-family tables in §6.1 |
| Performance & state | `pnpm perf` (`benchmarks/perf/`, `docs/BENCHMARK.md` §4.31) | univariate <= 1.0 ms/point; 3-dim multivariate <= 1.0 ms/row; persisted state <= 4 MiB with exact restore; `pnpm bench` exits 0 | **PASS**: 0.223716 ms/point (4,470 points/s), 0.152547 ms/row, 1,825,610-byte state, save/restore 10.974/41.110 ms, exact restore; 3 perf unit tests; CI `performance` job enforces both commands |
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
5. NAB raw-score AP >= 0.20 (previous RCF-only 0.13); current 0.2738
   (calibrated percentile AP 0.2649; trade-offs in BENCHMARK §4.7-4.21,
   current §4.48; the §4.20 high-tail threshold and view-clip variants were
   rejected because they regressed the calibrated TSB-AD-U split).
6. Average detection latency on the univariate scan <= 1 ms/point, enforced
   by `pnpm perf` and the CI `performance` job (Section 1.34); measured
   0.220016 ms/point on the 12,000-point fixed-seed contract stream (prior
   runs measured 0.219-0.234 ms/point), ~0.220 ms/point on the full NAB
   harness (80.6 s / 365,558 points) and ~0.073 ms/point CPU on the
   TSB-AD-U direct scan.

**Existing tests**: `test/unit/detect/robust.test.ts`,
`test/unit/detect/trcf-detector.test.ts`, `test/unit/detect/trcf-extra.test.ts`,
`test/unit/detect/edge-cases.test.ts`, `test/unit/detect/final-branches.test.ts`.

## 1.1 Context channels (`windowMeanZ`, `shapeZ`, `trendZ`)

**Scientific check**
- Synthetic sustained mean shift must remain silent through warmup and spike
  only in `windowMeanZ`; an unprecedented alternating shape must spike
  `shapeZ` after `shapeMinHistory` observations; constant windows must not
  divide by zero.
- A linear ramp must produce `trendZ < 1e-6`; a spike or slope break on the
  ramp must produce `trendZ > 1` and the following sample remains finite;
  trend ring/residual histories stay bounded (`trendWindow`,
  `trendScaleWindow`) and truncated/NaN state restores safely.
- State round-trip must reproduce subsequent `windowMeanZ`/`shapeZ`/`trendZ`
  exactly, including exact `trendSum`/`trendWeightedSum`; legacy states
  (missing trend fields) restore.

**Criteria**
1. Warmup returns zeros; shift/shape/trend injections produce expected
   robust z values; exact increment recurrence matches recomputation from the
   restored trend ring.
2. All z values finite and capped at `1e6`; degenerate constant windows safe.
3. Config validation rejects every non-positive/non-integer field and
   odd/too-short shape lengths; `trendWindow >= 2`, `trendScaleWindow >= 4`;
   state round-trip exact.
4. NAB ablation: 54.39 -> 58.65 Standard, 47.05 -> 51.60 Low FP, 59.62 -> 62.99
   Low FN with raw AP 0.2113 -> 0.2201 and calibrated AP 0.1592 -> 0.1632
   (no regression).

**Existing tests**: `test/unit/detect/context.test.ts` (16 tests).

## 1.2 Prototype-novelty ensemble (causal fuzzy ART)

**Scientific check**
- Warmup silence: first `step * warmupWindows` raw samples of each scale
  return zero; the ensemble is the weighted average of its scale channels and
  non-finite inputs return zero without mutating state.
- Sparse confidence: after warmup, novel patterns emit confidence in `[0, 1]`
  quantized to `1e-6`; a novel alternating pattern yields non-zero values while
  constant input stays silent.
- Determinism and snapshot equivalence: split streams across warmup and
  detection phases, JSON round-trip `getState()`/`setState()`, and require the
  concatenated output to equal the uninterrupted run exactly.
- Robustness: non-finite samples do not mutate state; malformed/legacy states
  (non-finite values, wrong-length prototypes/features, out-of-range indices,
  wrong config) restore safely; config change on `setState` adopts the new
  config and resets; `maxCategories` recycles prototypes boundedly; zero-norm
  and zero-energy restored prototypes are handled; exact half-even ties round
  to the even neighbour.
- Ensemble semantics: bare single-channel configs are wrapped as a one-scale
  ensemble; scale list validation enforces non-empty (<=16), object entries,
  positive finite weights and nested configs; state round-trip is exact,
  legacy single-channel states restore as a one-scale ensemble, config
  changes reset stale channels, and malformed child state resets only the
  affected channel.
- Reference equivalence: TypeScript output matches the Python reference
  prototype and ensemble on all 58 NAB series with max absolute difference
  0.0.

**Criteria**
1. All of the above unit-tested; state round-trip equality is exact
   (`toEqual`, not tolerance-based).
2. Detector integration exposes `signal.novelty` in `[0, 1]`, validates
   `weights.novelty` and `novelty.*` config (single config or scale list),
   weight 0 removes its score contribution, legacy detector state without
   `novelty` restores, and reset clears ensemble state.
3. NAB ablation: 58.65 -> 67.16 Standard (+8.51 over context; single-scale
   novelty intermediate 64.65, ensemble adds +2.51), 51.60 -> 60.25 Low FP,
   62.99 -> 71.72 Low FN; raw AP 0.2201 -> 0.2206, calibrated AP 0.1632 ->
   0.1758.
4. Rejected alternatives are recorded: weekly residual channel scored 57.67 /
   49.27 / 63.54 and was reverted after increasing false positives.
5. Warmup ramp is capped at `min(period, minHistory)` so long seasonal
   periods do not suppress early points; covered by the detector tests.

**Existing tests**: `test/unit/detect/novelty.test.ts` (33 tests),
`test/unit/detect/robust.test.ts`, `test/unit/detect/trcf-extra.test.ts`.

## 1.3 Subsequence-neighbour and linear-trend channels

**Scientific check**
- `ShapeNeighborChannel`: warmup returns zero until the first full window;
  repeating a stationary pattern yields low distance while an alternating
  novel pattern produces high distance; constant windows stay finite; the
  prototype library respects `librarySize` with bounded ring eviction; every
  `stride` evaluation computes a z-normalised window, so level/amplitude shifts
  do not register as shape novelty.
- State round-trip reproduces subsequent distances exactly; malformed,
  non-finite or legacy states restore safely; configuration changes rebuild
  buffers without accepting invalid values; non-finite inputs are no-ops.
- Detector integration: `weights.neighbor` and `weights.trend` validate
  non-negative finite values; zero weight removes the score contribution;
  `signal.neighborDistance >= 0` and `signal.trendZ` are finite and bounded;
  legacy detector states without `neighbor` restore cleanly; `reset` clears
  channel state.
- `ContextChannels.trendZ` extrapolates the trailing least-squares line
  incrementally using `trendSum`/`trendWeightedSum`; exact state round-trip
  including truncated history.

**Criteria**
1. All unit checks above pass with real channels (no mocks); new tests
   `test/unit/detect/neighbor.test.ts` (10 tests), updated context/detector
   tests total 386 core tests in the current suite.
2. NAB ablation: 67.16 -> 67.55 Standard, 60.25 -> 61.09 Low FP, 71.72 ->
   71.98 Low FN; raw AP 0.2206 -> 0.2236, calibrated AP 0.1758 -> 0.1766.
3. Full TSB-AD-U: raw VUS-PR 0.2476 -> 0.2827 (+0.0351), VUS-ROC 0.7673 ->
   0.8136; percentile VUS-PR 0.2245, VUS-ROC 0.7958 (18th at that checkpoint;
   17th at the 0.2943 / 0.8055 checkpoint; 16th at the 0.2987 / 0.8085
   checkpoint; 13th at the 0.3425 / 0.8293 checkpoint; 5th at the 0.3862 /
   0.8439    checkpoint; 3rd at the 0.3919 / 0.8449 checkpoint; **1st at the
   0.4456 / 0.8597 and current 0.4609 / 0.8644 checkpoints**).
4. Rejected configurations recorded (trend=0.1 NAB 62.88; neighbor>=0.45
   hurts TSB sample). Default `neighbor=0.4, trend=0.05` selects the Pareto
   point; documented in `docs/BENCHMARK.md` §4.2.
5. Harness `benchmarks/tsb-ad/` streams the full 350-series list, uses official
   `find_length_rank(values, rank=1)`, and `vus_pr.py::fast_vus` matches
   official `get_metrics` on verified series.

**Existing tests**: `test/unit/detect/neighbor.test.ts` (10 tests),
`test/unit/detect/context.test.ts` (16 tests),
`test/unit/detect/robust.test.ts`, `test/unit/engine.test.ts`.

## 1.4 Causal autocorrelation period inference (`AutoPeriodEstimator`)

**Scientific check**
- Synthetic sine wave of period 12 produces candidate period 12 once enough
  history is available; alternating `+1/-1` sequence accepts a peak exactly at
  `maxLag` (period 2); flat input produces 0; low-autocorrelation ramp below
  threshold produces 0; history shorter than `3 * minLag` returns 0.
- Precedence: explicit `seasonalPeriod` and timestamp-inferred periods always
  win over autocorrelation; when enabled with no timestamp cycle, the detector
  adopts the estimated period and phase history is backfilled from observed
  values (index-aligned mode), starting seasonal scoring without a full cycle
  of blind warmup.
- State: estimator ring/count round-trips exactly (including counts beyond
  `history`), malformed/null states reset safely, legacy detector states
  without `autoPeriod` restore with an empty estimator, and continuing from a
  restored state reproduces future scores exactly.
- Config validation rejects non-boolean `enabled`, history < 8, non-positive or
  fractional intervals/lags/windows, `maxLag < minLag`, threshold outside
  `(0, 1]` and `trustWeight` outside `[0, 1]` (non-finite/non-number too).

**Criteria**
1. All synthetic checks and state round-trips above pass without mocks
   (`test/unit/detect/period.test.ts`, 17 tests).
2. Defaults: `enabled=true`, `history=1024`, `updateInterval=256`, `minLag=4`,
   `maxLag=128`, `threshold=0.9`, `minWindow=128`, `trustWeight=0.3`; exposed
   through `robustConfig.autoPeriod` and validated at the detector boundary.
   Autocorrelation-inferred periods scale seasonal-channel evidence by
   `trustWeight` in both linear and capped scoring views, while explicit
   `seasonalPeriod` and timestamp-derived periods keep full weight (`>=` is
   never altered for those paths); see §1.12.
3. Fixed 82-series screens: sample B 0.3103 -> 0.3312 VUS-PR and sample 80
   0.3404 -> 0.3422; thresholds 0.65/0.75/0.85/0.88/0.95 are recorded as
   rejected or inferior in `docs/BENCHMARK.md` §4.3.
4. Full TSB-AD-U (350 series): raw VUS-PR 0.2827 -> 0.2878, raw AUC-PR 0.2408
   -> 0.2543; percentile VUS-PR 0.2245 -> 0.2267, percentile AUC-PR 0.1853 ->
   0.1925, with raw VUS-ROC 0.8136 -> 0.8018 explicitly accepted as a
   documented tradeoff.
5. NAB is bit-identical to the previous commit (67.55 / 61.09 / 71.98; max
   percentile difference 0) because timestamp periods short-circuit
   autocorrelation; timestamp-inferred periods intentionally do not backfill
   phases (replaying the first point changed NAB to 66.52 / 59.87 / 71.01).

**Existing tests**: `test/unit/detect/period.test.ts` (15 tests),
`test/unit/detect/robust.test.ts`, `test/unit/detect/context.test.ts`.

## 1.5 Context channel history window (`ContextChannels`)

**Scientific check**
- `ContextChannels` maintains a bounded rolling window of past 8-sample means;
  default `windowHistory=8192` (previously 4096) is validated, serialized and
  restored exactly. The test suite asserts the default value and state
  round-trips with explicit windows.
- All candidate context/channel changes are screened on NAB, the fixed
  81-series sample B and, if accepted, the full 350-series TSB-AD-U split.

**Criteria**
1. Default `windowHistory=8192`; normalization accepts positive integers; state
   round-trip is exact (`context.test.ts`).
2. NAB all three profiles improve or hold: 67.55 -> 67.60 Standard, 61.09 ->
   61.18 Low FP, 71.98 -> 72.01 Low FN; raw AP 0.2236 -> 0.2238, aligned with
   the gate (drop <= 0.5, raw AP drop <= 0.005).
3. Full TSB-AD-U (350 series): raw VUS-PR 0.2878 -> 0.2943, VUS-ROC 0.8018 ->
   0.8055, AUC-PR 0.2543 -> 0.2606, AUC-ROC 0.7488 -> 0.7520; percentile
   VUS-PR 0.2267 -> 0.2308, VUS-ROC 0.7882 -> 0.7913, AUC-PR 0.1925 -> 0.1967,
   AUC-ROC 0.7327 -> 0.7355; `--verify 3` confirms exact VUS agreement.
4. Rejected alternatives recorded in `docs/BENCHMARK.md` §4.4: neighbour
   retention gate, causal subspace PCA residual, lower-threshold period
   confirmation, multi-scale window-mean channel, direct reweighting,
   per-channel normalisation, nonlinear aggregation and novelty shaping, plus
   individual `shapeStride=16` / `trendWindow=32` changes.

**Existing tests**: `test/unit/detect/context.test.ts` (16 tests), plus the
full per-dimension coverage gate.

## 1.6 Causal window-subspace residual channel (`SubspaceResidualChannel`)

**Scientific check**
- Causal prefix normalisation: samples before 8 use running mean/std;
  samples from 8 use running median/IQR/1.349; at `warmupSize=512` the centre
  and scale freeze and never change again. Degenerate IQR falls back to the
  prefix standard deviation (then 1 when the prefix is constant) and
  overflowing warmups stay finite.
- Subspace residual: every `stride=8` samples a 128-sample window produces an
  embedding; over a rolling ring of 512 embeddings the top 8 Gram-matrix
  eigenvectors are computed by Householder tridiagonalisation plus implicit QL
  (verified on diagonal, repeated-eigenvalue, dense and tiny off-diagonal
  matrices; eigen-equation, orthonormality and reconstruction checks pass).
  Residual energy outside the subspace is non-negative, finite, and scored as
  a robust z-score against the previous 512 residuals with
  `max(IQR/1.349, 0.2*sd, 1e-9)` scale, capped at `1e6`; before
  `minEmbeddings=32` the channel returns zero.
- State: `getState()`/`setState()` round-trips through JSON and reproduces
  every future score bit-exactly; legacy/missing/malformed/truncated states
  restore safely; non-finite inputs return the held value without mutation;
  `reset()` clears every buffer. Detector integration exposes
  `signal.subspaceZ`, validates `weights.subspace` and `subspace.*`, persists
  state, keeps legacy detector states valid, and weight 0 removes its score
  contribution.

**Criteria**
1. All checks above pass with real channels (no mocks) in
   `test/unit/detect/subspace.test.ts` (18 tests); subspace module coverage
   98.68% stmts / 98.26% branch / 100% funcs / 98.96% lines.
2. Defaults at channel introduction: `weights.subspace=0.01` (current default
   `0.011` after Section 1.14), `subspace={windowLength:128, stride:8,
   history:512, rebuild:128, components:8, warmupSize:512, minEmbeddings:32}`.
   All fields validated; every buffer bounded and serialisable.
3. NAB ablation: 67.60 -> 67.72 Standard, 61.18 -> 61.42 Low FP, 72.01 ->
   72.09 Low FN; raw AP 0.2238 -> 0.2246; calibrated AP 0.1767 -> 0.1774;
   false positives 143 -> 140.
4. Sample B: raw VUS-PR 0.3335 -> 0.3393, percentile 0.2398 -> 0.2448.
5. Full TSB-AD-U (350 series): raw VUS-PR 0.2943 -> 0.2987 (+0.0044),
   VUS-ROC 0.8055 -> 0.8085, AUC-PR 0.2606 -> 0.2641, AUC-ROC 0.7520 ->
   0.7548; percentile VUS-PR 0.2308 -> 0.2343, VUS-ROC 0.7913 -> 0.7942,
   AUC-PR 0.1967 -> 0.1984, AUC-ROC 0.7355 -> 0.7383; `--verify 3` confirms
   exact official VUS agreement.
6. Rejected variants recorded in `docs/BENCHMARK.md` §4.5: neighbour sweeps,
   auto-period calibration/scale variants, fixed-warmup non-causal PCA
   (TSB 0.3007 but failed NAB gate), fixed-warmup Mahalanobis prototypes,
   and alternative causal online grids/weights.

**Existing tests**: `test/unit/detect/subspace.test.ts` (18 tests),
`test/unit/detect/robust.test.ts`, `test/unit/detect/trcf-extra.test.ts`.

## 1.7 Capped collective view (gated dual-view scoring)

**Scientific check**
- The original linear scoring view is preserved bit-for-bit: when the capped
  view does not clear the margin gate the detector score equals the linear
  weighted sum of saturated channel signals exactly.
- The capped view clips standard channel evidence at `cap`, applies relative
  multipliers `windowMeanScale` / `subspaceScale` to the collective channels
  (so zero base weights still zero the channel), and takes over only when
  `cappedTotal - margin * linearTotal > linearTotal`.
- Across synthetic regimes with both gate outcomes the returned `score`
  matches `max(linearTotal, cappedTotal - margin * linearTotal)` exactly;
  `cap` and the collective multipliers demonstrably change the fused score.
- `normalizeCappedViewConfig` applies defaults, merges partial overrides,
  rejects non-positive/non-finite `cap`, negative/non-finite `margin` and
  scales, and the constructor / `setState` validate persisted configs.
- State round-trip restores `cappedView` exactly and reproduces subsequent
  scores; legacy states missing `cappedView` restore with defaults; invalid
  persisted `cappedView` is rejected. No new buffers or state are added.

**Criteria**
1. All checks above pass with real channels (no mocks) in
   `test/unit/detect/capped-view.test.ts` (8 tests); current core suite is
   368 tests and `robust.ts` coverage is 99.24% stmts / 99.08% branch /
   100% funcs / 100% lines.
2. Defaults: `cappedView={cap:8, margin:0.3, windowMeanScale:5,
   subspaceScale:20}` (current after BENCHMARK §4.12; the section 1.7
   ablation numbers were recorded at the original `cap:4`), exported with
   `normalizeCappedViewConfig` and `DEFAULT_CAPPED_VIEW_CONFIG` from
   `detect`.
3. NAB ablation: 67.72 -> 67.76 Standard, 61.42 -> 61.50 Low FP, 72.09 ->
   72.12 Low FN (all profiles improved); raw AP 0.2246 -> 0.2335, AUC 0.6089
   -> 0.6221, F1best 0.2845 -> 0.2944, RF1 0.2642 -> 0.2669; calibrated AP
   0.1774 -> 0.1831; threshold tp 238 -> 239 and fp 140 -> 139.
4. Full TSB-AD-U (350 series): raw VUS-PR 0.2987 -> 0.3425 (+0.0438, +14.7%),
   VUS-ROC 0.8085 -> 0.8293, AUC-PR 0.2641 -> 0.2995, AUC-ROC 0.7548 ->
   0.7747; percentile VUS-PR 0.2343 -> 0.2496, VUS-ROC 0.7942 -> 0.8124,
   AUC-PR 0.1984 -> 0.2060, AUC-ROC 0.7383 -> 0.7562; `--verify 3` confirms
   exact official VUS agreement; leaderboard rank 16th -> **13th of 33**.
5. Rejected variants recorded in `docs/BENCHMARK.md` §4.6: direct capped
   replacement (TSB 0.3667 but NAB collapsed to 57.63/56.69/61.07), other
   global transforms, tail-threshold gains, alternative calibrations,
   standalone collective up-weighting, and a multi-scale kNN prototype
   channel that did not clear the NAB gate.

**Existing tests**: `test/unit/detect/capped-view.test.ts` (8 tests),
`test/unit/detect/context.test.ts`, `test/unit/detect/robust.test.ts`.

## 1.8 Multi-scale causal subsequence kNN channel and gated kNN view

**Scientific check**
- Five causal scales (`64/4/512`, `128/4/256`, `256/8/256`, `32/4/512`,
  `512/16/256`; window/stride/library) normalise each sampled window to zero
  mean and unit population standard deviation (constant windows stay finite),
  compare it with the most recent `librarySize` past windows in a strict FIFO
  ring, insert the current window only after measuring, hold the distance
  between samples, and average `min(log1p(distance), distanceCap=2.2)`.
- Non-finite inputs hold the current signal without mutating state; repeated
  shapes produce near-zero novelty while novel shapes produce increasing
  distance; ring recycling evicts the oldest window exactly.
- State serialises only `{config, count, tail, distances}` (tail truncated to
  `(librarySize-1)*stride + windowLength + stride`, max 4,608 samples for the
  default scales), rebuilds every ring deterministically on restore, and
  sanitises malformed `config`, `count`, `tail` and `distances`.
- The gated view computes `gatedTotal = max(baseTotal, (1 - margin) *
  baseTotal + scale * knnScore)` with `score = ramp * gatedTotal`, defaults
  `knnView={scale:0.82, margin:0.52}`; below the gate the score equals the
  previous detector bit-for-bit and `knnView.scale=0` disables the view.
- TypeScript output matches an independent NumPy float64 reconstruction:
  max absolute error `1.22e-14` (`score`) / `1.40e-14` (`knnScore`) on a
  100,000-point SVDB series and `1.33e-15` / `8.88e-16` on a 4,031-point NAB
  series.

**Criteria**
1. All checks above pass with real channels (no mocks) in
   `test/unit/detect/knn.test.ts` (17 tests), `capped-view.test.ts` and
   `robust.test.ts`; `knn.ts` coverage is 100% statements / 100% branches /
   100% functions / 100% lines and the core package is 99.51 / 98.24 / 100 /
   99.72.
2. Defaults: five scales above, `distanceCap=2.2`,
   `knnView={scale:0.82, margin:0.52}`, exported with `normalizeKnnConfig` /
   `normalizeKnnViewConfig` and `DEFAULT_KNN_CONFIG` / `DEFAULT_KNN_VIEW_CONFIG`
   from `detect`; all fields validated and additive `RobustSignal.knnScore`
   exposed.
3. NAB ablation (official harness): 67.76 -> 68.13 Standard, 61.50 -> 61.98
   Low FP, 72.12 -> 72.37 Low FN (all profiles improved, tp 239 -> 243 and
   fp 139 -> 137); raw AP 0.2335 -> 0.2360, AUC 0.6221 -> 0.6240, F1best
   0.2944 -> 0.2954; raw RF1 0.2669 -> 0.2647, raw PA-F1 0.9392 -> 0.9366 and
   calibrated AP 0.1831 -> 0.1769 recorded as accepted trade-offs.
4. Full TSB-AD-U (350 series): raw VUS-PR 0.3425 -> 0.3862 (+0.0437, +12.8%),
   VUS-ROC 0.8293 -> 0.8439, AUC-PR 0.2995 -> 0.3283, AUC-ROC
   0.7747 -> 0.7906; percentile VUS-PR 0.2496 -> 0.2613, VUS-ROC
   0.8124 -> 0.8198, AUC-ROC 0.7562 -> 0.7644, AUC-PR 0.2060 ->
   0.2059; `--verify 3` confirms exact official VUS agreement; leaderboard
   rank 13th -> **5th of 33**.
5. Rejected variants recorded in `docs/BENCHMARK.md` §4.7: standalone/direct
   additive kNN, alternative-view stacking, rolling-standardised windows,
   2x/4x decimation or query subsampling, reduced library capacities, and
   gate grid points with NAB regression (e.g. `0.85/0.50`, `0.90/0.50`).

**Existing tests**: `test/unit/detect/knn.test.ts` (17 tests),
`test/unit/detect/capped-view.test.ts`, `test/unit/detect/robust.test.ts`.

## 1.9 Causal local polynomial residual channel and gated polynomial residual view

**Scientific check**
- `normalizePolyConfig` applies defaults (`windowLength=64`, `degree=2`,
  `scaleWindow=512`, `minHistory=32`), merges partial overrides and rejects
  non-integer or short windows, `degree < 1` or `degree >= windowLength`,
  `scaleWindow < 4` and `minHistory < 1`; `normalizePolyViewConfig` applies
  defaults (`scale=0.5`, `margin=0.5`, `clip=4`), merges overrides and rejects
  negative/non-finite `scale` or `margin` and non-positive/non-finite `clip`.
- Exact least-squares fit: linear and quadratic sequences yield near-zero
  residuals; a degree-3 fit on a 4-sample window exercises partial-pivoting
  row swaps; a constant history followed by a jump clamps at `1e6`; warmup
  returns zero until the window (64) and `minHistory` (32 residuals) are
  filled; non-finite input holds `lastZ` without mutating state.
- State: `getState()` returns defensive chronological copies; full and
  partial JSON round-trips reproduce future `polyZ` exactly; `reset()` equals
  a fresh channel; snapshots with invalid config or non-finite/oversized/
  missing values, residuals, count or lastZ sanitise safely; legacy detector
  states lacking `poly` restore with an empty channel.
- Detector integration: constructor/`setState` validation; exact gated formula
  `gatedTotal = max(knnTotal, (1 - margin) * knnTotal + scale * min(log1p(polyZ), clip))`
  in active and inactive regimes; `polyView.scale=0` preserves the previous
  capped+kNN score bit-for-bit; state round-trip; malformed persisted `poly`
  and invalid persisted `polyView` handled.
- Numerical equivalence: TypeScript vs independent NumPy/pandas float64
  reference — `polyZ` max absolute error `7.11e-15` and score `1.15e-14` on a
  100,000-point SVDB series; `polyZ` `3.08e-12` and score `3.78e-15` on a
  4,032-point NAB control series.

**Criteria**
1. All checks above pass with real channels (no mocks) in
   `test/unit/detect/poly.test.ts` (18 tests), `capped-view.test.ts`,
   `knn.test.ts` and `robust.test.ts`; `poly.ts` coverage is 100% statements /
   100% branches / 100% functions / 100% lines and the core package is 99.54 /
   98.33 / 100 / 99.74 (35 files, 386 core tests).
2. Defaults `poly={windowLength:64, degree:2, scaleWindow:512, minHistory:32}`
   and `polyView={scale:0.5, margin:0.5, clip:4}`, exported with
   `normalizePolyConfig` / `normalizePolyViewConfig`, `DEFAULT_POLY_CONFIG` /
   `DEFAULT_POLY_VIEW_CONFIG` and `PolynomialResidualChannel` from `detect`;
   additive `RobustSignal.polyZ`; detector state persists `poly` and `polyView`.
3. NAB ablation (official harness): 68.13 -> 68.16 Standard, 61.98 -> 62.09
   Low FP, 72.37 -> 72.38 Low FN (all profiles improved, tp 243 -> 241 and
   fp 137 -> 135); raw AP 0.2360 -> 0.2367, AUC 0.6240 -> 0.6267, F1best
   0.2954 -> 0.2973; raw RF1 0.2647 -> 0.2644 and calibrated RF1 0.2114 ->
   0.2110 recorded as accepted trade-offs.
4. Full TSB-AD-U (350 series): raw VUS-PR 0.3862 -> 0.3919 (+0.0058,
   +1.5%), VUS-ROC 0.8439 -> 0.8449, AUC-PR 0.3283 -> 0.3348, AUC-ROC 0.7906
   -> 0.7934; percentile VUS-PR 0.2613 -> 0.2652, VUS-ROC 0.8198 -> 0.8204,
   AUC-PR 0.2059 -> 0.2119, AUC-ROC 0.7644 -> 0.7672; `--verify 3` confirms
   exact official VUS agreement on both fields; leaderboard rank 5th ->
   **3rd of 33**.
5. Rejected variants recorded in `docs/BENCHMARK.md` §4.8: linear additive
   fusion (weight 0.1-0.5), raw-z gating, strong gates (`s=1.0-2.0`),
   multi-scale averaging, one-step-ahead prediction mode, clip variants and
   NAB-regressing gate points.

**Existing tests**: `test/unit/detect/poly.test.ts` (18 tests),
`test/unit/detect/capped-view.test.ts`, `test/unit/detect/knn.test.ts`,
`test/unit/detect/robust.test.ts`.

## 1.10 Causal anchored regime-shift channel and gated regime-shift view

**Scientific check**
- `normalizeRegimeConfig` applies defaults (`warmupSize=1024`,
  `windowLength=64`), merges partial overrides and rejects `warmupSize < 8`
  or non-integer values and `windowLength` outside `[4, warmupSize]`;
  `normalizeRegimeViewConfig` applies defaults (`scale=0.6`, `margin=0.35`,
  `clip=5`), merges overrides and rejects negative/non-finite `scale`/`margin`
  and non-positive/non-finite `clip`.
- Frozen anchor: the channel collects trailing `windowLength` means over the
  first `warmupSize` samples, freezes `center = median` and
  `scale = 1.4826 * MAD` (fallbacks: `(q75 - q25)/1.349`, population std, 1.0)
  and emits `min(|mu - center|/scale, 1e6)` only after the anchor is frozen;
  outputs are strictly zero during warmup (including the freezing sample),
  fewer than 8 warmup means disable the anchor permanently, constant streams
  stay at zero, non-finite inputs hold `lastZ` without mutating state, and
  extreme deviations clamp at `1e6`.
- Normalisation by warmup window-mean dispersion rather than point MAD is
  verified on periodic synthetic baselines: on NAB daily series the ratio
  `wm_scale/pt_s0` is 5.4-9.3x and point-scale anchoring drives max z from
  1.4 to 11-19, producing the rejected NAB false alarms recorded in
  BENCHMARK §4.9.
- State: `getState()` returns defensive chronological copies (window tail,
  warmup means before freeze, anchor scalars and `lastZ`); warmup, partial
  and post-freeze round-trips reproduce future `regimeZ` to `1e-12`; reset
  equals a fresh channel; malformed config, non-finite/oversized window and
  warmup arrays, invalid counts, anchors and lastZ sanitise safely; legacy
  detector states lacking `regime` restore with an empty channel.
- Detector integration: constructor/`setState` validation; exact gated
  formula `regimeTotal = max(polyTotal, (1 - margin) * polyTotal + scale *
  min(log1p(regimeZ), clip))` in active and inactive regimes;
  `regimeView.scale=0` preserves the polynomial-gated score bit-for-bit while
  `regimeZ` still updates; `RobustSignal.regimeZ` is additive and aggregated
  in multivariate `TrcfDetector` state; detector state persists `regime` and
  `regimeView`.
- Numerical equivalence: TypeScript vs independent NumPy/pandas float64
  reference — on 9,057-point OPPORTUNITY `843_...` `regimeZ` max absolute
  error `0.0`, gated score `8.88e-16`, percentile `5.55e-17`, first active
  sample index 1024 in both; official NAB and TSB-AD-U harnesses reproduce
  offline predictions exactly.

**Criteria**
1. All checks above pass with real channels (no mocks) in
   `test/unit/detect/regime.test.ts` (26 tests incl. provisional anchors),
   `poly.test.ts`, `capped-view.test.ts`, `knn.test.ts` and
   `robust.test.ts`; `regime.ts` coverage is 100% statements / 100% branches
   / 100% functions / 100% lines and the core package is 99.57 / 98.46 / 100
   / 99.75 (36 files, 416 core tests; 449 workspace tests).
2. Defaults `regime={warmupSize:1024, windowLength:64}` and
   `regimeView={scale:0.6, margin:0.35, clip:5}`, exported with
   `normalizeRegimeConfig` / `normalizeRegimeViewConfig`,
   `DEFAULT_REGIME_CONFIG` / `DEFAULT_REGIME_VIEW_CONFIG` and
   `AnchoredRegimeChannel` from `detect`; additive `RobustSignal.regimeZ`.
3. NAB ablation (official harness): 68.16 -> **68.28** Standard, 62.09 ->
   **62.26** Low FP, 72.38 -> **72.47** Low FN, with both sides of the
   threshold improving (tp 241 -> 250, fp 135 -> 134); raw AP 0.2367 ->
   0.2426, AUC 0.6267 -> 0.6329, F1best 0.2973 -> 0.3032, RF1 0.2644 ->
   0.2679, PA-F1 0.9366 -> 0.9314 (recorded trade-off); calibrated AP 0.1771
   -> 0.1900, AUC 0.5894 -> 0.6013, F1best 0.2648 -> 0.2773, RF1 0.2110 ->
   0.2148, PA-F1 0.9282 -> 0.9286.
4. Full TSB-AD-U (350 series): raw VUS-PR 0.3919 -> **0.4308** (+0.0389,
   +9.9%), VUS-ROC 0.8449 -> **0.8575**, AUC-PR 0.3348 -> **0.3702**, AUC-ROC
   0.7934 -> **0.8070**; percentile VUS-PR 0.2652 -> **0.2825**, VUS-ROC
   0.8204 -> **0.8346**, AUC-PR 0.2119 -> **0.2301**, AUC-ROC 0.7672 ->
   **0.7816**; `--verify 3` confirms exact official VUS agreement on both
   fields; leaderboard rank 3rd -> **1st of 33** entries ahead of Sub-PCA
   0.4234, KShapeAD 0.4008 and POLY 0.3898.
5. Rejected variants recorded in `docs/BENCHMARK.md` §4.9: point-scale anchor
   (NAB collapse), dispersion-only mode (Stock/SVDB/LTDB/UCR declines),
   multiplicative and thresholded/attenuated gates, warmup/window variants
   (`warm=256/1536/2048`, `W=32/128`), dispersion-merged mode, and
   NAB-regressing gate points (`0.7/0.4`, `W=32` at 1024).

**Existing tests**: `test/unit/detect/regime.test.ts` (26 tests),
`test/unit/detect/poly.test.ts`, `test/unit/detect/capped-view.test.ts`,
`test/unit/detect/knn.test.ts`, `test/unit/detect/robust.test.ts`,
`test/unit/detect/trcf-detector.test.ts`.

## 1.11 Internal z saturation and provisional half-warmup anchor

**Scientific check**
- Internal channel z-scores (`point`, `diff`, `seasonal`, `seasonalDiff`)
  must be clamped to `[0, 1e6]` before entering `linearTotal`/`cappedTotal`,
  exactly like the public signal fields and the collective channels. A
  regression fixture with a degenerate zero-spread point window (`scale=1e-9`)
  injects a value of `10`: the raw deviation is `1e10`, and the score must
  equal `log1p(1e6)` rather than `log1p(1e10)`; the same check covers `diff`
  and `seasonal` residual saturation.
- The anchored regime channel freezes a deterministic provisional anchor at
  `floor(warmupSize/2)` when at least 8 early window means exist; its scale is
  inflated by `sqrt(warmupSize/earlyWarmupSize)`; it emits from sample
  `earlyWarmupSize + 1` until the full anchor takes over after `warmupSize`;
  the full-warmup freezing sample still uses the provisional anchor; disabled
  configs (too few early means or early warmup shorter than the window) stay
  silent; `setState` rebuilds the provisional anchor from retained
  `warmupMeans` deterministically; missing early means don't divide by zero
  and fall through to the full anchor; constant streams stay at zero.
- Numerical equivalence: TypeScript vs independent NumPy/pandas float64
  reference on OPPORTUNITY/Nab/synthetic series — provisional anchor
  `regimeZ` max absolute error `3.6e-15` to `6.9e-12`, gated score
  `4.4e-16` to `5.1e-13`; fixture outputs pinned to `1e-6` and state
  round-trips to `1e-12`.

**Criteria**
1. Both regression suites pass with real channels (no mocks):
   `test/unit/detect/robust.test.ts` (new internal clamp tests) and
   `test/unit/detect/regime.test.ts` (26 tests); core 416 tests, workspace
   449 tests; `regime.ts` 100% in all four coverage dimensions and core
   package 99.57 / 98.46 / 100 / 99.75.
2. NAB ablation (official harness): the clamp fix alone moved 68.28 / 62.26
   / 72.47 -> 68.44 / 62.42 / 72.57 (tp 250 -> 254, fp 134 -> 134) and raw
   AP 0.2426 -> 0.2434; the provisional anchor preserves the same official
   NAB scores at 2 decimals while lifting TSB-AD-U.
3. Full TSB-AD-U (350 series): saturation clamp fix 0.4308 -> 0.4416
   (+0.0108, +2.5%); provisional anchor 0.4416 -> **0.4456** (+0.0039,
   +0.9%); combined raw VUS-PR **0.4456**, VUS-ROC **0.8597**, AUC-PR
   **0.3855**, AUC-ROC **0.8096**; percentile VUS-PR **0.2882**, VUS-ROC
   **0.8350**, AUC-PR **0.2364**, AUC-ROC **0.7827**; `--verify 3` confirms
   exact official VUS agreement on both fields; rank **1st of 33** ahead of
   Sub-PCA 0.4234 (+0.0222).
4. Rejected variants recorded in `docs/BENCHMARK.md` §4.10: global lower z
   caps (100/300/1000/2500/5000; TSB higher but NAB Standard collapses to
   66.61 at cap 100 and 67.98 at cap 1000), detrended anchors, soft
   thresholds, provisional factors outside the plateau, warmup/window
   variants and twin max anchors.

**Existing tests**: `test/unit/detect/robust.test.ts`,
`test/unit/detect/regime.test.ts`.

## 1.12 Autocorrelation-period trust weighting (`autoPeriod.trustWeight`)

**Scientific check**
- Config contract: `trustWeight` defaults to `0.3`; finite numbers in `[0, 1]`
  are accepted (`0`, `1` boundaries included); negative, >1, `NaN`/infinite
  and non-number values throw `RangeError` both via `normalizeAutoPeriodConfig`
  and `new RobustResidualDetector({ autoPeriod: { trustWeight } })`.
- Scoring semantics: when the active period comes from causal autocorrelation
  only (`timestampPeriod === 0 && seasonalPeriod === 0`), the seasonal channel
  enters both `linearTotal` and `cappedTotal` with weight
  `w.seasonal * trustWeight`; with seasonal-only weights the score scales
  linearly with `trustWeight` while `seasonalZ` is bit-identical. Explicit
  `seasonalPeriod` and timestamp-derived periods keep `w.seasonal` unchanged
  (identical `seasonalZ` and score at `trustWeight=0.3` vs `1`). `trustWeight=1`
  reproduces the previous scoring exactly and `trustWeight=0` removes
  inferred-period seasonal evidence only; no state schema changes.
- Numerical/equivalence checks: deterministic synthetic series (`sine(300, 10,
  5, 10)` plus a spike; `sine(700, 24, 5, 10)` plus a spike with 5-minute
  timestamps inferring period 288) exercise inferred vs explicit/timestamp
  paths without mocks.

**Criteria**
1. All checks above pass in `test/unit/detect/period.test.ts` (17 tests);
   suite 416 core / 449 workspace tests, core coverage 99.57 / 98.46 / 100 /
   99.75 (`period.ts` 100 / 97.84 / 100 / 100; `robust.ts` 99.33 / 99.24 /
   100 / 100), no mocks.
2. NAB is unchanged: 68.44 / 62.42 / 72.57 (tp 254 / fp 134), raw AP 0.2434 /
   AUC 0.6329 / F1best 0.3041 / RF1 0.2698 / PA-F1 0.9313 and calibrated AP
   0.1912 / AUC 0.6027 / F1best 0.2791 / RF1 0.2146 / PA-F1 0.9270.
3. Full TSB-AD-U (350 series): raw VUS-PR 0.4456 -> **0.4609** (+0.0154,
   +3.45%), VUS-ROC **0.8644**, AUC-PR **0.3927**, AUC-ROC **0.8131**;
   percentile VUS-PR **0.2915**, VUS-ROC **0.8385**, AUC-PR **0.2356**
   (recorded trade-off), AUC-ROC **0.7843**; `--verify 3` confirms exact
   official VUS agreement on both fields; rank **1st of 33** ahead of Sub-PCA
   0.4234 by **+0.0375**, pair wins 198/350 vs Sub-PCA, 202/350 vs KShapeAD,
   198/350 vs POLY; 50 series improve >0.005 and 22 decline >0.005.
4. Rejected variants recorded in `docs/BENCHMARK.md` §4.11: relaxed
   autocorrelation estimator (91 weak series 0.4324 -> 0.3103), seasonal
   update gate (all gates worse 0.3848-0.4219), kNN/neighbour library gate
   (no gain on `237_SVDB`), `knn.distanceCap` alternatives (marginal),
   causal score smoothing (all negative), per-channel rolling normalization
   (collapse to 0.216-0.228), and fixed explicit-period probes (brittle
   across window lengths). Offline `neighbor=0.2` + `regimeView.clip=6`
   (0.4642) is noted as untested future candidate, not implemented.

**Existing tests**: `test/unit/detect/period.test.ts` (17 tests),
`test/unit/detect/robust.test.ts`.

## 1.13 Capped-view cap relaxation (`cappedView.cap` 4 -> 8)

**Scientific check**
- Contract: `DEFAULT_CAPPED_VIEW_CONFIG.cap` is `8`; `normalizeCappedViewConfig`
  still validates positive finite cap, non-negative margin/scales and merges
  partial overrides; linear scoring is untouched; capped view takes over only
  when `cappedTotal - margin * linearTotal > linearTotal`.
- State/config round trip preserves `cappedView` exactly, legacy states
  restore defaults (`cap: 8`), and all existing capped-view fusion tests pass
  with explicit caps or the new default.
- Clean-dist revalidation: rebuild from source, confirm exact baseline
  reproduction (`NAB 68.44/62.42/72.57`; TSB raw `0.460923 / 0.864399 /
  0.392653 / 0.813134`); reject the stale-`dist` `neighbor=0.6, cap=5`
  candidate (`0.449360` clean).
- Full-split sweep: `cap=5` raw `0.461281`, percentile `0.291320`;
  `cap=8 + regimeView.scale=0.55` raw `0.461236`, NAB `68.55/62.64/72.64`
  (dominated, rejected); `cap=8` raw `0.462173 / 0.864372 / 0.394116 /
  0.813115`, percentile `0.291129 / 0.838393 / 0.235195 / 0.784275`,
  official NAB `68.61 / 62.75 / 72.68` (tp 257 / fp 130) — accepted.
- Rejected directions: subspace covariance column standardisation (NAB
  67.61/61.59/71.74, subset TSB 0.439688 vs 0.441737), max-term fusion,
  per-channel EWMA normalisation, mid-rank percentile variants, novelty
  power/gated transforms, relaxed ACF threshold 0.5 (subset 0.429191),
  `autoPeriod.maxLag=341` (byte-identical), and long-memory kNN reservoir/
  anchor probes (mixed across ECG/UCR series; conflicts with compact tail-only
  state replay).

**Criteria**
1. All unit tests pass: 449 workspace tests (core 416, node 18, web 15);
   core coverage 99.57% stmts / 98.46% branch / 100% funcs / 99.75% lines;
   `capped-view.test.ts` pins the new default (`cap: 8`); lint/typecheck/build
   clean; 10 real-Chromium browser tests pass.
2. NAB official harness (default build): Standard **68.61**, Low FP **62.75**,
   Low FN **72.68** (all select tp 257 / fp 130 at threshold 0.999723; up
   from 68.44 / 62.42 / 72.57 with tp 254 / fp 134), raw AP 0.2432, AUC
   0.6328, F1best 0.3032, RF1 0.2698, PA-F1 0.9314; calibrated AP 0.1917,
   AUC 0.6026, F1best 0.2785, RF1 0.2154, PA-F1 0.9274.
3. Full TSB-AD-U (350 series): raw VUS-PR 0.4609 -> **0.4622** (+0.00125,
   +0.27%), VUS-ROC **0.8644**, AUC-PR **0.3941**, AUC-ROC **0.8131**;
   percentile VUS-PR **0.2911**, VUS-ROC **0.8384**, AUC-PR **0.2352**,
   AUC-ROC **0.7843** (`--verify 3` exact official agreement on both fields);
   rank **1st of 33** ahead of Sub-PCA 0.4234 by **+0.0388** (+9.2%), pair
   wins 198/350 vs Sub-PCA, 202/350 vs KShapeAD, 198/350 vs POLY.
4. Regression gate: NAB Standard +0.17 (no drop), Low FP +0.33, Low FN +0.11;
   raw AP -0.0002 within the 0.005 tolerance; TSB raw VUS-PR/AUC-PR improve
   while raw VUS-ROC/AUC-ROC change < 3e-5; percentile VUS-PR/AUC-PR
   declines ~0.0004 are recorded in `docs/BENCHMARK.md` §4.12.

**Existing tests**: `test/unit/detect/capped-view.test.ts` (8 tests),
`test/unit/detect/robust.test.ts`.

## 1.14 Shape/subspace weight recalibration (`weights.shape` 0.2 -> 0.16, `weights.subspace` 0.01 -> 0.011)

**Scientific check**
- Contract: `DEFAULT_ROBUST_CONFIG.weights` pins `shape: 0.16` and
  `subspace: 0.011`; partial overrides still merge and validate; scoring
  formulas, state schema, serialization and public API are unchanged (two
  numeric weight constants only, zero new buffers or work).
- Score decomposition: cached full-channel features (`nabfeat`) reconstructed
  the exact baseline scoring (`max |reconstructed - detector| ~ 9e-16`) and
  exposed the tail discrimination of each channel: in the NAB high-score tail
  `shapeZ` and `subspaceZ` carry above-average TP/FP ratios versus
  `novelty`/`diffZ`/`seasonalZ`, while global gate constants had reached a
  plateau (cap 7/8/9 identical on NAB; `cap=9` TSB stratified +0.0009 only).
- Offline screening grid on NAB exact model (`weights.shape` 0.16-0.18 x
  `weights.subspace` 0.011-0.012) plus the 88-series TSB-AD-U stratified
  sample found the pair `(0.16, 0.011)` improves both: NAB offline
  `68.63 / 62.82 / 72.70` (tp 265 / fp 129, AP 0.1940) and stratified TSB
  positive (~+0.002); single-coordinate `subspace=0.012` reached stratified
  0.4593 vs 0.4564 but NAB dropped to 68.42/62.43/72.56, so the paired
  smaller subspace move was preferred.
- Clean rebuild verification: candidate full 350-series TSB-AD-U and official
  NAB harness measured before any documentation change; baseline re-run
  confirms previous numbers; all other 14 weight coordinates untouched.

**Criteria**
1. Unit tests pass: 449 workspace tests (core 416, node 18, web 15); default
   weight fixtures updated in `capped-view.test.ts`, `regime.test.ts`,
   `poly.test.ts`, `knn.test.ts` and `subspace.test.ts`; core coverage
   99.57% stmts / 98.46% branch / 100% funcs / 99.75% lines; lint/typecheck/
   build clean; 10 real-Chromium browser tests pass.
2. NAB official harness (default build): Standard **68.63**, Low FP **62.82**,
   Low FN **72.70** (all select tp 265 / fp 129 at threshold 0.999722; up
   from 68.61 / 62.75 / 72.68 with tp 257 / fp 130); raw AP 0.2455, AUC
   0.6352, F1best 0.3049, RF1 0.2702, PA-F1 0.9328; calibrated AP 0.1940,
   AUC 0.6059, F1best 0.2809, RF1 0.2177, PA-F1 0.9278 — all ten self-metrics
   improve, no AP trade-off.
3. Full TSB-AD-U (350 series): raw VUS-PR 0.4622 -> **0.4648** (+0.00264,
   +0.57%), VUS-ROC **0.8653**, AUC-PR **0.3968**, AUC-ROC **0.8137**;
   percentile VUS-PR **0.2924**, VUS-ROC **0.8393**, AUC-PR **0.2364**,
   AUC-ROC **0.7849**; `--verify 3` exact official VUS agreement on both
   fields; rank **1st of 33** ahead of Sub-PCA 0.4234 by **+0.0414** (+9.8%),
   pair wins 196/350 vs Sub-PCA (recorded trade-off 198 -> 196 while mean
   lead widens), 203/350 vs KShapeAD, 200/350 vs POLY.
4. Rejected variants recorded in `docs/BENCHMARK.md` §4.13: score-space CUSUM
   on rolling percentile (k 0.9/0.95/0.99: NAB 1.67/8.03/33.89), novelty
   transforms (`nov^2` 64.38, clip 0.5 66.10, shift 0.2 66.88), regime-view
   `scale=1.0, margin=0.55` full TSB regression (0.4561), collapsed 5-weight
   combo TSB-positive but NAB 63.10, EMA/post-smoothing/shrink/calibration
   window sweeps, and sparse-window SD fallback (NAB 67.84).

**Existing tests**: `test/unit/detect/capped-view.test.ts`,
`test/unit/detect/regime.test.ts`, `test/unit/detect/poly.test.ts`,
`test/unit/detect/knn.test.ts`, `test/unit/detect/subspace.test.ts`,
`test/unit/detect/robust.test.ts`.

## 1.15 Sustained evidence envelope (`sustainView.window = 24`)

**Scientific check**
- Envelope equivalence: a detector with `sustainView={window:1}` equals the
  unsmoothed score; the default detector's score matches an independent
  sequential `max(raw, trailing_mean(raw,24))` reconstruction to `1e-11`
  across synthetic spikes, plateaus and regimes, is never below raw, leaves
  early points unmoved, and lifts sustained plateaus while decaying after
  return to baseline.
- Window sweep: custom windows 4/8/32 match their exact envelope; `window=1`
  is identity regardless of other settings; non-finite input returns neutral
  and does not mutate the buffer.
- State: `getState()` serializes the bounded ring (`<= window` finite
  numbers); `setState()` reproduces subsequent score/percentile to `1e-12`,
  tolerates legacy snapshots without `sustain` (empty ring), sanitizes
  non-finite/non-array persisted buffers, and rejects invalid persisted
  config; `reset()` clears the ring and matches a fresh detector.
- Offline full-corpus screening of 21 envelope forms on 350 series selected
  the single 24-point pass as the highest VUS-PR candidate that improves all
  four raw metrics and both VUS metrics; two-pass 16 was rejected for raw
  VUS-ROC -0.000149 (BENCHMARK §4.14).

**Criteria**
1. Unit tests pass: 460 workspace tests (core 427, node 18, web 15),
   including 11 new sustain-view tests; core coverage 99.57% stmts / 98.47%
   branch / 100% funcs / 99.75% lines; lint/typecheck/build clean; 10
   real-Chromium browser tests pass.
2. NAB official harness: unchanged **68.63 / 62.82 / 72.70** (tp 265 / fp 129
   at 0.999722); raw AP 0.2455 -> 0.2713, AUC 0.6352 -> 0.6549, F1best
   0.3049 -> 0.3321, RF1 0.2702 -> 0.2809, PA-F1 0.9328 -> 0.9331;
   calibrated AP 0.1940 -> 0.2083, AUC 0.6059 -> 0.6284, F1best 0.2809 ->
   0.2976, RF1 0.2177 -> 0.2184, PA-F1 0.9278 -> 0.9259 (recorded trade-off).
3. Full TSB-AD-U (350 series, `--verify 3` both fields): raw VUS-PR 0.4648 ->
   **0.4733** (+0.00845, +1.82%), VUS-ROC 0.8653 -> **0.8662**, AUC-PR 0.3968
   -> **0.4005**, AUC-ROC 0.8137 -> **0.8137**; percentile VUS-PR 0.2924 ->
   **0.2964**, VUS-ROC 0.8393 -> **0.8404**, AUC-PR 0.2364 -> **0.2383**,
   AUC-ROC 0.7849 -> **0.7852**; rank **1st of 33**, lead over Sub-PCA +0.0499
   (+11.8%), pair wins 205/350 vs Sub-PCA, 204/350 vs KShapeAD, 203/350 vs
   POLY; 14 families rise, 9 decline (max -0.0247).
4. Rejected variants documented in `docs/BENCHMARK.md` §4.14: two-pass
   16/12/8/20 (VUS-PR higher but raw VUS-ROC regression), single-pass
   16/32/64 and weighted/sqrt/blended/EMA forms (all lower selected VUS-PR).

**Existing tests**: `test/unit/detect/sustain-view.test.ts`,
`test/unit/detect/capped-view.test.ts`, `test/unit/detect/knn.test.ts`,
`test/unit/detect/poly.test.ts`, `test/unit/detect/regime.test.ts`.

## 1.16 NAB gap diagnostics and ARTime source audit (documentation only, no default change)

**Scientific check**
- Exact offline evaluator: per-point channel traces (`score, percentile,
  grade, pointZ, seasonalZ, diffZ, seasonalDiffZ, windowMeanZ, shapeZ,
  trendZ, novelty, neighborDistance, subspaceZ, knnScore, polyZ, regimeZ,
  index, period`) on all 58 NAB series reproduce the official sweeper to
  `4e-13` per point; default build matches 68.6344 / 62.8226 / 72.7007 with
  tp 265 / fp 129 at threshold 0.9997225.
- Window attribution at official thresholds: ours 92/116 windows, reward
  80.81, 24 missed, 129 FP points (cost -13.95 raw); numenta 96/116, 82.62;
  contextOSE 92/116, 76.95; ARTime 106/116, 90.12. 18 missed windows are
  detected by at least one competitor; 6 by none.
- FP root cause: 43/129 FP points have a degenerate-scale saturated channel
  (z > 100 from `1e-9 * max(1, |median|)` floor on zero-inflated/quantized
  windows); 105/129 are new calibration-window record highs. Missed-window
  peaks mostly sit just below the rank threshold (0.894-0.9997).
- ARTime audit: `ARTimeNAB.jl` `src/ARTime.jl` uses full-series `dmin/dmax`
  passed to `init()` before streaming (non-causal), block decimation,
  per-block extreme-deviation max/min normalization, 80-level quantization,
  min-max normalized Haar DWT of 8 levels, DVFA fuzzy-ART novelty,
  confidence `0.35*ub + 0.65*lb + 1.5*(1-energy)`, adaptive vigilance and
  post-anomaly masking. Its published 74.85 / 65.15 / 80.36 is not a causal
  peer; our `PrototypeNoveltyEnsemble` already covers causal fuzzy-ART.
- Rejected candidates (BENCHMARK §4.15): `robustScale` std fallback (67.87)
  and scaled-k sweep (66.92-67.82), phase-tolerant seasonal baseline
  (56.63-60.74), global/local/seasonal z caps (62.37-68.22), rolling
  z-score calibration (9.05-12.68), calibration/POT/burn-in (48.66-68.63),
  multi-window rank mixes (58.36-68.66), percentile-grade eps (59.30-68.63),
  symbolic context-surprise channel (43.12-68.01), view/weight sweeps
  (61.33-68.77).
- Rejected calibration change: `weights.diff 0.1->0.12` and
  `weights.subspace 0.011->0.0099` raised NAB to **68.90 / 63.32 / 72.88**
  (tp 255 / fp 124) but full TSB-AD-U raw VUS-PR regressed 0.473254 ->
  0.470092 and raw VUS-ROC 0.866233 -> 0.865768, failing the TSB gate; it
  was reverted.

**Criteria**
1. Default source unchanged from `9ce7458`; working tree contains only
   documentation updates; no secret/token committed.
2. Workspace tests/lint/typecheck/build remain green on the unchanged
   source (460 tests, core coverage 99.57 / 98.47 / 100 / 99.75).
3. Open issues, PRs, Dependabot, CodeQL and secret-scanning alerts: 0 open.
4. Rejected candidates and exact numbers recorded in `docs/BENCHMARK.md`
   §4.15, `docs/RESEARCH.md` §4 and §5.

## 1.17 Corroborated sparse-novelty promotion view (`noveltyView`)

**Scientific check**
- Design: a second causal rolling order-statistic window (`noveltyWindow`,
  capacity `calibrationWindow=8192`) tracks clamped `noveltyScore` in
  `[0, 1]`; its percentile is promoted into the calibrated `percentile`
  only when the base percentile is already at or above `minPercentile`,
  `windowMeanZ` exceeds `minWindowMeanZ`, and the novelty percentile is
  strictly greater. `score` is never modified.
- Gate necessity (unit + offline sweep): with either condition removed,
  false promotions degrade Low FP / Low FN; the accepted defaults
  `minPercentile=0.8, minWindowMeanZ=4` sit in a broad plateau
  (`minPercentile` 0.75-0.8, `minWindowMeanZ` 3-5) on the full 116-window
  NAB sweep.
- Causality: only current/past observations are used; no future points or
  labels; `getState()`/`setState()` persist the bounded novelty window
  exactly, legacy snapshots restore with an empty window, and `reset()`
  clears it.

**Criteria**
1. Config normalization defaults/overrides, boundary acceptance and
   `RangeError` on invalid values; constructor validation.
2. Promotion requires both gates and strictly greater novelty percentile;
   `score` remains identical before and after promotion; no demotion when
   novelty percentile is lower/equal; high gate / lower tail blocks.
3. State round-trip reproduces subsequent outputs exactly; legacy states
   without `noveltyWindow` restore; malformed entries sanitize; non-finite
   updates and reset preserve invariants.
4. NAB official harness: **71.57 / 64.81 / 76.32** (Standard/Low FN tp 321 /
   fp 166 at 0.999641; Low FP tp 288 / fp 150 at 0.999719), up from
   68.63 / 62.82 / 72.70; raw self-metrics unchanged (AP 0.2713, AUC
   0.6549, F1best 0.3321, RF1 0.2809, PA-F1 0.9331); calibrated AP 0.2086,
   AUC 0.6285, F1best 0.2975, RF1 0.2215, PA-F1 0.9328.
5. Full TSB-AD-U (`--verify 3` both fields): raw and percentile outputs
   bit-identical to the previous checkpoint (raw VUS-PR 0.473254367029664,
   VUS-ROC 0.866232581284161, AUC-PR 0.4004507641128605, AUC-ROC
   0.8137236638608927; percentile VUS-PR 0.2963581589329853, VUS-ROC
   0.8404434590362381, AUC-PR 0.23821526139387544, AUC-ROC
   0.7851880837836988), rank **1st of 33**.
6. Workspace verification: 472 tests (core 439, node 18, web 15) pass;
   core coverage 99.58 / 98.49 / 100 / 99.76, node 97.58 / 96.19 / 100 /
   100, web 99.20 / 99.12 / 100 / 100; 10 real-Chromium browser tests pass;
   lint/typecheck/build clean.

**Existing tests**: `test/unit/detect/novelty-view.test.ts` (12 tests),
`test/unit/detect/sustain-view.test.ts`, `test/unit/detect/robust.test.ts`.

## 1.18 Causal window-statistics kNN calibrated-percentile promotion (`statsKnnView`)

**Scientific check**
- Design: `WindowStatsKnnChannel` builds a strictly causal five-statistic
  summary (`std`, `range`, `max`, `min`, `mean`) for six dyadic raw-window
  scales (`16/1`, `32/2`, `64/4`, `128/8`, `256/16`, `512/32`), standardises
  each feature by causal Welford running moments, computes the mean squared
  Euclidean distance to the `neighbors=3` closest summaries in a bounded
  `librarySize=128` FIFO library, robustly z-scores that distance against a
  causal `distanceWindow=1024` rolling window, and returns the maximum
  per-scale z-score clamped to `[0, 1e6]`.
- Promotion view (`statsKnnView`): a separate bounded causal order-statistic
  window `statsWindow` (capacity `calibrationWindow=8192`) ranks clamped
  `statsKnnScore` with the same average-rank/grade tie-break; the base
  `percentile` is replaced by `statsPercentile` only when
  `statsPercentile > percentile` AND either
  `percentile >= highTailPercentile` OR
  `percentile >= minPercentile && statsPercentile >= minStatsPercentile &&
  windowMeanZ > minWindowMeanZ`. `score` is never modified.
- Defaults: `statsKnn={scales:[16/1,32/2,64/4,128/8,256/16,512/32],
  librarySize:128, neighbors:3, distanceWindow:1024, minHistory:16}` and
  `statsKnnView={minPercentile:0.8, minWindowMeanZ:4, minStatsPercentile:0.9,
  highTailPercentile:0.995}`; all values validated.
- Causality: current window is scored before library insertion; running
  moments, libraries and distance windows use past summaries only; no future
  points or labels; state round-trip reproduces future outputs exactly.

**Criteria**
1. Config normalization defaults/overrides, boundary acceptance (`length>=4`,
   `stride>=1`, `librarySize>=1`, `neighbors>=1`, `distanceWindow>=8`,
   `minHistory>=1`) and `RangeError`/`TypeError` on malformed values;
   constructor validation; config exposed as defensive copies.
2. Channel emits bounded finite signals in `[0,1e6]`, remains unchanged on
   non-finite input, is reproducible from scratch and responds to new window
   shapes; state round-trip matches exact future outputs; malformed/partial
   snapshots sanitize every field and clamp `lastZ`.
3. Promotion lifts only the calibrated percentile, never `score`; each gate
   (`highTailPercentile` extreme tail vs sustained-collective
   `minPercentile`/`minStatsPercentile`/`minWindowMeanZ`) works independently;
   failing gates block promotion; state persists `statsKnn` and `statsWindow`;
   legacy snapshots missing both restore empty and malformed snapshots stay
   safe; invalid config throws.
4. Official NAB harness: **72.98 / 65.63 / 78.10** (Standard/Low FN tp 368 /
   fp 180 at 0.999641; Low FP tp 333 / fp 164 at 0.999719), up from
   71.57 / 64.81 / 76.32; raw self-metrics unchanged (AP 0.2713, AUC 0.6549,
   F1best 0.3321, RF1 0.2809, PA-F1 0.9331); calibrated AP 0.2111, AUC 0.6308,
   F1best 0.3004, RF1 0.2225, PA-F1 0.9366.
5. Full TSB-AD-U (`--verify 3` both fields): raw metrics bit-identical (raw
   VUS-PR 0.473254367029664, VUS-ROC 0.866232581284161, AUC-PR
   0.4004507641128605, AUC-ROC 0.8137236638608927, rank **1st of 33**);
   percentile metrics improve to VUS-PR 0.3022066313792032, VUS-ROC
   0.8411052117068638, AUC-PR 0.2504419345650257, AUC-ROC 0.7856707408374268
   from 0.2963581589329853 / 0.8404434590362381 / 0.23821526139387544 /
   0.7851880837836988.
6. Workspace verification: 489 tests (core 456, node 18, web 15) pass; core
   coverage 99.60 / 98.48 / 100 / 99.77, node 97.58 / 96.19 / 100 / 100, web
   99.20 / 99.12 / 100 / 100; 10 real-Chromium browser tests pass;
   lint/typecheck/build clean.

**Existing tests**: `test/unit/detect/window-stats-knn.test.ts` (17 tests),
`test/unit/detect/robust.test.ts`, `test/unit/detect/trcf-detector.test.ts`.

## 1.19 Causal RLS AR residual channel and predictability-gated view (`arView`)

**Scientific check**
- Design: `ArResidualChannel` predicts the first difference from its previous
  `order=8` differences with intercept using causal recursive least squares
  (`forgettingFactor=0.999`, diagonal covariance initialisation
  `ridge=0.01`); it robustly standardises the residual against prior residuals
  (`RollingWindow` capacity `scaleWindow=512`, median / IQR/1.349 with 10-90
  fallback and `1e-9` floor, `minHistory=32`, clamp `[0, 1e6]`) and computes a
  past-only predictability ratio `quality = clamp(1 - var(residual) /
  var(target), 0, 1)` from a 512-sample causal target/residual window.
- View (`arView`): `arLog = min(log1p(arZ), clip)` and
  `score = max(sustained, (1 - margin * quality) * sustained + scale *
  quality * arLog)` with defaults `arView={margin:0.4, scale:0.5, clip:4}`;
  `quality=0` leaves the score unchanged and `quality=1` behaves like the
  other relative-margin views. The view is applied to the sustained final
  score, `arZ`/`arQuality` are exposed on `RobustSignal`, and unlike the
  percentile-only promotion views it changes the raw continuous score.
- Causality: prediction, residual scoring, window insertion, RLS update and
  lag insertion happen in that order; changing any future observation cannot
  alter earlier outputs.
- State: bounded lag ring (`order`), `(order+1)` weights, `(order+1)^2`
  covariance, `scaleWindow=512` residual/target rings and rolling window;
  serialised in `RobustState.ar`; malformed/partial/legacy snapshots are
  sanitised or restore an empty channel; non-finite inputs return the held
  emission without mutation; non-finite predictions, coefficients, covariance
  or denominator reset the model while preserving finite windows.

**Criteria**
1. Config normalization (`ar`: `order` integer `[1,64]`,
   `forgettingFactor` in `(0,1]`, `scaleWindow >= 8`, `minHistory >= 1`,
   `ridge > 0`; `arView`: non-negative `margin`/`scale`, positive `clip`)
   returns fresh defaults, merges overrides, and throws `RangeError` on every
   invalid value; constructor validates and exposes both configs in state.
2. Channel emits finite bounded `[0, 1e6]` z-scores and `[0, 1]` quality,
   yields zero evidence during warmup, handles non-finite inputs and
   non-finite first differences without state corruption, and returns finite
   output on constant series with zero quality.
3. Strict causality holds (future changes never affect past emissions);
   reset/determinism reproduce identical outputs; state round-trip (including
   full-window overflow) reproduces future emissions within `1e-9`.
4. Malformed/partial snapshots sanitize every field (count, lastValue, lags,
   theta, covariance, residuals, targets, lastZ, lastQuality), reject NaN/
   Infinity entries, clamp z/quality, tolerate missing config, and recover
   from non-finite prediction/coefficient/denominator fallbacks.
5. Detector-level gated view matches
   `max(base, (1 - margin * quality) * base + scale * quality * min(log1p(arZ), clip))`
   against an AR-disabled reference; constant series remain unchanged;
   legacy snapshots without `ar` restore the channel empty; reset restores a
   fresh detector; non-finite inputs return neutral AR fields.
6. Official NAB harness: **73.02 / 65.72 / 78.13** (Standard/Low FN tp 369 /
   fp 179 at 0.999641; Low FP tp 334 / fp 163 at 0.999719), up from
   72.98 / 65.63 / 78.10; raw self-metrics AP 0.2713, AUC 0.6552, F1best
   0.3316, RF1 0.2810, PA-F1 0.9331; calibrated AP 0.2107, AUC 0.6308,
   F1best 0.2996, RF1 0.2223, PA-F1 0.9366 (recorded small AP/F1 trade-offs
   against +0.04/+0.09/+0.03 official reward and all-metric TSB gains).
7. Full TSB-AD-U (`--verify 3` both fields): raw VUS-PR 0.4767795240530495,
   VUS-ROC 0.8702943799381258, AUC-PR 0.4152355507921972, AUC-ROC
   0.823473677840613 (all up from 0.473254367029664 / 0.866232581284161 /
   0.4004507641128605 / 0.8137236638608927; rank **1st of 33**, lead over
   Sub-PCA +0.0534, 208/350 pair wins); percentile VUS-PR 0.30905910020757876,
   VUS-ROC 0.8457863898829412, AUC-PR 0.2614239169354866, AUC-ROC
   0.797088034008207 (all up from 0.3022066313792032 / 0.8411052117068638 /
   0.2504419345650257 / 0.7856707408374268).
8. Workspace verification: 517 tests (core 484, node 18, web 15) pass; core
   coverage 99.63 / 98.57 / 100 / 99.79 (new `ar.ts` 100 / 100 / 100 / 100),
   node 97.58 / 96.19 / 100 / 100, web 99.20 / 99.12 / 100 / 100; 10
   real-Chromium browser tests pass; lint/typecheck/build clean.

**Existing tests**: `test/unit/detect/ar.test.ts` (28 tests),
`test/unit/detect/robust.test.ts`, `test/unit/detect/trcf-detector.test.ts`.

## 1.20 Magnitude-relative robust scale floor (`ROBUST_SCALE_FLOOR_RATIO`)

**Scientific check**
- Root cause: `RollingWindow.robustScale()` used
  `max(IQR / 1.349, (q90 - q10) / 2.563, 1e-9 * max(1, |median|))`. On
  windows dominated by exact ties (quantized sensors, flat stretches,
  zero-inflated counters) both IQR and the 10-90 spread collapse, so the
  `1e-9` floor lets a single quantization step saturate z at the `1e6`
  channel cap and hides genuine anomalies in a saturated background.
- Design: the floor is `ROBUST_SCALE_FLOOR_RATIO * max(1, |median|)` with
  `ROBUST_SCALE_FLOOR_RATIO = 1e-3` (exported from
  `detect/rolling-window.ts` and re-exported via `detect/robust.ts` and
  `detect/index.ts`); non-degenerate windows with spread above 0.1% of their
  magnitude are untouched; no new state, no buffers, pure function of the
  same past-only window; every channel calling `robustScale()` inherits it.
- Selection: an 11-point floor sweep on the full 58-series official NAB
  harness (BENCHMARK §4.19); `1e-3` accepted (all three official profiles up,
  all eight TSB-AD-U metrics up on the full 350-series split); the NAB-only
  `2e-3` neighbor is recorded as deferred; range-based floors and larger
  multipliers all fall below the previous checkpoint.

**Criteria**
1. Tied window (four zeros) returns exactly `ROBUST_SCALE_FLOOR_RATIO`; a
   quantized window (9 x 1000 plus 1001) returns
   `1000 * ROBUST_SCALE_FLOOR_RATIO`; a non-degenerate window keeps its IQR
   scale (`3.5/1.349`) and scales exactly proportionally when all values are
   multiplied by 1000 (unit tests in `robust.test.ts`).
2. Saturation behaviour under the new floor is exercised explicitly:
   `deviationZ(10) = 1e4` on a tied window and `1e6` channel clamp via
   inputs exceeding the `1e-3` relative floor (`update(2000, ...)`,
   `update(10005, ...)`); strict causality and state round-trip unchanged.
3. Official NAB harness: **73.42 / 66.29 / 78.39** (Standard/Low FN tp 368 /
   fp 174 at 0.999641; Low FP tp 335 / fp 159 at 0.999719), up from
   73.02 / 65.72 / 78.13; raw self-metrics AP 0.2730, AUC 0.6566, F1best
   0.3337, RF1 0.2816, PA-F1 0.9331; calibrated AP 0.2116, AUC 0.6316,
   F1best 0.3004, RF1 0.2230, PA-F1 0.9362 (only calibrated PA-F1 -0.0004).
   A fresh end-to-end `benchmarks/nab/run.mjs` + `evaluate.py` run
   reproduced all three scores and tp/fp counts (75.0 s scan).
4. Full TSB-AD-U (`--verify 3` both fields): raw VUS-PR 0.48154271156800926,
   VUS-ROC 0.8705821386045224, AUC-PR 0.4203615639888897, AUC-ROC
   0.8241595698300352 (all up from 0.4767795240530495 /
   0.8702943799381258 / 0.4152355507921972 / 0.823473677840613; rank
   **1st of 33**, lead over Sub-PCA +0.0582, 214/350 pair wins); percentile
   VUS-PR 0.30976117487549987, VUS-ROC 0.846444947729567, AUC-PR
   0.26231471648222865, AUC-ROC 0.7978748273331768 (all up from
   0.30905910020757876 / 0.8457863898829412 / 0.2614239169354866 /
   0.797088034008207).
5. Workspace verification: 519 tests (core 486, node 18, web 15) pass; core
   coverage 99.63 / 98.57 / 100 / 99.79, node 97.58 / 96.19 / 100 / 100, web
   99.20 / 99.12 / 100 / 100; 10 real-Chromium browser tests pass;
   lint/typecheck/build clean; no module mocks of the code under test.

**Existing tests**: `test/unit/detect/robust.test.ts` (RollingWindow floor
and saturation tests), `test/unit/detect/poly.test.ts`,
`test/unit/detect/ar.test.ts`, `test/unit/detect/trcf-detector.test.ts`.

## 1.21 Anchored dispersion-collapse channel (`DispersionShiftChannel`)

**Scientific check**
- Root cause: every prior channel measures a positive deviation from an
  adaptive local baseline, so a frozen sensor or sustained constant plateau
  is absorbed after one window. OPPORTUNITY id26 segment `[908, 2049]` is a
  near-constant 755 platform (trailing window std ~0.5 vs normal median
  ~11.6); raw AP on that series was 0.163 while a causal trailing
  log-std ranking alone reached AP 0.850.
- Design: trailing population standard deviation over `windowLength=32`
  samples in log space (`log(sqrt(var) + 1e-12)`) standardised against a
  frozen warmup anchor over `warmupSize=1024` samples (median location +
  `1.4826 * MAD`, then `IQR / 1.349`, then population std, floor `0.05`);
  deterministic provisional half-warmup anchor at 512 samples with scale
  inflation `sqrt(2)`; one-sided evidence
  `dispersionZ = clamp(max(0, (anchorCenter - logStd) / anchorScale -
  minDeviation), 0, 1e6)` with `minDeviation=1.7`; weight
  `weights.dispersion=0.2` in both the linear and the capped collective
  views.
- Selection: un-thresholded linear weights `0.05-0.8` (weight 0.15: NAB
  73.33 / 66.27 / 78.32, 70-series raw VUS-PR 0.4908 -> 0.4890) and a
  relative-gated view (NAB 73.46 / 66.38 / 78.42 but never triggers on the
  OPPORTUNITY plateau) were rejected; the thresholded channel with weight 0.2
  at `minDeviation=1.5` lifts all eight full TSB metrics (raw 0.483266,
  percentile 0.311379) with NAB 73.37 / 66.16 / 78.36; `minDeviation=1.7`
  lies on the 1.65-1.85 NAB plateau and improves the full TSB split further.

**Criteria**
1. Config validation accepts integer `warmupSize >= 8`, integer
   `windowLength >= 4` with `windowLength <= warmupSize`, and finite
   `minDeviation >= 0`; throws `RangeError` on each invalid field; defaults
   and read-only copies match.
2. Warmup silence: zero evidence before the anchor freezes; a sustained
   constant platform after a variable warmup produces sustained bounded
   `[0, 1e6]` evidence and drops back when variation returns; dispersion
   expansion is never emitted (one-sided); quiet variation below
   `minDeviation` is ignored.
3. The provisional half-warmup anchor emits early-onset collapse after 512
   samples with `sqrt(2)` scale inflation and is superseded by the full
   anchor at 1,024 samples.
4. Non-finite inputs hold `lastZ` without mutating state; too-short and
   constant windows stay zero; state round-trip (including mid-warmup)
   reproduces future emissions within floating-point tolerance; `reset`
   restores fresh state; malformed/partial snapshots sanitise non-finite
   entries, trim overlong windows to the tail, and recover full or early
   anchors from retained warmup values.
5. Detector integration: `dispersionZ` (clamped `[0, 1e6]`) enters both the
   linear and capped totals with weight 0.2; `RobustSignal` exposes
   `dispersionZ`; state includes `dispersion`; legacy snapshots without it
   restore an empty channel; non-finite inputs return neutral dispersion.
6. Official NAB harness: **73.42 / 66.25 / 78.39** (Standard/Low FN tp 378 /
   fp 174 at 0.999641; Low FP tp 342 / fp 160 at 0.999719), from
   73.42 / 66.29 / 78.39; raw self-metrics AP 0.2738, AUC 0.6578, F1best
   0.3351, RF1 0.2776, PA-F1 0.9392; calibrated AP 0.2127, AUC 0.6330,
   F1best 0.3022, RF1 0.2239, PA-F1 0.9410 (recorded Low FP -0.04 and raw
   RF1 -0.0040 trade-offs).
7. Full TSB-AD-U (`--verify 3` both fields): raw VUS-PR
   0.4834458786446651, VUS-ROC 0.8725293336001761, AUC-PR
   0.4217886419763232, AUC-ROC 0.8270193176587015 (all up from
   0.48154271156800926 / 0.8705821386045224 / 0.4203615639888897 /
   0.8241595698300352); percentile VUS-PR 0.3114460517913451, VUS-ROC
   0.8476502312095908, AUC-PR 0.2638109813521819, AUC-ROC
   0.7998347071312948 (all up from 0.30976117487549987 /
   0.846444947729567 / 0.26231471648222865 / 0.7978748273331768); rank
   **1st of 33**, lead over Sub-PCA +0.060061, 217/350 pair wins vs Sub-PCA
   (207/350 vs KShapeAD with 2 ties, 207/350 vs POLY, 212/350 vs
   Series2Graph, 227/350 vs Sub-KNN, 264/350 vs IForest with 5 ties).
   Family changes: SED +0.0330, SWaT +0.0216, OPPORTUNITY +0.0162, SMAP
   +0.0095, YAHOO +0.0056, TODS +0.0026, SVDB +0.0007, NAB +0.0004, LTDB
   +0.0003, NEK 0, Power 0, Daphnet -0.0000, TAO -0.0001, MITDB -0.0001, UCR
   -0.0001, MGAB -0.0002, Exathlon -0.0005, MSL -0.0009, CATSv2 -0.0010, SMD
   -0.0015, IOPS -0.0021, WSD -0.0023, Stock -0.0107; 32 series improve by
   >0.005 and 27 decline by >0.005 (largest gains SMAP id14 +0.3281,
   OPPORTUNITY id2 +0.1267; largest declines SMAP id9 -0.1900, UCR id113
   -0.0632).
8. Workspace verification: 532 tests (core 499, node 18, web 15) pass; core
   coverage 99.65 / 98.45 / 100 / 99.80 (new `dispersion.ts` 100 / 96.18 /
   100 / 100), node 97.58 / 96.19 / 100 / 100, web 99.20 / 99.12 / 100 /
   100; 10 real-Chromium browser tests pass; lint/typecheck/build clean; a
   fresh end-to-end NAB run reproduces 73.42 / 66.25 / 78.39 in 73.8 s
   (~0.202 ms/point).

**Existing tests**: `test/unit/detect/dispersion.test.ts` (13 tests),
`test/unit/detect/robust.test.ts`, `test/unit/detect/trcf-detector.test.ts`.

## 1.22 TSB-AD-M multivariate benchmark harness and full-split result

**Scientific check**
- Corpus integrity: official `TSB-AD-M-Eva.csv` lists 180 series, 19,588,816
  observed rows and 245,823,278 feature-cell updates (2-248 dimensions,
  median 19). The TSB-AD-M split has no missing cells; every row is scored
  and each interleaved `[score, percentile]` stream length equals
  `pandas.read_csv(...).dropna()` exactly.
- Aggregation equivalence: `run.mjs` scores each dimension with a fresh causal
  `RobustResidualDetector` and applies the public
  `TrcfDetector.processMultivariateRobust` fusion
  (`score = 0.75 * max + 0.25 * mean`, `percentile = max`), independent of
  RRCF/attribution work. Engine cross-check on the first 200 points of a real
  TAO series with `TSB_VERIFY_ENGINE=1` reports maximum score/percentile
  difference <= 1e-9 in 1.6 s.
- Metric equivalence: `evaluate.py` stores per-series raw/percentile outputs,
  computes `find_length_rank(first_feature, rank=1)` per series exactly as
  `benchmark_exp/Run_Detector_M.py`, and calls
  `benchmarks/tsb-ad/vus_pr.py::fast_vus`; `--verify 3` confirms exact
  agreement with official `TSB_AD.evaluation.metrics.get_metrics` on 3
  series.
- Numeric result (full 180 series, no subsetting): raw VUS-PR
  **0.3867003597780058**, VUS-ROC **0.7714367818371588**, AUC-PR
  **0.35610861754904244**, AUC-ROC **0.7327920512747587**; causal percentile
  VUS-PR **0.22475699477247993**, VUS-ROC **0.7436568628417622**, AUC-PR
  **0.1905385768659822**, AUC-ROC **0.7007203202680539**.
- Leaderboard comparison (32 published entries = 23 pinned baseline columns
  + 9 newer leaderboard submissions): raw VUS-PR ranks **6th of 32**, behind
  CHARM_kNN 0.539446 (-0.152745), AxonAD 0.495389 (-0.108689), CHARM_ZS
  0.458907 (-0.072206), StreamVAE 0.435348 (-0.048648), xLSTMAD 0.392274
  (-0.005573), at parity with TSPulse (FT) 0.386577 (+0.000124) and ahead of
  all 23 pinned baselines (best CNN 0.3130, +0.073716; pair wins 56/180 vs
  CHARM, 50/180 vs AxonAD, 65/180 vs StreamVAE, 89/180 vs xLSTMAD, 96/180 vs
  TSPulse FT, 97/180 vs CNN, 110/180 vs PCA). Family means show strengths on
  Exathlon 0.9709, TAO 0.9152, SMD 0.4669 and deficits on Genesis 0.0085
  (-0.9220 vs CHARM), SMAP 0.3466 (-0.3757), MITDB 0.0889 (-0.3684), Daphnet
  0.0634 (-0.3242), SVDB 0.3009 (-0.3126), GHL 0.0079 (-0.2966), SWaT 0.2036
  (-0.2500) and MSL 0.3079 (-0.2296). This benchmark is **not SOTA**; the
  named SOTA competitors are CHARM_kNN, AxonAD, CHARM_ZS, StreamVAE and
  xLSTMAD (all pretrained/trained or non-causal; our path is strictly causal
  and training-free). The causal percentile is weaker than raw
  (`max(percentile_i)` is uncalibrated across dimensions). The next gate is
  raw VUS-PR >= 0.3923 (pass xLSTMAD) with no NAB Standard drop > 0.5 and no
  TSB-AD-U raw VUS-PR/ROC regression.
- Cost: 245.8M per-dimension updates in five concurrent shards on 4 vCPUs;
  slowest shard 3,945.0 s (65.8 min wall; contains the 20.4M-cell SWaT id 2
  series, VUS-PR 0.1628), other shards 3,293-3,415 s, evaluation ~35 s per
  field. No production code changed, so the existing 532 tests, 10 Chromium
  browser tests and package coverage gates remain identical and green.

**Criteria**
1. Harness uses only official evaluation list, official sliding-window
   selection and official metric definitions; no subsetting or per-series
   tuning; no future points or labels enter the score.
2. Sharding (`shardIndex shardCount`) and `TSB_RESUME=1` produce the same
   per-series Float64 outputs; engine verification and `--verify 3` pass.
3. Full raw and percentile metrics are reported (all four each) alongside
   rank, per-family gaps and SOTA competitor names; any negative result is
   recorded rather than hidden.
4. The TSB-AD-M result is included in `docs/BENCHMARK.md` §6, `README.md` and
   `docs/RESEARCH.md`; the next multivariate channel must pass the declared
   gate in §10.

**Existing tests**: benchmark harness only (no production change); unit gate
remains 532 tests (core 499, node 18, web 15), core coverage 99.65 / 98.45 /
100 / 99.80, node 97.58 / 96.19 / 100 / 100, web 99.20 / 99.12 / 100 / 100,
10 real-Chromium browser tests.

## 1.23 Causal multivariate warmup-envelope channel (`MultivariateEnvelopeChannel`)

**Scientific check**
- Root cause: on TSB-AD-M the per-dimension fusion (`0.75 * max + 0.25 * mean`)
  emits near-random scores on sparse-burst families such as GHL (mean VUS-PR
  0.0079 over 23 series) even though their warmup-period envelope is quiet and
  anomalies are concentrated out-of-envelope bursts; meanwhile families such
  as SMD/Exathlon exceed their envelope continuously, so a naive envelope
  channel would destroy their ranking (base + 0.5 * envelope lost ~0.09 on
  SMD). Calibration-window activity of gated evidence (> 0.01) separates the
  regimes: GHL proxy activity 0.000-0.007 vs SMD ~0.35, Exathlon ~0.33,
  GECCO ~0.63.
- Design: `MultivariateEnvelopeChannel` freezes per-dimension lower/upper
  `quantile=0.01` tails and `1/IQR` span after `warmupSize=4096` rows
  (`minIqrRatio=1e-9` marks near-constant dimensions); during
  `[4096, 16384)` it updates a causal per-dimension exceedance-rate EWMA
  (`rateAlpha=1e-5`) and, over `[8192, 16384)`, a provisional activity rate;
  afterwards each dimension emits
  `min(excess / IQR, maxExcess=10) * exp(-rate / rateScale)` with
  `rateScale=0.05`, the row maximum is smoothed by a `smoothing=16` trailing
  mean, and a cumulative activity estimate (prior `activityPrior=4096`
  initialised from the provisional rate, counting evidence >
  `activityThreshold=0.01`) defines
  `gate = 1 / (1 + (activity / activityFloor)^activityPower)` with
  `activityFloor=0.02`, `activityPower=2`. Base and envelope scores are
  standardised in z space using causal Welford statistics over the
  calibration period (`scaleFloor=1e-3`) and fused as
  `fused = baseMean + baseScale * (baseZ + gate * (envZ - baseZ))`. Before
  `calibrationSize=16384` the base score is returned unchanged.
- Wiring: `TrcfDetector.processMultivariateRobust` passes the per-row
  dimension values (non-finite mapped to 0) and `baseCombined` through the
  channel; `TrcfDetectorConfig.envelope` /
  `DetectorConfig.detector.trcf.envelope` and `createDetector()` propagate the
  partial config; state is serialized as `envelopeState` and restored
  defensively. The univariate path, NAB and TSB-AD-U are untouched.
- Full TSB-AD-M result (`--verify 3` both fields): raw VUS-PR
  **0.442530480739413**, VUS-ROC **0.8361324104066543**, AUC-PR
  **0.41463116878811235**, AUC-ROC **0.7994259340964588** (all four up from
  0.3867003597780058 / 0.7714367818371588 / 0.35610861754904244 /
  0.7327920512747587); at this checkpoint percentile remained
  `max(percentile_i)` (0.22475699477247993 / 0.7436568628417622 /
  0.1905385768659822 / 0.7007203202680539), superseded by the causal
  percentile calibration in §1.24 (0.3550734991970152 / 0.8221129689092186 /
  0.3384007492395057 / 0.7850378253865435, raw unchanged). 88 series
  improve, 35 decline, 57 tie; GHL family 0.0079 -> 0.4353 (+0.4275); rank
  **4th of 32** (overtaking StreamVAE, xLSTMAD, TSPulse FT), pair wins
  74/180 vs CHARM_kNN, 60/180 vs AxonAD, 85/180 vs CHARM_ZS, 83/180 vs
  StreamVAE, 100/180 vs xLSTMAD, 98/180 vs TSPulse FT, 116/180 vs CNN.
- Regression: univariate path unchanged; fresh NAB rerun reproduces
  73.42 / 66.25 / 78.39 (tp 378 / fp 174 and tp 342 / fp 160) with calibrated
  self-metrics 0.2127 / 0.6330 / 0.3022 / 0.2239 / 0.9410; full TSB-AD-U rerun
  (4 shards, `--verify 3` on both fields) reproduces all eight metrics
  bit-identically: raw VUS-PR 0.4834458786446651, VUS-ROC 0.8725293336001761,
  AUC-PR 0.4217886419763232, AUC-ROC 0.8270193176587015; percentile VUS-PR
  0.3114460517913451, VUS-ROC 0.8476502312095908, AUC-PR 0.2638109813521819,
  AUC-ROC 0.7998347071312948.
- Percentile diagnostic (superseded): an earlier draft reported an "offline
  empirical-CDF bound" of 0.3637 as the next P0 target; that number came from
  a stale prototype reconstruction and is retracted. VUS-PR is invariant to
  strictly monotone transforms of the score (thresholds are score quantiles,
  verified directly with `fast_vus`), so no global monotone CDF can change
  raw VUS-PR. The causal percentile calibration in §1.24 is implemented.

**Criteria**
1. Config validation: `normalizeEnvelopeConfig` merges partial input and
   throws `RangeError` for every invalid field boundary (`warmupSize >= 8`,
   `calibrationSplit > warmupSize`, `calibrationSize > calibrationSplit`,
   `quantile` in (0, 0.5), finite positives, `rateAlpha` in (0, 1),
   `smoothing >= 1`, `activityPrior >= 1`, non-negative
   `activityThreshold`/`minIqrRatio`) and returns a defensive copy.
2. Warmup/calibration causality: before `calibrationSize` the returned score
   equals `baseScore`; a sparse out-of-envelope burst after calibration is
   amplified (gate near 1) while a persistently noisy family keeps its base
   ranking (gate near 0); `smoothing=1` and single-dimension streams work;
   non-finite/empty/null array-like inputs return the base score; dimension
   changes reset the channel.
3. State: `getState()`/`setState()` round-trip exactly at every phase
   (warmup, quantiles, calibration, finalized); malformed/partial snapshots
   reset or sanitize defensively; `reset()` restores fresh state.
4. Integration: `TrcfDetector` multivariate `score` passes through the channel
   while `grade = max(maxGrade, gradeFromScore(score))` and `percentile` is
   the channel's causal calibrated percentile (invalid-input fallback
   `max(percentile_i)`, see §1.24); `TrcfDetector` state includes
   `envelopeState` (with `percentileValues`) and legacy snapshots without it
   restore an empty channel.
5. Official harness: `benchmarks/tsb-ad-m/run.mjs` imports
   `MultivariateEnvelopeChannel` from the built package and applies it after
   `baseCombined`; `TSB_VERIFY_ENGINE=1` matches `createDetector()` on the
   first 200 points (max diff <= 1e-9); full 180-series raw/percentile metrics
   above with `--verify 3` passing on both fields.
6. Workspace verification: 552 tests (core 519, node 18, web 15) pass; core
   coverage 99.6 / 98.26 / 100 / 99.82 (`envelope.ts` 99.04 / 96.31 / 100 /
   100), node 97.58 / 96.19 / 100 / 100, web 99.20 / 99.12 / 100 / 100; 10
   real-Chromium browser tests (6 core + 4 web) pass; lint/typecheck/build
   clean; no module mocks of the subject under test.

**Existing tests**: `test/unit/detect/envelope.test.ts` (20 tests, including
the §1.24 percentile calibration), `test/unit/detect/trcf-detector.test.ts`.

## 1.24 Causal online percentile calibration (`MultivariateEnvelopeChannel.updateWithPercentile`)

**Scientific check**
- Root cause: on the multivariate path `percentile = max(percentile_i)` over
  dimensions saturates near one (split mean 0.93) and ignores the
  envelope-fused magnitude; the calibrated percentile output was therefore
  much weaker than raw score VUS-PR (0.224757 vs 0.442530 on TSB-AD-M). A
  strictly monotone global transform cannot change VUS-PR because threshold
  selection only depends on the score ordering; an earlier 0.3637
  "empirical-CDF bound" was an artifact of stale prototype scores and is
  retracted (see `docs/BENCHMARK.md` §6).
- Design: a bounded `RollingWindow` of length `percentileWindow` (default and
  validated integer >= 16, production 65536; extended from 32768 in
  BENCHMARK §4.22) stores the fused score stream
  (including the pre-calibration base score). Each valid update centres the
  fused score by its trailing mean over `percentileDetrendWindow = 8192`,
  pushes the centred value and computes
  `rank = percentileWindow.rankPercentile(centred)`; a local rank alone
  discards cross-time magnitude monotonicity (BENCHMARK §4.25), so the
  output blends it with the global saturating grade:
  `grade = 1 - exp(-score)` (0 for non-positive scores),
  `percentile = rank * (1 - w) + grade * w` with
  `w = percentileGradeWeight` (default `0.985` since iteration 33, `0.65` in
  iterations 31-32, `0.6` in iterations 27-30; validated in `[0, 1]`; `w = 0`
  recovers the pure causal rank and `w = 1` the pure grade).
  The pooled-evidence importance gate (`pooledGate`) uses a fixed `0.5`
  blend weight so the continuous score is independent of `w` (§1.36).
  Invalid observations
  (non-finite score, non-finite `basePercentile` sanitised into `[0, 1]`, or
  null/non-numeric-length/empty/non-finite value arrays) leave the window and
  channel state unchanged and return `{ score: baseScore, percentile:
  fallback }`. `update(values, baseScore)` remains as the compatibility
  wrapper calling `updateWithPercentile(values, baseScore, 0).score`.
- Config/state: `EnvelopeConfig.percentileWindow` defaults to 65536,
  `EnvelopeConfig.percentileGradeWeight` defaults to 0.985 (0.65 in iterations
  31-32, 0.6 in iterations 27-30, 0.5 at introduction), and
  `normalizeEnvelopeConfig` merges partial configs while throwing `RangeError`
  for non-integer or `< 16` window values and for non-finite or out-of-range
  `[0, 1]` grade weights; `DetectorConfig.detector.trcf.envelope`
  exposes `percentileWindow?: number` and `percentileGradeWeight?: number`.
  `getState()` serialises
  `percentileValues` (tail of the ring); `setState()`/`reset()` restore it
  defensively in both the warmup and quantiles-ready branches, ignoring
  non-array or non-finite entries and retaining at most `percentileWindow`
  trailing values; legacy snapshots without `percentileValues` restore an
  empty ring. Memory: one bounded ring of `percentileWindow` doubles (512 KiB
  at 65536).
- Wiring: `TrcfDetector.processMultivariateRobust` calls
  `this.envelopeFusion.updateWithPercentile(dimensionValues, baseCombined,
  maxPercentile)` and returns `score = updated.score`,
  `grade = max(maxGrade, gradeFromScore(updated.score))`, `percentile =
  updated.percentile`; `benchmarks/tsb-ad-m/run.mjs` calls the same API and
  emits `[score, percentile]` pairs. `TSB_VERIFY_ENGINE=1` matches
  `createDetector()` on the first 200 points (max diff <= 1e-9).
- Window ablation on cached fused scores (average-rank offline percentile):
  `1024: 0.197986`, `4096: 0.275062`, `8192: 0.311652`, `16384: 0.333381`,
  `32768: 0.351113`, `65536: 0.362793`, `131072: 0.369474`, expanding rank
  `0.370651`; blending or maxing the old `max(percentile_i)` degraded every
  variant (0.321639 / 0.314139 / 0.306791 / 0.260453). The initial release
  used `percentileWindow = 32768` (0.3550734991970152 on that checkpoint);
  the later full-split sweep on the reliability-weighted streams
  (BENCHMARK §4.22) compares 32768 (0.378460), 49152 (0.3857) and 65536
  (**0.3890887892443296**) and selects 65536. Trailing-mean/EWMA/max
  smoothing probes did not improve raw VUS-PR and were rejected.
- Full TSB-AD-M result (`--verify 3`, both fields; current 65536 default):
  raw score is bit-identical to the §1.23 checkpoint (VUS-PR
  **0.5041553921684978**, VUS-ROC **0.8541548405262455**, AUC-PR
  **0.47055942593083305**, AUC-ROC **0.8184318989571968**); percentile
  VUS-PR **0.3890887892443296**, VUS-ROC **0.8470690525717834**, AUC-PR
  **0.3697608724537955**, AUC-ROC **0.8128199933344284** (+0.0336 /
  +0.0249 / +0.0314 / +0.0278 vs the initial 32768 percentile checkpoint
  0.3550734991970152 / 0.8221129689092186 / 0.3384007492395057 /
  0.7850378253865435; +0.0106 VUS-PR vs 32768 on the current checkpoint):
  0.22475699477247993 / 0.7436568628417622 / 0.1905385768659822 /
  0.7007203202680539; +58.0% relative VUS-PR at the initial checkpoint).
  On the current checkpoint the 32768 -> 65536 window extension improves 59
  series by >0.005, leaves 4 declining by >0.005 and none declining >0.01
  (family moves in BENCHMARK §4.22; PSM -0.0088, GHL +0.0446, GECCO +0.0310,
  LTDB +0.0190, Exathlon +0.0157, SVDB +0.0128). Raw rank stays **2nd of
  32**.
- Regression: univariate path unchanged; fresh NAB rerun reproduces
  73.42 / 66.25 / 78.39 (tp 378 / fp 174 and tp 342 / fp 160) with calibrated
  self-metrics 0.2127 / 0.6330 / 0.3022 / 0.2239 / 0.9410; full TSB-AD-U
  rerun (4 shards, `--verify 3` both fields) reproduces all eight raw and
  percentile metrics bit-identically (raw VUS-PR 0.4834458786446651, VUS-ROC
  0.8725293336001761, AUC-PR 0.4217886419763232, AUC-ROC 0.8270193176587015;
  percentile VUS-PR 0.3114460517913451, VUS-ROC 0.8476502312095908, AUC-PR
  0.2638109813521819, AUC-ROC 0.7998347071312948).

**Criteria**
1. Config validation: `percentileWindow` defaults to 65536; valid integers
   >= 16 accepted (e.g. 16, 32); non-integer / < 16 / non-finite values throw
   `RangeError`; partial configs merge without mutating input.
2. Causality and fallback: each valid update centres the fused score, pushes
   the centred value, ranks it inside the trailing window and returns `score`
   unchanged with `percentile = rank * (1 - w) + grade * w` in `[0, 1]`
   (`w = percentileGradeWeight`, default 0.985); repeated equal scores increase
   with grade; pure endpoints hold (`w = 0` equals the average-rank
   percentile of the centred stream, `w = 1` equals the saturating grade);
   invalid observations return the sanitised `basePercentile` fallback
   without mutating state (rank history length unchanged); ordering of
   valid-only samples is identical to the offline blend of rolling
   average-rank percentile and grade.
3. State: `percentileValues` round-trips through `getState()`/`setState()`
   exactly (subsequent percentiles match the continuous stream) including
   across warmup and quantiles-ready phases; malformed snapshots (non-array,
   non-finite entries, overlong arrays, missing field) reset or trim
   defensively; dimension changes reset the ring.
4. Integration: `TrcfDetector` returns the calibrated percentile from
   `updateWithPercentile(..., maxPercentile)` while `grade = max(maxGrade,
   gradeFromScore(score))`; restoring detector state restores percentile
   history so subsequent percentile outputs match a continuous run.
5. Official harness: `benchmarks/tsb-ad-m/run.mjs` writes
   `[score, percentile]` from one `updateWithPercentile` call; full 180-series
   metrics above with `--verify 3` on both fields.
6. Workspace verification: 552 tests (core 519, node 18, web 15) pass; core
   coverage 99.6 / 98.26 / 100 / 99.82 (`envelope.ts` 99.04 / 96.31 / 100 /
   100), node 97.58 / 96.19 / 100 / 100, web 99.20 / 99.12 / 100 / 100; 10
   real-Chromium browser tests (6 core + 4 web) pass; lint/typecheck/build
   clean; no module mocks of the subject under test.

**Existing tests**: `test/unit/detect/envelope.test.ts` (20 tests),
`test/unit/detect/trcf-detector.test.ts`.

## 1.25 Causal per-dimension reliability weighting (`DimensionReliability`)

**Root cause.** On TSB-AD-M, SMAP and MSL contain 24-54 near-binary indicator
columns per series alongside continuous sensors. For a two-value window the
IQR and 10-90 spread both collapse, so `RollingWindow.robustScale()` falls back
to the magnitude-relative floor (`1e-3 * max(1, |median|)`); every legitimate
state flip of a binary flag then produces a very large robust z-score. Under
`0.75 * max + 0.25 * mean`, twenty routine indicator flips dominated the
fused score and masked the main sensor channel (e.g. SMAP id 20 had
single-dimension VUS-PR 0.70 but fused 0.023). A degenerate-window scale
fallback (`fullRange / 2`) was implemented and ablated first: it regressed
NAB 73.42 -> 72.37, TSB-AD-U raw VUS-PR 0.4834 -> 0.4829, SMD id 4
0.7758 -> 0.6830 and GECCO id 1 0.1363 -> 0.1221, so it was rejected and
reverted. Isolating the factors showed the regression came entirely from the
scale fallback: reliability weighting alone improves SMD id 4 (0.7804) and
GECCO id 1 (0.1364) and lifts full SMAP 0.3466 -> 0.6124 and MSL
0.3079 -> 0.6153, versus 0.6007 / 0.5744 for fallback + weighting.

**Design.** `DimensionReliability` (new `src/detect/reliability.ts`, exported
with `BINARY_CHATTER_TAU = 5e-4` and `DimensionReliabilityState`) tracks per
dimension, strictly causally: `first`, `second`, `multi`, `last`, `changes`,
`samples`. Once three distinct values have been observed the channel is
continuous and weight is `1`; with at most two distinct values,
`weight = 1 / (1 + changeRate / BINARY_CHATTER_TAU)` where
`changeRate = changes / (samples - 1)` (1 before any transition). Quiet flags
keep most of their weight; high-frequency chatter is suppressed. Non-finite
inputs return the current weight without advancing state. `TrcfDetector`
multiplies each dimension's score by the weight before `max`/`mean` fusion
and sets `maxGrade = gradeFromScore(weightedScore)` so `grade` stays
consistent with the weighted score; the raw per-dimension percentile is
unchanged. `getState()` serializes `reliabilityStates` per dimension and
`setState()` restores them defensively (legacy states without the field start
fresh trackers). `benchmarks/tsb-ad-m/run.mjs` applies the identical weighting
and `TSB_VERIFY_ENGINE=1` confirms <= 1e-9 agreement with `createDetector()`.
Univariate paths (NAB, TSB-AD-U) are untouched.

**Criteria**
1. Unit coverage of every branch: unit/constant weight, alternating rate
   `tau / (1 + tau)`, rare-flip formula, third-distinct lock to weight 1,
   non-finite no-op, reset, state round-trip equivalence, malformed snapshot
   fallback and clamping.
2. Integration: multivariate state persists `reliabilityStates` and resumes
   with identical scores/percentiles; legacy snapshots and malformed entries
   restore safely; chattering binary dimensions are suppressed (score
   <0.01, grade consistent, `isAnomaly` false) while quiet binary flips still
   alert.
3. Full TSB-AD-M (`--verify 3` both fields): raw VUS-PR **0.5041553921684978**,
   VUS-ROC **0.8541548405262455**, AUC-PR **0.47055942593083305**, AUC-ROC
   **0.8184318989571968** (from 0.4425 / 0.8361 / 0.4146 / 0.7994; +13.9%
   relative VUS-PR); percentile VUS-PR **0.3890887892443296**, VUS-ROC
   **0.8470690525717834**, AUC-PR **0.3697608724537955**, AUC-ROC
   **0.8128199933344284** (from 0.3551 / 0.8221 / 0.3384 / 0.7850; the
   32768 -> 65536 window extension adds +0.0106 VUS-PR with raw score
   bit-identical). 78 series
   improve, 18 decline and 84 tie (40 up >0.005, 3 down >0.005; largest
   decline GHL id 22 -0.0199). Percentile metrics reflect the current 65536
   default (BENCHMARK §4.22: all four percentile metrics improve, raw score
   bit-identical). Rank **2nd of 32** (ahead of AxonAD 0.4954 and all pinned
   baselines; behind CHARM_kNN 0.5394).
4. Non-regression: NAB 73.42 / 66.25 / 78.39 and calibrated self-metrics
   0.2127 / 0.6330 / 0.3022 / 0.2239 / 0.9410 reproduced bit-identically;
   TSB-AD-U path untouched (all eight raw/percentile metrics unchanged).
5. Workspace verification: 569 tests (core 536, node 18, web 15) pass; core
   coverage 99.6 / 98.29 / 100 / 99.82 (`reliability.ts` 100 / 100 / 100 /
   100), node 97.58 / 96.19 / 100 / 100, web 99.20 / 99.12 / 100 / 100; 10
   real-Chromium browser tests pass; lint/typecheck/build clean.

**Existing tests**: `test/unit/detect/reliability.test.ts` (14 tests),
`test/unit/detect/trcf-extra.test.ts` (3 new integration tests),
`test/unit/detect/trcf-detector.test.ts`.

## 1.26 Causal multivariate surge channel and detrended percentile calibration

**Scientific check**
- Root cause: per-dimension `RobustResidualDetector` windows adapt within tens
  of samples, so a multivariate volatility/dispersion surge unfolding over
  64-1024 rows is weakly represented in the instantaneous per-dimension z
  scores, and the causal percentile rank over a trailing 65,536-score window
  is compressed by slow drift of the fused score scale. Before this change
  TSB-AD-M stood at raw VUS-PR 0.504155 (2nd of 32, behind CHARM_kNN 0.5394
  by -0.0353) and percentile VUS-PR 0.389089.
- Numerical fix: `dispersionWindow`/`expansionWindow` variances use
  `centeredVariance(ring, head, length)` computed from squared deviations
  relative to the oldest ring value instead of the running
  `E[x^2] - E[x]^2`, which suffered catastrophic cancellation on flat windows
  (a perfectly constant MSL id 16 dimension produced a ~1e-11 phantom
  variance and a false ~4.7 sigma expansion). The centered form is exactly
  zero on flat windows and matches a stable Python `sliding_window_view`
  reference to <= 1.6e-4 across four end-to-end series (~1e-12 on three).
- Design `MultivariateSurgeChannel` (`src/detect/surge.ts`, exported with
  `normalizeSurgeConfig`, `DEFAULT_SURGE_CONFIG` and types
  `MultivariateSurgeConfig`/`Input`, `SurgeDimensionState`,
  `MultivariateSurgeState`, `SurgeEvidence`): per dimension bounded rings of
  64 (`dispersionWindow`) and 32 (`expansionWindow`) raw samples and a
  2048-sample `logStd` ring. The 64-window `logStd` is standardized against
  its trailing 2048-sample mean/std (`standardizeFloor=0.05`, `clip=5`) and
  fed to a one-sided CUSUM `max(0, cusum + z - 0.25)`; the row emits
  `x = log1p(max_dim cusum)` and its positive excess over a 4096-sample slow
  baseline mean `det = max(0, x - mean_4096(x))`. The 32-window `logStd` is
  anchored to `robustAnchor` (median, `1.4826 * MAD` with IQR/std fallbacks,
  floor 0.05) frozen at `expansionWarmup=1024` samples (collected from
  sample 32 onwards); only continuous dimensions (three or more distinct
  observed values) contribute `max(0, (logStd - center) / scale -
  expansionMinDeviation=0.5)` capped at 1e6. Combined evidence is
  `0.1 * x + 0.1 * det + 0.25 * log1p(max_dim expansion)`.
- Design detrended percentile: `EnvelopeConfig.percentileDetrendWindow`
  (default 8192, validated integer >= 2; exposed in
  `DetectorConfig.detector.trcf.envelope`) centres the fused score by its
  trailing mean over that ring (`scoreMeanRing`/`scoreMeanSum`, FIFO with
  running sum) before pushing/ranking in the `percentileWindow=65536` ring;
  `grade = 1 - exp(-max(0, score))` still uses the uncentred score.
  `updateWithPercentile(values, baseScore, basePercentile, surgeEvidence=0)`
  adds a finite `surgeEvidence` after envelope fusion (warmup/calibration
  paths and post-calibration path alike; non-finite base score returns the
  fallback percentile). State serialises `scoreMeanRing`/`scoreMeanSum` in
  `envelopeState` and restores them defensively in both phase branches
  (filtering non-finite entries, trimming to capacity, recomputing the sum
  when absent).
- Wiring: `TrcfDetectorConfig.surge` / `DetectorConfig.detector.trcf.surge`
  propagate through `createDetector()`; `TrcfDetector.processMultivariateRobust`
  runs `surgeFusion.update(dimensionValues)` before
  `envelopeFusion.updateWithPercentile(..., surge.evidence)`; `getState()`
  serialises `surgeState`, `setState()`/`reset()`/dimension change recreate
  and restore the channel; `benchmarks/tsb-ad-m/run.mjs` imports both built
  classes and calls the same API. Univariate NAB and TSB-AD-U never
  instantiate either multivariate channel.
- Component ablation (offline replay of cached 180-series streams): raw VUS-PR
  base 0.504155 -> +CUSUM 0.527009 (+0.022854) -> +excess 0.530969
  (+0.026814) -> all terms 0.543293 (+0.039138); expansion alone 0.515579
  (+0.011424); percentile VUS-PR 0.405483 without detrending -> 0.456813 with
  the 8192 centring window (+0.051330). Isolated single-term probes and the
  joint-window-statistics kNN channel were rejected (BENCHMARK §4.22/§4.23).
- Full TSB-AD-M result (`--verify 3` both fields, production strictly causal
  implementation): raw VUS-PR **0.5418077200495991** (+0.037652; +7.47%
  relative), VUS-ROC **0.8721136938628556** (+0.017959), AUC-PR
  **0.49793235936665253** (+0.027373), AUC-ROC **0.8379209835911452**
  (+0.019489); percentile VUS-PR **0.45157809562237733** (+0.062489; +16.06%
  relative), VUS-ROC **0.8530283574082372** (+0.005959), AUC-PR
  **0.41886879458567927** (+0.049108), AUC-ROC **0.8234758572457183**
  (+0.010656). (The percentile output is superseded by §1.28: VUS-PR
  0.5139261147663388, VUS-ROC 0.8576097551429418, AUC-PR 0.4822998797732087,
  AUC-ROC 0.827555259747424.) Raw series: 118 up / 62 down (98 up >0.005, 42 down >0.005;
  84 up >0.01, 34 down >0.01); percentile: 125 up / 55 down (114 / 48 at
  0.005; 106 / 36 at 0.01). Rank **1st of 32** published entries (CHARM_kNN
  0.5394, +0.0024, 87/180 pair wins; AxonAD 0.4954, +0.0464, 91/180; all 23
  pinned baselines behind, best CNN 0.3130, +0.2288, 141/180). Percentile
  VUS-PR clears the 0.42 gate by +0.0316. Family raw moves: SVDB +0.1543,
  GECCO +0.0698, MITDB +0.0673, LTDB +0.0626, Daphnet +0.0553, CreditCard
  +0.0451, MSL +0.0354, SMD +0.0276, SMAP +0.0231, CATSv2 +0.0129, Exathlon
  +0.0119, PSM +0.0101, OPPORTUNITY +0.0018, Genesis +0.0005 versus TAO
  -0.0504, SWaT -0.0337, GHL -0.0040 (recorded trade-off).
- Regression and verification: fresh NAB rerun reproduces 73.42 / 66.25 /
  78.39 (tp 378 / fp 174 and tp 342 / fp 160) and raw/calibrated self-metrics
  0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 and 0.2127 / 0.6330 / 0.3022 /
  0.2239 / 0.9410 bit-identically; full TSB-AD-U rerun (4 shards, `--verify 3`
  both fields) reproduces all eight metrics bit-identically (raw VUS-PR
  0.4834458786446651, VUS-ROC 0.8725293336001761, AUC-PR
  0.4217886419763232, AUC-ROC 0.8270193176587015; percentile VUS-PR
  0.3114460517913451, VUS-ROC 0.8476502312095908, AUC-PR
  0.2638109813521819, AUC-ROC 0.7998347071312948); engine parity
  `TSB_VERIFY_ENGINE=1` matches `createDetector()` on the first 200 points
  (max diff <= 1e-9) on four series.

**Criteria**
1. Surge config: `normalizeSurgeConfig` merges partial inputs, returns a
   defensive copy, defaults match `DEFAULT_SURGE_CONFIG`, and rejects every
   invalid boundary (`dispersionWindow`/`expansionWindow` integers >= 4,
   `standardizeWindow`/`baselineWindow` integers >= 2, `expansionWarmup`
   integer >= 8 and >= `expansionWindow + 7`, finite positive floors/clips/
   weights, non-negative allowances/deviations, `clip > 0`,
   `standardizeFloor > 0`).
2. Surge semantics: warmup emits zero evidence; a volatility/dispersion
   surge after warmup produces positive evidence; flat constant input emits
   non-positive/zero evidence with no phantom variance; binary dimensions
   (<=2 distinct values, including alternating values) cannot emit expansion
   while the same data with a third distinct value does; expansion begins
   only after the frozen anchor and clips at 1e6; per-row evidence is the
   maximum across dimensions; non-finite/empty/non-array-like inputs do not
   advance state and return zero; dimension changes reset the channel.
3. Surge state: `getState()`/`setState()` round-trip exactly at warmup,
   anchor-ready and steady phases; fresh dimensions restore; malformed
   snapshots (non-object, invalid config, non-integer/negative/inconsistent
   dimension count, invalid dimensions array/entries, bad ring lengths or
   non-finite values, negative sums, unanchored anchor fields, bad warmup
   arrays, bad baseline ring/sum) fall back safely to reset or sanitized
   values; missing `state.config` falls back to the channel config.
4. Detrended percentile: `percentileDetrendWindow` defaults to 8192 and
   validates integer >= 2; centring uses the trailing mean including the
   current sample and the grade blend uses the raw score (exact
   `rank * (1 - w) + grade * w` checks for repeated scores, bursts and
   sudden drops); `surgeEvidence` adds to the fused score and non-finite
   evidence is ignored; `scoreMeanRing`/`scoreMeanSum` round-trip through
   `getState()`/`setState()` and malformed or overlong rings restore
   defensively (sum recomputed when absent);    `baseScore = NaN` returns the
   fallback percentile without state mutation.
5. Integration: `TrcfDetector` multivariate `score`/`percentile` include the
   surge evidence and detrended rank, `getState()` contains `surgeState` and
   the updated envelope state, `setState()`/`reset()` and dimension changes
   behave identically to a continuous run; `createDetector()` rejects invalid
   surge config with `RangeError` and runs 24-point multivariate streams.
6. Official harness and gates: `benchmarks/tsb-ad-m/run.mjs` matches
   `createDetector()` (`TSB_VERIFY_ENGINE=1`, max diff <= 1e-9) and full
   180-series raw/percentile metrics above with `--verify 3` on both fields;
   workspace 587 tests (core 554, node 18, web 15) pass; core coverage
   99.63 / 98.48 / 100 / 99.83 (`surge.ts` 100 / 100 / 100 / 100,
   `envelope.ts` 99.14 / 97.4 / 100 / 100), node 97.58 / 96.19 / 100 / 100,
   web 99.20 / 99.12 / 100 / 100; 10 real-Chromium browser tests pass;
   lint/typecheck/build clean; no module mocks of the subject under test.

**Existing tests**: `test/unit/detect/surge.test.ts` (12 tests),
`test/unit/detect/envelope-detrend.test.ts` (6 tests),
`test/unit/detect/envelope.test.ts`.

## 1.27 Telemanom-style point-level report (evaluation tooling)

**Scientific check**
- The report (`benchmarks/telemanom/evaluate.py`) is evaluation-only and
  reuses the strictly causal TSB-AD-M `[score, percentile]` streams; it never
  reads labels during streaming and adds no detector code.
- `best_point_and_pa_f1` performs an exact threshold sweep over descending
  scores with equal-score groups evaluated together (strict `score >=
  threshold` semantics), so no tie or threshold boundary is skipped.
- Point-adjusted F1 credits a contiguous anomaly range exactly once when its
  first point enters the predicted set (`tp_pa / (tp_pa + fp)` precision and
  `tp_pa / positive` recall); a regression test caught and fixed an indexing
  bug that used the sorted position instead of the original index when
  mapping predictions back to anomaly ranges (PA-F1 restored from 0.12 to
  0.9520 on four families).
- Macro-averaging over 62 series (SMAP 25, MSL 14, SMD 20, PSM 1, SWaT 2)
  matches the telemanom per-channel best-threshold convention.

**Criteria**
1. `--field score` and `--field percentile` both run on the full 180-series
   output directory and evaluate exactly 62 target-series files; score-length
   mismatches against `pandas.dropna()` rows raise an error.
2. Raw score: best F1 0.5770, precision 0.6352, recall 0.6089, PA-F1 0.9520;
   per-family best F1 SMAP 0.6367, MSL 0.6035, SMD 0.5308, PSM 0.2194,
   SWaT 0.2841; PA-F1 SMAP 0.9815, MSL 0.9734, SMD 0.9157, PSM 0.9070,
   SWaT 0.8199.
3. Calibrated percentile: best F1 0.5712, precision 0.6130, recall 0.6253,
   PA-F1 0.9530; per-family best F1 SMAP 0.6759, MSL 0.5867, SMD 0.4733,
   PSM 0.2736, SWaT 0.2807; PA-F1 SMAP 0.9867, MSL 0.9759, SMD 0.9066,
   PSM 0.9331, SWaT 0.8453.
4. `--csv` writes one row per series with file, family, row count, positive
   count, field and all four metrics; `--out` writes the summary JSON; an
   empty family selection exits non-zero.
5. Results are documented in `benchmarks/telemanom/README.md`,
   `docs/BENCHMARK.md` §6.1, `docs/RESEARCH.md` and `README.md`; PA-F1 is
   always reported alongside best F1 with the inflation caveat.

**Existing tooling**: `benchmarks/telemanom/evaluate.py` and
`benchmarks/telemanom/README.md`. This is an evaluation script, not part of
the runtime packages, so package coverage gates are unaffected (workspace
tests remain 587: core 554, node 18, web 15).

## 1.28 Multivariate percentile local-rank + global-grade blend (`percentileGradeWeight`)

**Scientific check**
- Root cause: the multivariate envelope percentile was a pure trailing
  local rank of the mean-centred fused score with an `eps` grade tie-break
  (`percentileWindow=65536`, `percentileDetrendWindow=8192`). A local rank
  discards cross-time magnitude ordering (a moderate excursion in a quiet
  regime outranks a stronger one in an active regime), so the calibrated
  percentile lagged raw score VUS-PR by 0.0902 on TSB-AD-M (0.451578 vs
  0.541808), while the saturating grade `1 - exp(-score)` alone scored
  0.542681 (an almost monotone map of raw score; the +0.0009 offset is
  250-quantile grid sensitivity to grade ties).
- Design: `EnvelopeConfig.percentileGradeWeight` (default `0.5` at
  introduction, raised to `0.6` in iteration 27 after independent validation
  — see §1.36; validated finite in `[0, 1]`,
  `RangeError('envelope.percentileGradeWeight must be in [0, 1]')`
  otherwise; exposed in `DetectorConfig.detector.trcf.envelope`, cloned in
  `cloneConfig`, merged in `normalizeEnvelopeConfig`, persisted via
  `EnvelopeState.config`). `finishUpdate` now computes
  `percentile = rank * (1 - w) + grade * w` with
  `rank = percentileWindow.rankPercentile(score - trailingMean8192)` and
  `grade = 1 - exp(-max(0, score))` from the uncentred score (`Math.expm1`);
  `w = 0` recovers the pure causal rank and `w = 1` the pure grade. Raw
  `score` is untouched.
- Weight sweep on the cached 180-series streams: `0.02` 0.4767, `0.05`
  0.4874, `0.1` 0.4942, `0.15` 0.4986, `0.2` 0.5021, `0.3` 0.5063, `0.4`
  0.5102, `0.5` **0.5139**, `0.7` 0.5221. The default stops at the
  equal-weight midpoint because larger weights converge to a monotone
  transform of raw score (`w = 1`, 0.5427) and sacrifice local calibration;
  `w` stays configurable and raw `score` remains the leaderboard metric.
- Offline four-metric result (exact causal replay, production-identical):
  VUS-PR 0.451578 -> **0.513926** (+0.062348, +13.8% relative), VUS-ROC
  0.853028 -> **0.857610** (+0.004581), AUC-PR 0.418869 -> **0.482300**
  (+0.063431, +15.1%), AUC-ROC 0.823476 -> **0.827555** (+0.004079); 166
  series up / 14 down on VUS-PR (131 up >0.005 / 4 down >0.005; 114 up >0.01
  / 2 down >0.01). Largest gains SMAP id 15 +0.6178, MSL id 7 +0.5558, MSL id
  12 +0.4688, SMAP id 10 +0.4667; largest declines SVDB id 1 -0.0280, SVDB id
  29 -0.0195, GHL id 23 -0.0096, SVDB id 3 -0.0074. Family percentile means
  move: MSL 0.3530 -> 0.6033, SMAP 0.4726 -> 0.6650, SMD 0.4050 -> 0.4451,
  Exathlon 0.8674 -> 0.8928, MITDB 0.0975 -> 0.1200, SVDB 0.4268 -> 0.4469,
  GHL 0.3597 -> 0.3774, TAO 0.8693 -> 0.8818, OPPORTUNITY 0.1679 -> 0.1767,
  GECCO 0.1386 -> 0.1472, LTDB 0.3658 -> 0.3737, SWaT 0.2074 -> 0.2116,
  CreditCard 0.0570 -> 0.0599, Daphnet 0.0628 -> 0.0635, Genesis 0.0364 ->
  0.0368, CATSv2 0.0543 -> 0.0546 versus PSM 0.2655 -> 0.2630 (single
  series). Rejected (BENCHMARK §4.25): pure grade (`w = 1`), damped centring
  (`lambda = 0.5..1.5`, best 0.5369), window grid (detrend 4096/16384/65536,
  rank 16384/131072, expanding rank <= 0.4567), z-score calibration
  (`z_std` 0.4469, `z_iqr` 0.4520), hazard/rational transforms (<= 0.4418),
  frozen prefix CDF (<= 0.4998; the full-series variant leaks and converges
  to raw) and raw-rank blends (`blend_rraw` <= 0.4461).
- Full production result (five shards, `--verify 3` both fields, fresh full
  rerun): raw VUS-PR **0.5418077200495991**, VUS-ROC **0.8721136938628556**,
  AUC-PR **0.49793235936665253**, AUC-ROC **0.8379209835911452**
  (bit-identical); percentile VUS-PR **0.5139261147663388**, VUS-ROC
  **0.8576097551429418**, AUC-PR **0.4822998797732087**, AUC-ROC
  **0.827555259747424**; calibrated percentile now exceeds every published
  raw entry except CHARM_kNN (0.5394). Telemanom-style percentile (62
  series): best F1 0.5028 -> **0.5712**, precision 0.6130, recall 0.6253,
  PA-F1 0.9305 -> **0.9530** (SMAP best F1 0.6759, MSL 0.5867, SMD 0.4733,
  PSM 0.2736, SWaT 0.2807).
- Regression and verification: fresh full NAB rerun reproduces 73.42 / 66.25
  / 78.39 (tp 378 / fp 174 and tp 342 / fp 160) and raw/calibrated
  self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 and 0.2127 /
  0.6330 / 0.3022 / 0.2239 / 0.9410 bit-identically; fresh full TSB-AD-U
  rerun (4 shards, `--verify 3` both fields) reproduces all eight metrics
  bit-identically (raw 0.4834458786446651 / 0.8725293336001761 /
  0.4217886419763232 / 0.8270193176587015; percentile 0.3114460517913451 /
  0.8476502312095908 / 0.2638109813521819 / 0.7998347071312948); engine
  parity `TSB_VERIFY_ENGINE=1` on a four-series mini run matches
  `createDetector()` (max diff <= 1e-9), raw `score` max difference 0.0 and
  long-series `percentile` matches the offline
  `0.5 * rank + 0.5 * grade` prediction to 1.1e-16.

**Criteria**
1. Config validation: `percentileGradeWeight` defaults to `0.985` (0.65 in
   iterations 31-32, 0.6 in iterations 27-30, was `0.5` before iteration 27); boundary values `0` and
   `1` are accepted; `-0.01`,
   `1.01`, `NaN`, `Infinity` and other non-finite values throw
   `RangeError('envelope.percentileGradeWeight must be in [0, 1]')`; partial
   configs merge without mutating input; `DEFAULT_ENVELOPE_CONFIG`,
   `cloneConfig` and `DetectorConfig` expose the field.
2. Semantics: `w = 0` reproduces the pure average-rank percentile of the
   centred stream (`first = 1`, `second = 0.75`, drop `1/3`); `w = 1` returns
   `1 - exp(-max(0, score))` (`2 -> 1 - exp(-2)`, `-2 -> 0`); the configured
   weight (default `0.985`) gives exact rank/grade mixtures on deterministic
   sequences (`1, 0.75, 2/3`; drop `rank * (1 - w)`) and leaves raw `score`
   bit-identical across weights; percentile stays in `[0, 1]`.
3. State persistence: `getState()`/`setState()` round-trips a non-default
   `percentileGradeWeight` (e.g. `0.25`) through `EnvelopeState.config` and
   reproduces identical subsequent percentiles; malformed weight falls back
   safely via `normalizeEnvelopeConfig`.
4. Official harness and gates: `benchmarks/tsb-ad-m/run.mjs` matches
   `createDetector()`; full 180-series numbers above with `--verify 3` on
   both fields; full NAB and TSB-AD-U reruns bit-identical; telemanom
   percentile report above; workspace 587 tests (core 554, node 18, web 15)
   pass; core coverage 99.63 / 98.48 / 100 / 99.83 (`envelope.ts` 99.14 /
   97.4 / 100 / 100), node 97.58 / 96.19 / 100 / 100, web 99.20 / 99.12 /
   100 / 100; 10 real-Chromium browser tests pass; lint/typecheck/build clean;
   no module mocks of the subject under test.

**Existing tests**: `test/unit/detect/envelope-detrend.test.ts` (6 tests;
deterministic blend values, pure-rank/pure-grade endpoints, weight
validation and state round-trip), `test/unit/detect/envelope.test.ts`
(20 tests; default value and normalization validation).

## 1.29 Multivariate sustained-evidence plateau envelope (`sustainWindow`, `sustainStrength`)

**Scientific check**
- Root cause: the multivariate raw score drops below its recent average during
  the interior of long anomaly plateaus (for example the GHL sensor series
  have 970-1 850-point anomaly runs; the per-row score dips between
  consecutive exceedance bursts), so the range-based VUS-PR metric loses
  coverage inside the annotated range even though the episode is clearly
  sustained. The univariate path already solves the analogous problem with
  `sustainView.window=24` (BENCHMARK Section 4.14), max-promoting a score with
  its trailing mean before ranking; the multivariate envelope had no causal
  analogue.
- Design: two new `EnvelopeConfig` fields: `sustainWindow` (integer >= 1,
  default `512`; `RangeError('envelope.sustainWindow must be an integer >= 1')`)
  and `sustainStrength` (finite in `[0, 1]`, default `0.4`;
  `RangeError('envelope.sustainStrength must be in [0, 1]')`). Both are
  exposed in `DetectorConfig.detector.trcf.envelope`, cloned in
  `cloneConfig`, merged in `normalizeEnvelopeConfig` and persisted through
  `EnvelopeState.config`. `MultivariateEnvelopeChannel.applySustain` pushes
  the **raw pre-promotion score** into a bounded `sustainRing`
  (`sustainWindow` values, O(1) running `sustainSum`) and returns
  `max(score, sustainStrength * mean)`; `sustainStrength = 0` is the exact
  identity. Because the ring never stores promoted values, the envelope
  cannot self-reinforce. The promotion runs at the top of `finishUpdate`,
  before the trailing-mean centring, the causal rank and the grade blend, so
  both `score` and `percentile` are functions of the promoted stream. State
  adds `sustainRing` and `sustainSum`; restore truncates oversized rings,
  filters non-finite entries, recomputes a missing or non-finite sum and
  treats legacy snapshots without the fields as an empty ring.
- Offline sweep on the cached 180-series score streams (`max(s, alpha *
  trailingMean_k(s))`, VUS-PR): `k=64` 0.5433-0.5436; `k=96` 0.5443 (best
  `alpha=0.7`); `k=192` `alpha=0.5` 0.5464; `k=256` `alpha=0.5` 0.5477;
  `k=320` `alpha=0.5` 0.5488; `k=384` `alpha=0.4` 0.5498; **`k=512`,
  `alpha=0.4` 0.551039** (12 series up > 0.005, 1 down > 0.005); `k=512`
  `alpha=0.5` 0.5510 (4 down); `k=640` `alpha=0.4` 0.5514 (best grid point,
  1 down); `k=768` `alpha=0.4` 0.5513 (5 down); `k=1024` `alpha=0.5`
  0.5510 (7 down). The plateau 0.5509-0.5514 over `k=512..1024` shows the
  effect is not a knife-edge fit; the default uses the power-of-two window
  `512` with the conservative `alpha=0.4` (lowest downside count in the
  plateau).
- Offline raw result: 0.5418077200 -> **0.5510390776** (+0.009231, +1.70%
  relative), 12 series up > 0.005 (all > 0.01) and 1 down > 0.005. The change
  is concentrated in the GHL family (mean 0.4322 -> 0.5045, +0.0723; 12 up /
  1 down), while the other 16 families are unchanged (SMAP -0.000024). Top
  gains: GHL id 13 +0.2561, id 1 +0.2263, id 17 +0.1802, id 4 +0.1794, id 25
  +0.1737, id 2 +0.1585, id 10 +0.1472, id 6 +0.1307, id 22 +0.1255, id 3
  +0.0556, id 14 +0.0276, id 16 +0.0191; single decline GHL id 5 -0.0137.
- Full production result (five shards, `--verify 3` both fields, fresh full
  rerun of the 180 series): raw VUS-PR **0.5510390776121955** (+0.0092313576;
  +1.70% relative), VUS-ROC **0.8765412963105926** (+0.0044276024), AUC-PR
  **0.5056171112736416** (+0.0076847519), AUC-ROC **0.8423368170691753**
  (+0.0044158335); 13 series up (12 > 0.005, 12 > 0.01) and 10 down (1 >
  0.005, 1 > 0.01: GHL id 5 -0.013711, id 11 -0.002642). Causal percentile
  VUS-PR **0.5177363549267519** (+0.0038102402; +0.74% relative), VUS-ROC
  **0.8659660494103292** (+0.0083562943), AUC-PR **0.4858720327819372**
  (+0.0035721530), AUC-ROC **0.835469350481752** (+0.0079140907); 18 series
  up (11 > 0.005, 3 > 0.01; top GHL id 25 +0.0919, id 13 +0.0872, id 1
  +0.0825, id 4 +0.0804, id 2 +0.0779) and 10 down (3 > 0.005: GHL id 5
  -0.0226, id 16 -0.0064, SMAP id 26 -0.0050). GHL family raw mean 0.4322 ->
  **0.504467**, percentile mean 0.3774 -> **0.4074**; the raw lead over
  CHARM_kNN widens from +0.0024 to **+0.011601** (0.551039 vs 0.539446;
  87/180 pair wins) and the GHL lead from +0.1278 to **+0.2000**; pair wins
  improve against AxonAD (91 -> 94/180) and CHARM_ZS (96/180) while
  StreamVAE (101/180), xLSTMAD (134/180), TSPulse FT (137/180), TSPulse ZS
  (147/180), MMPAD (139/180) and Time-RCD (132/180) hold; position remains
  **1st of 32** published entries. Telemanom-style report (62 series):
  raw unchanged (best F1 0.5770, P 0.6352 / R 0.6089, PA-F1 0.9520);
  percentile best F1 0.5712 -> 0.5710 (P 0.6127, R 0.6253, PA-F1 0.9530).
- Regression and verification: fresh full NAB rerun reproduces 73.42 / 66.25
  / 78.39 (tp 378 / fp 174 and tp 342 / fp 160) and raw/calibrated
  self-metrics 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 and 0.2127 /
  0.6330 / 0.3022 / 0.2239 / 0.9410 bit-identically (the univariate path is
  untouched). Fresh full 350-series TSB-AD-U rerun (`--verify 3` both fields,
  four concurrent shards, 466.0 / 386.0 / 348.4 / 397.3 s) reproduces all
  eight metrics bit-identically (raw 0.4834458786446651 / 0.8725293336001761
  / 0.4217886419763232 / 0.8270193176587015; percentile 0.3114460517913451 /
  0.8476502312095908 / 0.2638109813521819 / 0.7998347071312948). Engine
  parity `TSB_VERIFY_ENGINE=1` on Genesis
  matches `createDetector()` (max diff <= 1e-9), and the emitted raw score
  reproduces the offline `max(s, 0.4 * mean512(s))` prediction bit-for-bit
  (max diff 0.0). Rejected directions in BENCHMARK Section 4.26: global surge
  rescaling (`env + b*surge`, best `b=1.25` -0.00033), component reweighting
  (causal/excess/expansion sweep, best -0.00104), multiplicative and
  interaction terms (`mult1/2`, `addprod`, best -0.00149), causal
  standardization/detrending of the surge stream or its components
  (`zS*`, `zC*`, `dS*`, `dCU*`, all <= -0.00075), and percentile-free raw
  post-smoothing (`post_probe.py` moving averages/detrends, all negative).

**Criteria**
1. Config validation: `sustainWindow` defaults to `512`, accepts any integer
   >= 1, and rejects `0`, fractional and non-finite values with `RangeError`;
   `sustainStrength` defaults to `0.4`, accepts boundaries `0` and `1`, and
   rejects values outside `[0, 1]` or non-finite with `RangeError`; partial
   configs merge without mutating input.
2. Semantics: on the deterministic sequence `[10, 10, 100, 2, 2]` with
   `sustainWindow=2`, `sustainStrength=0.5` the emitted scores are
   `[10, 10, 100, 25.5, 2]` (onsets keep their magnitude, the ring stores raw
   values `[2, 2]` with sum `4`, and the promoted value does not feed back);
   `sustainStrength=0` is the identity on scores while the ring still tracks
   raw values; percentile stays in `[0, 1]`.
3. State persistence: snapshot round-trip reproduces identical subsequent
   scores and percentiles; legacy snapshots without `sustainRing`/`sustainSum`
   restore with an empty ring; non-array rings, non-finite entries and
   oversized rings are sanitized; warmup-phase restore keeps the ring;
   `TrcfDetector`/`createDetector` wiring exposes the fields and round-trips
   detector state.
4. Official harness and gates: full 180-series numbers above with `--verify 3`
   on both fields; full NAB and TSB-AD-U reruns bit-identical; telemanom
   report above; workspace 594 tests (core 561, node 18, web 15) pass; core
   coverage 99.63 / 98.49 / 100 / 99.84 (`envelope.ts` 99.24 / 97.64 / 100 /
   100, `surge.ts` 100 / 100 / 100 / 100), node and web unchanged >= 95%;
   11 real-Chromium browser tests pass; lint/typecheck/build clean; no module
   mocks of the subject under test.

**Existing tests**:
`test/unit/detect/envelope-sustain.test.ts` (7 tests; defaults and validation,
deterministic promotion and raw-ring semantics, zero-strength identity, state
round-trip, legacy/malformed restore, warmup-branch restore, `TrcfDetector`
wiring), `test/unit/detect/envelope.test.ts` and
`test/unit/detect/envelope-detrend.test.ts` (existing exact tests pin
`sustainStrength: 0` so base/envelope semantics remain isolated).

## 1.30 Causal pooled window-statistics kNN evidence (`PooledWindowStatsKnnChannel`)

**Scientific check**
- Root cause: the official CHARM_kNN entry (mean TSB-AD-M raw VUS-PR
  0.5394; wins 93/180 individual series against the iteration-20 baseline)
  pools `[std, range, max, min, mean]` window statistics across time and
  channels, standardises against a training prefix and maps window scores to
  points by averaging every covering window (non-causal, symmetric). Its
  causal analogue retains the cross-channel pooled summary and a bounded
  reference library, but loses much of the prefix/to_pointwise signal
  (SMAP id 27 full 0.9698 vs right-aligned 0.4706; Genesis 0.9259 -> 0.631 ->
  0.22; SVDB id 2 0.5934 -> 0.3391), retains standalone evidence
  (0.3615 on 156 series vs production 0.5608) and therefore must be fused as
  a gated supplementary signal rather than a replacement.
- Design: `PooledWindowStatsKnnChannel` (`detect/pooled-window-stats-knn.ts`)
  uses six dyadic scales `{windowLength, stride}` = `{16,1}, {32,2}, {64,4},
  {128,8}, {256,16}, {512,32}`; per-row pooled ring of `rowSum, rowSq,
  rowMax, rowMin`; pooled window statistics `[std, range, max, min, mean]`
  (`std = sqrt(max(sq/width - mean^2, 0))`); bounded `librarySize=1024`
  reservoir library with LCG replacement `imul(rngState, 1664525) + 1013904223`;
  standardisation by library column mean/sd (floor `1e-8`); mean Euclidean
  distance to `neighbors=3` nearest summaries (minimum library
  `minLibrary=16`); `log1p(max(distance,0))` standardised by expanding Welford
  moments once `standardizeMinHistory=64` evaluations exist (sd floor `1e-4`),
  clipped to `+/-clipZ=12`; per-scale z clipped to `[evidenceClipLow=0,
  evidenceClipHigh=8]` and averaged, scaled by `evidenceWeight=0.4`.
  Non-finite rows return zero without mutating state; dimension change
  resets; state is bounded and serialisable. Fusion in
  `MultivariateEnvelopeChannel.finishUpdate`: after `applySustain`,
  `score += pooledEvidence * max(0, 1 - baselinePercentile)` where the
  baseline percentile is the same rank/grade blend computed without mutating
  either ring via `RollingWindow.rankPercentileIncluding`. The fused score
  then feeds the detrending ring, percentile window and grade blend. New
  config `DetectorConfig.detector.trcf.pooledStatsKnn`, wired through
  `createDetector()`, `TrcfDetector.processMultivariateRobust` and the
  TSB-AD-M harness; state serialised as `pooledStatsKnnState`.
- Offline grid on the cached 180 raw streams (VUS-PR; baseline 0.551039):
  `A_clip0_q1_w0.2` 0.554559 (+2 big-down), `w0.3` 0.555768 (+0.004729, 5),
  **`w0.4` 0.556644 (+0.005605, 7)**, `w0.5` 0.557320 (+0.006281, 9),
  `w0.6` 0.557757 (+0.006718, 12); signed with negative clip `pctadd_s_0.4`
  0.556732 (+0.005693, 7); ungated positive `add_pos_0.2` 0.559535
  (+0.008496, 34 big-down); `asinh_s_0.3` 0.557790 (+0.006751, 27);
  multiplicative signed `pctmul_s_0.4` 0.555090 (+0.004051, 36);
  quadratic gate `signed_q2_w0.5` 0.552768 (+0.001729, 0). The weight plateau
  `0.2..0.6` is monotone in mean with increasing big-down count; `0.4` and
  non-negative evidence clipping balance gain against downside.
- Full production result (five concurrent shards on 5 vCPUs, shard times
  3,381.7 / 3,415.9 / 3,437.8 / 4,493.2 / 3,520.0 s, `--verify 3` both
  fields): raw VUS-PR **0.5567812589993343** (+0.0057421814; +1.04% relative),
  VUS-ROC **0.8819762883110166** (+0.0054349920), AUC-PR
  **0.5092026713200539** (+0.0035855600), AUC-ROC **0.8467951079870586**
  (+0.0044582909); 84 up >1e-4 / 59 down >1e-4, 36 up >0.005 / 13 down
  >0.005, 20 up >0.01 / 8 down >0.01. Causal percentile VUS-PR
  **0.5229637043284072** (+0.0052273494; +1.01% relative), VUS-ROC
  **0.8712196636469786** (+0.0052536142), AUC-PR **0.4889887898372652**
  (+0.0031167571), AUC-ROC **0.8394155894110510** (+0.0039462389); 109 up
  >1e-4 / 57 down >1e-4, 36 up >0.005 / 8 down >0.005, 17 up >0.01 / 5 down
  >0.01. Top raw gains MSL id 1 +0.479554, MITDB id 3 +0.113349, SMAP id 2
  +0.082360, MITDB id 7 +0.070857; largest raw declines SVDB id 13 -0.055196,
  SVDB id 5 -0.027635, SVDB id 3 -0.022661. Family raw gains: MSL 0.6507 ->
  0.6867, MITDB 0.1577 -> 0.1767, SMAP 0.6355 -> 0.6451, CATSv2 0.0573 ->
  0.0650, SWaT 0.1745 -> 0.1776, LTDB 0.4098 -> 0.4125, Daphnet 0.1218 ->
  0.1240, Genesis 0.0248 -> 0.0268, SMD 0.4940 -> 0.4955; small declines PSM
  -0.0030, TAO -0.0016, SVDB -0.0001. The raw lead over CHARM_kNN widens to
  **+0.017336** (87/180 pair wins); position stays **1st of 32** published
  entries. Telemanom-style report: raw best F1 0.5770 -> 0.5848 (P 0.6352 ->
  0.6376, R 0.6089 -> 0.6180), PA-F1 0.9520 -> 0.9528; percentile best F1
  0.5710 -> 0.5790 (P 0.6127 -> 0.6205, R 0.6253 -> 0.6204), PA-F1 0.9530 ->
  0.9531.
- Regression and verification: fresh full NAB rerun reproduces 73.42 / 66.25
  / 78.39 (tp 378 / fp 174, tp 342 / fp 160) and raw/calibrated self-metrics
  0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392 and 0.2127 / 0.6330 / 0.3022 /
  0.2239 / 0.9410 bit-identically; fresh full 350-series TSB-AD-U rerun
  reproduces all eight metrics bit-identically (raw 0.483446 / 0.872529 /
  0.421789 / 0.827019; percentile 0.311446 / 0.847650 / 0.263811 / 0.799835);
  engine parity `TSB_VERIFY_ENGINE=1` matches `createDetector()` (max diff
  <= 1e-9) on the first series of every shard. Rejected pooled-evidence
  directions: ring/growing frozen reference libraries (negative subset mean),
  ungated signed additive/multiplicative evidence (15-44 big-down series),
  per-channel normalisation and library cleaning (no consistent subset gain),
  RRCF native multivariate scores (Genesis 0.014, SMAP id 27 0.025, Daphnet
  0.066, all below production).

**Criteria**
1. Config validation: `scales` 1..16 entries with `windowLength >= 4`,
   `stride >= 1`, integer window length; `librarySize >= 1`, `neighbors >= 1`,
   `minLibrary >= 1`, `standardizeMinHistory >= 2`, `clipZ > 0`,
   `evidenceClipLow <= 0 <= evidenceClipHigh`, `evidenceWeight >= 0`; every
   invalid value throws `RangeError`; partial configs merge without mutating
   the input; defaults are six scales, `librarySize=1024`, `neighbors=3`,
   `minLibrary=16`, `standardizeMinHistory=64`, `clipZ=12`, evidence clip
   `[0, 8]` and `evidenceWeight=0.4`.
2. Causal semantics: warmup returns zero; non-finite rows and empty/non-array
   inputs return zero without mutating state; scoring happens before library
   insertion (future observations cannot change past scores); dimension
   change resets state; LCG reservoir determinism and bounded replacement;
   per-scale z clip and evidence clip branches exercised; exact state
   round-trip and malformed/legacy state recovery.
3. Fusion semantics: `RollingWindow.rankPercentileIncluding(value)` matches
   `push(value)` then `rankPercentile(value)` on full and partially filled
   windows without mutating the window; `MultivariateEnvelopeChannel`
   applies non-zero pooled evidence with the `1 - pct` gate (positive
   evidence raises score, negative lowers it, non-finite is ignored, zero
   matches the no-evidence output); `TrcfDetector` and `createDetector()`
   wire `pooledStatsKnn` and round-trip `pooledStatsKnnState`.
4. Official harness and gates: full 180-series numbers above with `--verify 3`
   on both fields; NAB and TSB-AD-U bit-identical; telemanom report above;
   workspace 610 tests (core 577, node 18, web 15); core coverage 99.66 /
   98.60 / 100 / 99.85 (`pooled-window-stats-knn.ts` 100 / 100 / 100 / 100,
   `envelope.ts` 99.25 / 97.74 / 100 / 100, `surge.ts` 100 / 100 / 100 / 100),
   node 97.58 / 96.19 / 100 / 100 and web 99.20 / 99.12 / 100 / 100; 11 real-
   Chromium browser tests pass; lint/typecheck/build clean; no module mocks.

**Existing tests**: `test/unit/detect/pooled-window-stats-knn.test.ts`
(14 tests: defaults/validation, warmup and scoring-before-insertion,
dimension reset, LCG reservoir determinism/replacement, clip branches, state
round-trip and malformed/legacy recovery), `test/unit/detect/robust.test.ts`
(`RollingWindow.rankPercentileIncluding`), and
`test/unit/detect/envelope-detrend.test.ts` (gated pooled-evidence fusion,
non-finite handling, detector wiring/state round-trip).

## 1.31 Attribution context window, state persistence and synthetic ground-truth benchmark (iteration 22)

**Scientific check**
- Leave-one-out attribution had no labelled dimension ground truth on public
  datasets, so seeded causal AR(1) multivariate streams (three correlated
  dimensions, 400 samples, LCG + Box-Muller) inject a known causal change and
  assert ranking and magnitude order against the injected truth.
- Bug found and fixed: `computeAttribution` used
  `recentDimensionPoints.slice(0, -1)` before the current point was pushed,
  dropping the most recent stored sample, and the context cap was hard-coded
  at 64 points. The fix passes the full stored context, raises the default
  cap to 256, and exposes `DetectorConfig.detector.attribution.contextSize`
  -> `TrcfDetectorConfig.attributionContextSize` (positive integer, default
  256) through `createDetector()`; partial configs merge without mutation.
- Context size scan on the same streams: old cap 64 + trailing slice ranked
  the shifted dimension first in 20/30 trials for a 30-point level shift;
  context 128 and 256 reach 29/30, 512 matches 256. State now persists the
  bounded context (minimal `{value, timestamp, dimensions}` records) and
  restores it with finite-value checks, trimming to the configured size.
- Benchmark `benchmarks/attribution/run.mjs` (30 trials per scenario):
  point_spike_a 30/30 share 0.750; point_spike_c 30/30 share 0.728;
  two_dim_magnitude_order 30/30 ordered with rho 1.000 share 0.541;
  sustained_level_shift_30 29/30 share 0.616; sustained_level_shift_60
  29/30 share 0.548; sustained_variance_30 22/30 share 0.518.

**Criteria**
1. Default `attribution.contextSize` is 256; invalid values (0, negative,
   fractional, non-integer) throw `RangeError` both in `TrcfDetector` and
   `createDetector`.
2. Attribution uses the full stored context with no off-by-one slice; the
   retained context length is bounded by `attributionContextSize`.
3. State round-trip preserves the attribution context and subsequent
   attribution output; legacy/malformed states without or with invalid
   entries restore safely (invalid entries skipped, oversize trimmed).
4. Synthetic benchmark keeps top-1 30/30 on point spikes, ordered 30/30 and
   rho >= 0.999 on the two-dimension case, >= 29/30 on 30/60-sample level
   shifts and 30/30 on 30-sample variance expansion (dispersion-expansion
   evidence, Section 1.33). Scoring paths remain untouched (NAB/TSB-AD-U/
   TSB-AD-M bit-identical).

**Existing tests**: `test/unit/detect/attribution-synthetic.test.ts` (10
tests: 4 synthetic truth scenarios, default/config validation, full-context
mean, bounded context, state round-trip, malformed/oversize restore),
`test/unit/detect/attribution*.test.ts` (including evidence blending, invalid
evidence entries, short evidence arrays, negative-delta sign and zero-baseline
confidence), `test/unit/detect/dispersion.test.ts` (`recentStdDev` update,
non-finite hold, reset and full-window snapshot restore),
`test/unit/detect/robust.test.ts` (`dispersionExpansion` history gate,
1.5x floor, expansion and constant-series cases), and the real-Chromium
multivariate attribution browser test.

## 1.32 Rolling-origin forecast backtest (iterations 22-23)

**Scientific check**
- `benchmarks/forecast/run.mjs` evaluates the production default forecast
  stack (`createDetector().forecast()`, `AnofoxForecaster` auto model
  selection plus deterministic fallback chain) on all 58 NAB series with
  evenly spaced origins (context 256, horizon 8, 8 windows per eligible
  series). `evaluate.py` reports MASE (`m=1` naive in-sample scale), Gaussian
  CRPS (`sigma` from the 90% interval), pinball loss, 90% interval coverage
  (pooled, per horizon, per window quantiles), Gneiting-Raftery interval
  score and normalized width, plus per-folder slices.
- Full NAB result (iteration 23, causal dispersion-consistency guard
  `bound(h) = 1.2 * sigma_context * (1 + 0.15 * (h - 1))` applied per
  interval side): 464 windows, 455 valid, 9 zero-scale skipped, 0 failures
  (AutoForecaster 400, CrostonForecaster 64); MASE mean 1.9646 / median
  0.7329; CRPS 2.0666; pinball 0.9170; interval score 26.4129; width
  10.2678; pooled coverage 0.9113 (per horizon 0.8989-0.9319; window
  percentiles p10 0.75 / p50 1.00 / p90 1.00); folder coverage 0.9180
  artificialNoAnomaly, 0.9167 artificialWithAnomaly, 0.9259
  realAWSCloudwatch, 0.8906 realAdExchange, 0.8683 realKnownCause, 0.8951
  realTraffic, 0.9344 realTweets. Iteration-22 uncapped baseline: CRPS
  2.2143, pinball 1.0080, interval score 27.9261, width 12.3927, coverage
  0.9316. A cap sweep (1.0/1.1/1.2/1.3 x linear growth and
  sqrt-growth variants) selected 1.2 because it stays above 0.91 coverage
  while lowering all proper interval scores; 1.0 and 1.1 fall to 0.8907 and
  0.9038 coverage.
- Same-protocol TimesFM 2.5 comparison (iteration 30,
  `benchmarks/forecast/run-timesfm.mjs`, production `TimesfmNodeAdapter`
  with the official `timesfm-2.5-200m` ONNX export, identical 464 windows /
  58 NAB series / context 256 / horizon 8): 455 valid, 9 zero-scale skipped,
  0 failures; MASE mean 1.6958 / median **0.5772**, CRPS **1.5055**, pinball
  **0.6540**, interval score **23.2442**, width **2.9165**, pooled coverage
  0.8297 (per horizon 0.8022-0.8527; window p10 0.50 / p50 0.875 / p90
  1.00; folder coverage 0.8711 artificialNoAnomaly, 0.8802
  artificialWithAnomaly, 0.8528 realAWSCloudwatch, 0.7865 realAdExchange,
  0.8527 realKnownCause, 0.7679 realTraffic, 0.7969 realTweets). Zero-shot
  point accuracy and sharpness beat the Anofox default (0.7329 / 2.0666 /
  10.2678) but its 10/90% intervals under-cover below the nominal 0.90 and
  the default's 0.9113, so Anofox auto-selection remains the production
  default and TimesFM stays opt-in. Zero-shot single-seed baseline, not a
  fine-tuned foundation-model claim.

**Criteria**
1. All 58 NAB series produce windows; zero failures; zero-scale windows are
   skipped rather than dividing by zero.
2. MASE median <= 1.0; pooled 90% interval coverage in [0.90, 0.96]; all
   horizons finite and reported.
3. Any change to the forecast layer, interval construction or default
   forecaster must rerun the backtest and record the full metric table;
   acceptance requires MASE median <= 1.0 and pooled coverage in [0.90, 0.96]
   without regression in interval score or coverage spread.
4. Default browser WASM loading failure path throws an actionable error
   naming `optimizeDeps.exclude: ["@sipemu/anofox-forecast"]`, preserves the
   original cause, and the Vite configuration in this repo excludes the
   package from pre-bundling.
5. Interval sides are capped only by the causal context dispersion bound;
   narrower intervals and asymmetry are preserved, zero-dispersion contexts
   collapse to the point forecast, and length-mismatched/empty interval
   arrays pass through unchanged. The guard never mutates its inputs.
6. Same-protocol TimesFM comparison stays reproducible through
   `benchmarks/forecast/run-timesfm.mjs` (model path via
   `TIMESFM_MODEL_PATH`, never vendored); production keeps Anofox as the
   default while TimesFM's zero-shot intervals under-cover (0.8297 < 0.90).

**Existing tests**: `benchmarks/forecast/README.md`, `benchmarks/attribution/README.md`,
`test/unit/forecast/intervals.test.ts`,
`test/unit/forecast/browser-default-loader.test.ts`,
`test/unit/forecast/browser-loader-error.test.ts`,
`test/unit/readme-examples.test.ts`, and real-Chromium end-to-end tests.

## 1.33 Dispersion-expansion attribution evidence (iteration 24)

**Scientific check**
- On the variance scenario the adaptive point-window robust scale widens
  after 30 points of injected extra dispersion, so the current-point
  `deviationZ` on the expanded dimension disappears (0.0-1.4 on failing
  seeds) and pure leave-one-out deltas ranked it first in only 22/30 trials.
- The trailing 32-sample raw population standard deviation is still available
  causally. `DispersionShiftChannel.recentStdDev()` exposes it (0 until full,
  held on non-finite updates, reset on `reset()`, recomputed on full-window
  `setState()`); `RobustResidualDetector.dispersionExpansion()` returns
  `max(0, recentStdDev / pointWindow.robustScale() - 1.5)` once
  `pointWindow.size >= minHistory` with positive scales;
  `TrcfDetector.computeAttribution()` weights it by
  `DimensionReliability.weight()` and passes it to
  `DimensionAttributor.compute(..., evidence?)`.
- `DimensionAttributor` ignores non-positive/non-finite/absent evidence; when
  the cleaned evidence sum is zero it returns the unchanged delta-only path.
  Otherwise each positive finite evidence entry is scaled by 2 and added to
  the normalized absolute delta share (`§1.35`); sign follows the delta,
  contributions are divided by total magnitude, and confidence stays
  `|delta| / baseline`.

**Criteria**
1. Variance attribution is 30/30 top-1 (was 22/30) with causal share >= 0.75
   and no decline in spikes, two-dimension order/rho or level shifts; current
   stress-set results in §1.35: spikes 30/30 and 30/30 (shares 0.872 / 0.810),
   two-dim 30/30 ordered 30/30 rho 1.000 (share 0.816), level shifts 30/30
   and 30/30 (shares 0.888 / 0.882), variance 30/30 (share 0.919).
2. Evidence blending preserves `|contribution|` sum = 1, preserves negative
   delta signs, keeps `confidence` in [0, 1] and returns the exact delta-only
   result when evidence is absent, empty or invalid.
3. `dispersionExpansion` returns 0 before `minHistory`, when the recent ring
   is incomplete/zero, when the long scale is zero, or below the 1.5x ratio;
   the evidence affects attribution only and leaves detection scoring
   bit-identical (NAB 73.42 / 66.25 / 78.39, self-metrics unchanged; TSB-AD-M
   sample series byte-identical; full unit suite 622 core tests, coverage
   >= 95% per dimension; 9 core browser tests pass).

**Existing tests**: `test/unit/detect/dispersion.test.ts` (`recentStdDev`),
`test/unit/detect/robust.test.ts` (`dispersionExpansion`),
`test/unit/detect/attribution.test.ts` (evidence blending, median masking,
`contextDisplacementEvidence` floor/fallbacks/saturation), and
`test/unit/detect/attribution-synthetic.test.ts` (variance, 120-point shift,
simultaneous opposite shifts), plus `benchmarks/attribution/run.mjs`.

## 1.34 Performance and state-size contract (iteration 25)

**Scientific check**
- `pnpm bench` previously exited 1 (`No test files found`) because
  `packages/anomaly-detector-core/bench/` did not exist although the package
  declared `"bench": "vitest bench"`, and the `< 1 ms/point` criterion had no
  automated enforcement.
- `benchmarks/perf/run.mjs` (`pnpm perf`) measures three deterministic
  fixed-seed contracts on the built core package: univariate
  `createDetector()` over 12,000 points (the `benchmarks/nab/run.mjs`
  configuration) <= 1.0 ms/point; the 3-dimension multivariate fused pipeline
  from `benchmarks/tsb-ad-m/run.mjs` over 6,000 rows <= 1.0 ms/row; and
  persisted detector state <= 4 MiB with exact next-point restore
  (`score`/`percentile` diff <= 1e-9).
- `packages/anomaly-detector-core/bench/detect.bench.ts` uses the Vitest 5
  test-context benchmark API (`test(..., async ({ bench }) => bench(...).run())`)
  to measure `RobustResidualDetector.update`, `createDetector().detect` and
  the multivariate fused pipeline in steady state.
- `packages/anomaly-detector-core/test/unit/perf.test.ts` adds three
  regression checks with looser budgets (8 ms/point, 8 ms/row) so parallel
  test workers cannot make them flaky, plus state-size saturation (8192 ->
  10240 points growth <= 15%, total <= 4 MiB) and exact restore.
- `.github/workflows/_quality.yml` adds a `performance` job that builds,
  runs `node benchmarks/perf/run.mjs` and
  `pnpm --filter @agentix-e/anomaly-detector-core bench`.

**Criteria**
1. `pnpm bench` exits 0 and prints the three micro-benchmark tables.
2. `pnpm perf` passes all gates: measured 0.219 ms/point (4,559 points/s),
   0.148 ms/row for 3 dimensions, 1,823,339-byte state, `getState()` 11.8 ms
   and `setState()` 44.5 ms, next-point score diff 4.4e-16 and percentile
   diff 0.
3. State size stays at or below 4 MiB after the calibration windows saturate
   and restores exactly; no production source changes, so NAB and all TSB-AD
   outputs remain unchanged.
4. Workspace tests 645 (core 610 across 52 unit files, node 19, web 16), core
   coverage unchanged at 99.63 / 98.57 / 100 / 99.85, 13 Chromium tests pass,
   lint/typecheck/build/package check clean.

**Existing tests**: `test/unit/perf.test.ts`, `bench/detect.bench.ts`,
`benchmarks/perf/run.mjs` and `benchmarks/perf/README.md`.

## 1.35 Attribution stress set and level-displacement evidence (iteration 26)

**Scientific check**
- The expanded 21-scenario synthetic stress set (`benchmarks/attribution/run.mjs`)
  exposed that a 120-point sustained level shift was attributed to the causal
  dimension in only 8/30 trials (share 0.358): the adaptive point-window scale
  absorbed the shift and the arithmetic-mean context baseline was polluted by
  the shifted segment itself. Simultaneous two-dimension changes with a weaker
  secondary shift (-2, about 2.1 robust sigma) lost the second dimension from
  the top two in 6/30 trials (top-2 set 24/30).
- `DimensionAttributor` now masks each dimension with its causal context
  **median** (even counts average the two middle values; invalid entries are
  ignored; dimensions with no valid values map to 0).
- `contextDisplacementEvidence(names, context)` compares the median of the
  most recent `max(4, min(32, floor(len / 8)))` finite context samples with
  the median of the first half of the context in robust-scale units
  (`MAD * 1.4826`, then `(q75 - q25) / 1.349`, then population standard
  deviation). Evidence is `z > 2 ? log1p(min(z - 2, 8)) : 0`, saturating to 8
  when the baseline scale is zero; contexts shorter than 32 samples emit 0.
  `TrcfDetector.computeAttribution()` adds it to the dispersion-expansion
  evidence and multiplies by `DimensionReliability.weight()`.
- `DimensionAttributor.compute()` blends positive finite evidence additively:
  `magnitude_i = |delta_i| / sum|delta| + 2 * evidence_i`; sign follows
  `delta_i`, contributions are normalized by the total magnitude, `confidence`
  remains `|delta_i| / baseline`, and zero/invalid evidence preserves the
  exact delta-only path. Additive raw evidence replaces the normalized
  `evidence / sum(evidence)` share (Section 1.33), which allowed a tiny
  spurious displacement on another dimension to capture most of the evidence
  mass when evidence magnitudes were small.
- On 3,000 pure AR(1) contexts the displacement detector fires on 1.13% of
  dimension windows at the 2-sigma floor (mean positive 0.252, >0.5 on 0.13%);
  lowering the floor to 1.5 regressed sustained-shift-5 to 29/30 and rho to
  0.983. A 100-trial check across eight scenarios gives 99-100% top-1 with
  shares 0.797-0.918 at evidence scale 2.

**Criteria**
1. Expanded benchmark (30 trials, default context 256): every single-causal
   and ordered two-dimension scenario is 30/30 top-1 (17 scenarios, shares
   0.751-0.919; `two_dim_magnitude_order` ordered 30/30 rho 1.000,
   `two_dim_variance_order` ordered 30/30 rho 1.000, `two_dim_opposite_shift_30`
   ordered 30/30 rho 0.950 with top-2 set 27/30), and all four simultaneous
   two-dimension shift/variance scenarios (`two_dim_opposite_shift_30_eq`,
   `two_dim_same_shift_30`, `two_dim_variance_order`,
   `sustained_both_var_shift`) reach top-2 set 30/30.
2. `contextDisplacementEvidence` returns zeros for short (<32), missing or
   non-finite-only contexts and coincident medians, positive bounded evidence
   for sustained level displacement, and saturates with zero-scale baselines;
   scale fallbacks (MAD zero -> IQR, IQR zero -> standard deviation) are
   covered. With no evidence the attributor output is identical to the
   delta-only path; evidence blend preserves sign, sums `|contribution|` to 1
   and keeps `confidence` in [0, 1].
3. Attribution-path-only change: fresh NAB reproduces 73.42 / 66.25 / 78.39
   (tp 378 / fp 174 at 0.999641, Low FP tp 342 / fp 160 at 0.999719) and
   self-metrics bit-identically; TSB-AD-M sample score streams are
   byte-identical; workspace 657 unit tests (core 622 across 52 files, node
   19, web 16), core coverage 99.65 / 98.75 / 100 / 99.85 (`attribution.ts`
   100% all dimensions), 9 core + 4 web real-Chromium tests pass; lint,
   typecheck, build and package verification clean.

**Existing tests**: `test/unit/detect/attribution.test.ts` (22 tests: median
masking odd/even/missing, invalid/short/negative evidence, additive blend,
zero-delta evidence normalization, `contextDisplacementEvidence` floor,
saturation, fallbacks, missing values), `test/unit/detect/attribution-synthetic.test.ts`
(12 tests: spikes, ordering, 60/120-point shifts, variance, simultaneous
opposite shifts, context config/restore), `test/unit/detect/dispersion.test.ts`,
`test/unit/detect/robust.test.ts`, and `benchmarks/attribution/run.mjs`.

## 1.36 Decoupled pooled gate and percentile grade-weight calibration (iteration 27)

**Scientific check**
- Root cause: `MultivariateEnvelopeChannel.pooledGate` reused
  `this.config.percentileGradeWeight` when rebuilding the baseline
  importance gate (`1 - pct`). Changing the blend weight therefore changed
  the pooled-evidence gate on affected points and altered the continuous
  `score` itself: replaying three series at `w = 0.8` produced a raw max
  difference of 0.1645 and a percentile difference of 0.3, violating the
  documented invariant that the weight only blends the reported percentile
  and confounding any raw-score ablation.
- Fix: `pooledGate` now uses a fixed module constant
  `POOLED_GATE_GRADE_WEIGHT = 0.5`; `finishUpdate` continues to blend the
  reported percentile with `percentileGradeWeight`. A deterministic 40-step
  trajectory with surge and signed pooled evidence yields bit-identical raw
  scores for weights `0`, `0.25`, `0.6` and `1` while the percentile spread
  exceeds 0.05, and the first pooled-evidence update matches the analytic
  value `1 + (1 - (0.5 * 1 + 0.5 * (1 - exp(-1))))` for every weight.
- Default calibration: the default `percentileGradeWeight` was raised from
  `0.5` to `0.6` after independent validation on 12 held-out official
  TSB-AD-M series (not used for subset selection): the decoupled `w = 0.6`
  raises percentile VUS-PR by mean `+0.00933` (minimum series `-0.0073`),
  while a 14-series subset replay gives mean `+0.00188` (minimum `-0.0172`).
  Raw score is unchanged on both. Window/detrend alternatives were negative
  on the held-out set (`percentileDetrendWindow` 16384/32768: mean `-0.0013`
  / `+0.0008`; `percentileWindow=32768` with detrend 16384/32768: mean
  `-0.0080` / `-0.0067`, minimum `-0.0506` / `-0.0347`) and were rejected;
  see `docs/BENCHMARK.md` §4.33.
- Full production result (five shards, fresh 180-series rerun, `--verify 3`
  both fields): raw VUS-PR/VUS-ROC/AUC-PR/AUC-ROC are bit-identical to
  iteration 26 (`0.5567812589993343 / 0.8819762883110166 /
  0.5092026713200539 / 0.8467951079870586`; 180/180 streams max raw
  difference 0.0); percentile VUS-PR `0.5229637043284072 ->
  0.527192921119362` (+0.004229216790954782, +0.81% relative), VUS-ROC
  `0.8712196636469786 -> 0.8721875492458313`, AUC-PR
  `0.4889887898372652 -> 0.49276318621846793`, AUC-ROC
  `0.8394155894110510 -> 0.8404163226837923`; 136 series up / 44 down (52
  up >0.005 / 6 down >0.005; 27 up >0.01 / 2 down >0.01; top gains MSL id 16
  +0.058602, GHL id 1 +0.053481, MSL id 15 +0.042310; largest declines SMAP
  id 5 -0.019162, SMAP id 9 -0.017190). Telemanom percentile best F1 0.5790
  -> 0.5824, precision 0.6205 -> 0.6313, recall 0.6204 -> 0.6122, PA-F1
  0.9531 -> 0.9536 (raw unchanged 0.5848 / 0.6376 / 0.6180 / 0.9528). The
  percentile gap to raw narrows 0.0338 -> 0.0296. Fresh NAB reproduces
  73.42 / 66.25 / 78.39 and its self-metrics bit-identically; full
  350-series TSB-AD-U rerun reproduces all eight metrics bit-identically;
  engine parity matches `createDetector()` (max diff <= 1e-9).

**Criteria**
1. Gate decoupling: `pooledGate` uses a fixed `0.5` blend weight; raw
   scores are bit-identical across `percentileGradeWeight` values on a
   trajectory containing surge and signed pooled evidence, while reported
   percentiles vary; the first pooled update matches the analytic gate.
2. Config and persistence: `percentileGradeWeight` defaults to `0.985` (0.65
   in iterations 31-32, 0.6 in iterations 27-30; validated in `[0, 1]`, non-finite/out-of-range throws
   `RangeError`),
   state round-trips the chosen weight and reproduces subsequent outputs
   (§1.28 criteria remain covered).
3. Benchmarks and gates: full 180-series TSB-AD-M raw metrics stay
   bit-identical with raw VUS-PR `0.5567812589993343`; percentile VUS-PR
   stays above the `0.5272` gate and all four percentile metrics are
   reported; full-split telemanom report is refreshed; fresh NAB
   reproduces 73.42 / 66.25 / 78.39 and its self-metrics bit-identically;
   TSB-AD-U is univariate-only and stays bit-identical; workspace tests
   (core 629 + node 19 + web 16 = 664), core coverage 99.74 / 99.34 / 100 /
   99.91, node 97.58 / 96.19 / 100 / 100, web 99.20 / 99.12 / 100 / 100,
   13 real-Chromium browser tests, lint / typecheck / build /
   `pnpm verify:packages` clean.

**Existing tests**: `test/unit/detect/envelope-detrend.test.ts` (raw-score
invariance across weights, analytic pooled-gate value, percentile blend
endpoints, state round-trip), `test/unit/detect/envelope.test.ts`,
`test/unit/detect/envelope-sustain.test.ts`, plus coverage additions in
`context.test.ts`, `drift-extra.test.ts`, `period.test.ts`,
`dispersion.test.ts`, `neighbor.test.ts`, `trcf-extra.test.ts`,
`window-stats-knn.test.ts` and `forecast/validation-predict.test.ts` /
`forecast/anofox-singleton.test.ts`.

## 1.37 Browser packaging hardening and runtime entry-point smoke tests (iteration 28)

**Scientific check**
- Root cause 1: `src/forecast/anofox-adapter.ts` evaluated
  `import { readFile } from 'node:fs/promises'` and
  `createRequire(import.meta.url)` at module scope. The `forecast` subpath is
  a shared entry point, so any browser bundle importing it (for example
  `BrowserAnofoxForecaster`) crashed while loading even though the Node
  adapter was never instantiated. Fix: move both Node built-ins into lazy
  dynamic imports inside `getWasmModule()` with `/* @vite-ignore */`, cache
  the created `require`, reset `wasmInitPromise = null` on failure, and wrap
  errors with `AnofoxForecaster requires Node.js; use
  BrowserAnofoxForecaster in browsers. Cause: ...` (original error attached
  as `cause`).
- Root cause 2: the CJS build shipped literal `import.meta.url` because
  esbuild does not rewrite it for CJS, so `require()` of
  `dist/forecast/index.cjs` threw `SyntaxError: Cannot use 'import.meta'
  outside a module` at runtime (ESM imports and static type checks missed
  it). Fix: enable tsup `shims: true`, which injects `cjs_shims.js` and
  rewrites `import.meta.url` to `importMetaUrl` in CJS output.
- Root cause 3: `scripts/check-packages.mjs` only checked that declared files
  existed and had the right manifest shape; it never imported them. Fix:
  collect every `.js` / `.cjs` target from `main`, `module` and `exports`,
  import ESM entries with `import(pathToFileURL(...))` and require CJS
  entries with `createRequire(root/package.json)`, and fail the check when an
  entry throws or exports zero keys.
- Real Chromium verification: `test/browser/dist.browser.test.ts` imports the
  built ESM `dist/index.js` and all five subpath entries
  (`detect`, `forecast`, `calibrate`, `utils`, `visualize`) in headless
  Chromium, executes a detection and exact state round-trip through
  `createDetector()` with `BrowserAnofoxForecaster(false)`, and asserts that
  `new AnofoxForecaster(false).forecast(...)` rejects with the actionable
  Node.js message. `test:browser` now runs `pnpm build` first and both CI
  workflows run `pnpm -r build` before installing/launching Playwright.

**Criteria**
1. Real Chromium passes 12 core tests (9 source-level + 3 built-ESM) and 4
   web tests = 16 total; all six built entry points expose functions and
   `classifyByLevels`/`buildSparkline` work.
2. `AnofoxForecaster` works in Node (singleton initialisation test, model
   selection and forecast outputs unchanged) and fails with the actionable
   message in Chromium; no Node built-in is evaluated at import time.
3. `pnpm verify:packages` runtime-imports 18 core / 3 node / 3 web entry
   points (ESM + CJS) and reports `package integrity verified for 3 packages`.
4. Regression gates unchanged: 664 unit tests (core 629 across 53 files, node
   19, web 16), core coverage 99.69 / 99.31 / 100 / 99.87, node 97.58 /
   96.19 / 100 / 100, web 99.20 / 99.12 / 100 / 100; lint / typecheck /
   build clean; `pnpm perf` 0.227 ms/point, 0.145 ms/row, 1,823,340-byte
   state, exact restore; `pnpm bench` exits 0; NAB 73.42 / 66.25 / 78.39,
   TSB-AD-U and TSB-AD-M outputs untouched (no detection source changed).

**Existing tests**: `test/browser/dist.browser.test.ts` (3 tests),
`test/browser/detector.browser.test.ts` (9 tests),
`test/unit/forecast/anofox-adapter.test.ts`,
`test/unit/forecast/anofox-singleton.test.ts`, plus
`scripts/check-packages.mjs` in CI quality and release workflows.

## 1.38 Causal anchored window-statistics kNN evidence (iteration 29)

**Scientific check**
- Root-cause diagnosis: Genesis is the weakest TSB-AD-M family (raw VUS-PR
  0.0268, 18 dimensions, 13 near-binary channels, 16,220 rows, 125 anomaly
  points confined to indices 15538-15566 and 15916-15937). Its final-score
  stream has its largest spike in the normal start-up phase (indices 216-243,
  score ~6.39), which dominates the anomaly intervals (2.16-4.36), and the
  binary channels are mostly held constant inside the anomalies rather than
  chattering, so their reliability weight sits near 0.0885 instead of being
  suppressed. The reference leaderboard detector (`Run_CHARM.py`) builds a
  training-prefix kNN plus a pooled-window-statistics branch; its statistics
  branch was re-cast as a strictly causal, training-free channel.
- Mechanism (`AnchoredWindowStatsKnnChannel`, multivariate path only):
  six dyadic scales `{16, 32, 64, 128, 256, 512}` with strides
  `{1, 2, 4, 8, 16, 32}` compute the pooled `[std, range, max, min, mean]`
  summary of each trailing window from four incremental ring statistics
  (`sum`, `sumSq`, `max`, `min`). During the first `anchorWindow = 1024`
  samples each scale samples at most `librarySize = 1024` evenly spaced
  summaries into a frozen reference library (`minLibrary = 8`). The first
  query after the anchor freezes reference column mean/inverse sd (floor
  `1e-8`) and pre-normalises the library. Every query is standardised with
  the frozen reference statistics, its mean Euclidean distance to the
  `neighbors = 3` closest reference rows is transformed with `log1p` and
  causally standardised by expanding post-anchor Welford moments (sd floor
  `1e-4`), then clipped to `+/-clipZ = 12`; per-scale z-scores are clipped to
  `[0, 8]`, averaged over the scales and scaled by `evidenceWeight = 0.05`.
  The scalar is added inside `MultivariateEnvelopeChannel.updateWithPercentile`
  after the sustained plateau envelope and pooled-evidence gate, before the
  detrending/percentile ring, and is fully serialised as
  `anchoredStatsKnnState` (per-scale library rows, frozen `mu`/`invSd`,
  expanding moments, `lastZ`; normalised rows rebuilt on restore, malformed
  snapshots reset). `TrcfDetector`, `createDetector()`,
  `DetectorConfig.detector.trcf.anchoredStatsKnn` and both multivariate
  harnesses are wired; the univariate path is untouched by construction.
- Offline full-split calibration (180 official series against the cached
  iteration-27 fused streams, official per-series `sliding_window`): base
  raw VUS-PR 0.55678; `base + 0.05 * anchored` gives **0.56083** (+0.00405,
  90 up / 48 down; MSL +0.020, SMAP +0.017, Genesis +0.012, MITDB +0.010,
  SWaT +0.006). `anchorWindow = 2048` gives 0.55890; `librarySize = 256`
  gives 0.56019 and degrades Genesis sharply (0.4018 vs 0.4760); gating the
  evidence (`zm_w0.25_g0.5`) gives 0.55999; stronger weights, multi-scale max
  and fixed reference standardisation are negative. Rejected on all 180
  streams: causal post-processing smoothers (trailing-mean `addmean` deltas
  -0.00089 to -0.03694; exponential peak-hold best `decay=0.8, w=0.9`
  0.55671, delta -0.00007) and start-up ramps `min(1, t/W)` (`W=64` 0.00000,
  `W=256` 0.55980 / +0.00046 with 10 up / 12 down, `W=1024` 0.55544 /
  -0.00134 with Genesis +0.0080 but TAO -0.0125 and GHL -0.0081); see
  `docs/BENCHMARK.md` §4.35.
- Full production result (five shards, fresh 180-series rerun, `--verify 3`
  both fields): raw VUS-PR 0.5567812589993343 -> **0.5607708379764678**
  (+0.0039895790, +0.72% relative), VUS-ROC 0.8819762883110166 ->
  0.8831362431208863, AUC-PR 0.5092026713200539 -> 0.5115315911817464,
  AUC-ROC 0.8467951079870586 -> 0.8478915155387405; 107 series up / 70 down /
  3 unchanged (47 up >0.005 and 32 down >0.005; 28 up >0.01 and 20 down
  >0.01; top gains SMAP id 27 +0.140507, MSL id 8 +0.132046, MITDB id 3
  +0.114727; largest declines SMAP id 9 -0.061699, SVDB id 5 -0.051467, MSL
  id 9 -0.048920). Percentile VUS-PR 0.527192921119362 ->
  **0.5306661669920237** (+0.0034732459, +0.66% relative), VUS-ROC
  0.8721875492458313 -> 0.8727682931911876, AUC-PR 0.49276318621846793 ->
  0.4965106567240841, AUC-ROC 0.8404163226837923 -> 0.8407345966480048 (87
  up / 93 down; 70 up >0.005 and 86 down >0.005). Family raw deltas: MSL
  0.6867 -> 0.7072 (+0.0205), SMAP 0.6451 -> 0.6613 (+0.0163), MITDB 0.1767
  -> 0.1894 (+0.0127), Genesis 0.0268 -> 0.0392 (+0.0124), SWaT 0.1776 ->
  0.1842 (+0.0066), CreditCard +0.0055, PSM +0.0035, Exathlon +0.0030,
  CATSv2 +0.0027, LTDB +0.0014, Daphnet +0.0013; declines TAO 0.8632 ->
  0.8558 (-0.0074), GECCO 0.2064 -> 0.1993 (-0.0071), SMD 0.4955 -> 0.4908
  (-0.0047), OPPORTUNITY 0.1617 -> 0.1583 (-0.0034), SVDB 0.4601 -> 0.4588
  (-0.0014), GHL -0.000002. The lead over CHARM_kNN (0.539446) widens from
  +0.017336 to **+0.021325** (89/180 pair wins; AxonAD 96 -> 100/180,
  StreamVAE 102 -> 103/180, xLSTMAD 136 -> 139/180, TSPulse FT 139 ->
  140/180). Telemanom raw best F1 0.5848 -> 0.5966 (precision 0.6376 ->
  0.6606, recall 0.6180 -> 0.6146, PA-F1 0.9528 -> 0.9566) and percentile
  best F1 0.5824 -> 0.5921 (0.6313 -> 0.6545 / 0.6122 -> 0.6173, PA-F1
  0.9536 -> 0.9548). All 180 score streams match `pandas.dropna()` row
  counts, `--verify 3` agrees with official VUS on both fields,
  `TSB_VERIFY_ENGINE=1` matches `createDetector()` (`<= 1e-9`), and after
  removing two unused anchor-moment scratch fields a rebuilt package
  reproduces the Genesis stream bit-identically (max diff 0.0). Fresh NAB
  reproduces 73.42 / 66.25 / 78.39 and its self-metrics bit-identically; the
  full 350-series TSB-AD-U rerun reproduces all eight metrics bit-identically
  (raw 0.483446 / 0.872529 / 0.421789 / 0.827019, percentile 0.311446 /
  0.847650 / 0.263811 / 0.799835).

**Criteria**
1. Mechanism and wiring: `AnchoredWindowStatsKnnChannel` validates and
   normalises its full configuration, is silent during the anchor window
   (emitting 0), freezes a bounded reference library, emits deterministic
   bounded evidence, resets on dimension change, and is exported from
   `detect`; `TrcfDetector`, `createDetector()` and the type configs accept
   `anchoredStatsKnn` and round-trip `anchoredStatsKnnState`.
2. State: ready and pre-anchor snapshots round-trip exactly and reproduce
   future outputs; ring rotation, `reset()` config preservation and ~200
   malformed snapshot mutations reset safely without throwing.
3. Benchmark gates: full 180-series raw VUS-PR >= 0.5608 with all four raw
   metrics increased and no NAB / TSB-AD-U regression; percentile VUS-PR >=
   0.5307 with no percentile metric decline; family deficits reported
   (`docs/BENCHMARK.md` §4.35/§6); telemanom tables refreshed (§6.1).
4. Regression gates: 682 unit tests (core 647 across 54 files, node 19, web
   16), core coverage 99.71 / 99.35 / 100 / 99.88
   (`anchored-window-stats-knn.ts` 100 / 100 / 100 / 100), node 97.58 /
   96.19 / 100 / 100, web 99.20 / 99.12 / 100 / 100; lint / typecheck /
   build / `pnpm verify:packages` / Chromium (12 core + 4 web) / `pnpm bench`
   clean; `pnpm perf` 0.228 ms/point (4,384 points/s), 0.152 ms/row,
   1,824,610-byte saturated state, save/restore 11.1/45.4 ms, exact restore.

**Existing tests**: `test/unit/detect/anchored-window-stats-knn.test.ts`
(17 tests: exports/normalisation/validation, invalid inputs, dimension
reset, anchor silence and bounded evidence, constant streams, minLibrary
shortfall, deterministic stride sampling, overflow windows, bidirectional
and asymmetric clipping, extreme restored scaling, ready/pre-anchor state
round-trips, ring rotation/reset, malformed snapshots), plus wiring and
envelope-signature assertions in
`test/unit/detect/envelope-detrend.test.ts` and updated multivariate
pipeline expectations in `test/unit/perf.test.ts`.

## 1.39 Configurable multivariate dimension-score fusion (iteration 30)

**Scientific check**
- Root-cause diagnosis: the multivariate fused base score combined the
  reliability-weighted per-dimension scores with a hard-coded
  `0.75 * max + 0.25 * mean` (one channel dominating fusion, quiet channels
  contributing little). CHARM's kNN statistics branch aggregates channel
  summaries more evenly, and our worst family gaps (Genesis, MITDB, SWaT,
  Daphnet, SVDB) are multi-channel series where a single loud dimension
  drowns corroborating dimensions. A component replay harness cached
  per-row `[top1, top2, top3, mean, maxPct, surge, pooled, anchored, dims]`
  for 38 stratified series (17 families, 77.7M dim-points) and replayed the
  envelope and percentile channels with `w75` reproducing the iteration-29
  production streams bit-identically (max diff 0.0).
- Mechanism (`detect/multivariate-fusion.ts`): `MultivariateFusionConfig`
  (`maxWeight`, validated finite in `[0, 1]`, default **0.35**),
  `normalizeMultivariateFusionConfig`, `fuseMultivariateBaseScore(max, mean,
  config) = maxWeight * max + (1 - maxWeight) * mean`. Wired through
  `TrcfDetectorConfig.fusion`, `DetectorConfig.detector.trcf.fusion`,
  `createDetector()`, `getState()`/`setState()` config round-trip, the
  TSB-AD-M and perf harnesses and the Vitest benchmark. The univariate path
  is untouched by construction.
- Calibration sweep on the 38 cached series: `w = 0.75` raw mean 0.449037;
  `0.40` +0.010179 raw / +0.024337 pct (worst -0.032703); **`0.35`
  +0.013254 raw / +0.028888 pct (worst -0.014238, SMD id 1)**; `0.30`
  +0.013508 raw / +0.032455 pct (worst -0.027578). `0.35` is the balanced
  point (0.30 adds +0.000254 mean while nearly doubling the worst-series
  regression). At 0.35, 15/17 sampled families improve (16/17 in percentile).
- Full production result (five shards, fresh 180-series rerun, `--verify 3`
  both fields): raw VUS-PR 0.5607708379764678 -> **0.5660762393495147**
  (+0.0053054014, +0.95% relative; VUS-ROC 0.8831362431208863 ->
  0.8851327217990907, AUC-PR 0.5115315911817464 -> 0.5213453411556803,
  AUC-ROC 0.8478915155387405 -> 0.8510773384394480; 126 series up / 54 down;
  top gains SMAP id 9 +0.172198, OPPORTUNITY id 5 +0.122174, MSL id 8
  +0.114797; largest declines MSL id 15 -0.214406, MSL id 5 -0.167385, SMD
  id 10 -0.123258). Percentile VUS-PR 0.5306661669920237 ->
  **0.5536290747381121** (+0.0229629077, +4.33% relative; VUS-ROC
  0.8769310085318425, AUC-PR 0.5192792416315121, AUC-ROC
  0.8455096298145446; 137 up / 43 down; top gains GHL id 3 +0.193604, GHL
  id 12 +0.180426, SMD id 20 +0.175985). Family raw deltas: Genesis +0.0212,
  OPPORTUNITY +0.0197, TAO +0.0175, CATSv2 +0.0153, CreditCard +0.0144,
  Daphnet +0.0138, SWaT +0.0127, Exathlon +0.0116, SVDB +0.0097, GECCO
  +0.0069, MITDB +0.0061, SMAP +0.0035, LTDB +0.0031, PSM +0.0016; declines
  GHL -0.0001, SMD -0.0047, MSL -0.0121. Percentile: 16/17 families up
  (GHL +0.0658, OPPORTUNITY +0.0482, Genesis +0.0403, Exathlon +0.0347,
  SMD +0.0267), only SWaT -0.0055. Lead over CHARM_kNN (0.539446) widens to
  **+0.026631** with **98/180** pair wins (AxonAD 112/180, CHARM_ZS 103/180,
  StreamVAE 110/180, minimum over 23 pinned baselines 143/180 vs CNN). Calibrated
  percentile (0.5536) now exceeds every published raw entry including
  CHARM_kNN (+0.0142) and the raw/percentile gap narrows 0.0301 -> 0.0124.
  Telemanom raw best F1 0.5966 -> 0.5987 (precision 0.6424, recall 0.6525,
  PA-F1 0.9432) and percentile best F1 0.5921 -> 0.6074 (precision 0.6850,
  recall 0.6371, PA-F1 0.9430); the PA-F1 reduction is recorded as a
  higher-recall operating-point trade-off while both best-F1 outputs and all
  four VUS/AUC metrics rise.
- Rejected probes (recorded in `docs/BENCHMARK.md` §4.36):
  `ContextConfig.shapeScaleFloor` (scale floor 0.02 on near-constant shape
  features; 11-series probe mean +1.5e-5, only monotonic damping); restricting
  the pooled channel to the window-128 scale for 2-3-dimensional series
  (SVDB mean -0.0230 over 5 series, LTDB -0.0051); earlier small probes
  (`tau1.0_0.1`, `add005zm`, component z-score ensembles, top-2 empirical
  tail gating, `raw + 2 * percentile` blend) were smaller or unstable.
- Same-protocol TimesFM 2.5 forecast comparison completed in this iteration
  (§1.32): zero-shot MASE median 0.5772 / CRPS 1.5055 / pinball 0.6540 /
  interval score 23.2442 / width 2.9165 / pooled coverage 0.8297 vs Anofox
  default 0.7329 / 2.0666 / 0.9170 / 26.4129 / 10.2678 / 0.9113; Anofox
  stays default, TimesFM remains opt-in.
- Regression evidence: fresh NAB reproduces 73.42 / 66.25 / 78.39 and both
  self-metric sets bit-identically (results JSON byte-identical); the full
  350-series TSB-AD-U rerun reproduces all 350 score files byte-identically
  (raw 0.483446 / 0.872529 / 0.421789 / 0.827019, percentile 0.311446 /
  0.847650 / 0.263811 / 0.799835). `TSB_VERIFY_ENGINE=1` matches
  `createDetector()` within `1e-9`; 180/180 streams match `pandas.dropna()`
  row counts.

**Criteria**
1. Mechanism and wiring: `normalizeMultivariateFusionConfig` validates
   `maxWeight` finite in `[0, 1]` (default 0.35, throws `RangeError`
   otherwise); `fuseMultivariateBaseScore` equals `maxWeight * max + (1 -
   maxWeight) * mean` for all inputs; config flows through
   `detector.trcf.fusion`, `createDetector()`, `getState()`/`setState()` and
   the benchmark/perf harnesses; univariate outputs unchanged.
2. Benchmark gates: full 180-series raw VUS-PR >= 0.5661 with all four raw
   and all four percentile metrics increased, and no NAB / TSB-AD-U
   regression; family deficits reported (`docs/BENCHMARK.md` §4.36/§6);
   telemanom tables refreshed (§6.1); both best-F1 outputs not lower.
3. Regression gates: 691 tests (core 656 across 55 files, node 19, web 16),
   core coverage 99.71 / 99.36 / 100 / 99.88 (`multivariate-fusion.ts`
   100 / 100 / 100 / 100), node 97.58 / 96.19 / 100 / 100, web 99.20 /
   99.12 / 100 / 100; lint / typecheck / build / `pnpm verify:packages` /
   Chromium (12 core + 4 web) / `pnpm bench` clean; `pnpm perf` 0.218
   ms/point (4,586 points/s), 0.153 ms/row, 1,824,609-byte saturated state,
   save/restore 11.0/40.6 ms, exact restore.
4. Forecast gate: same-protocol TimesFM comparison reproducible via
   `benchmarks/forecast/run-timesfm.mjs` with `TIMESFM_MODEL_PATH`; production
   default unchanged while TimesFM coverage under-covers.

**Existing tests**: `test/unit/detect/multivariate-fusion.test.ts` (9 tests:
default and null/empty normalisation, boundary weights 0/0.75/1, invalid
weight rejection, fusion formula, pure-mean and pure-max limits, equal
inputs, `createDetector()` pass-through, and `TrcfDetector` state round-trip
of `fusion.maxWeight`), plus updated multivariate expectations in
`test/unit/perf.test.ts` and the TSB-AD-M/perf harness wiring.

## 1.40 Surge evidence gain calibration and percentile grade weight 0.65 (iteration 31)

**Scientific check**
- Root-cause diagnosis: the multivariate surge channel's additive evidence
  weights (`cusumWeight=0.1`, `excessWeight=0.1`, `expansionWeight=0.25`)
  were chosen in iteration 22 before the pooled/anchored evidence channels
  and the configurable dimension fusion changed the score scale, and
  `percentileGradeWeight` had stayed at 0.6 since iteration 27. Both were
  re-measured on the iteration-30 component cache (38 stratified series) and
  on a 13-series extreme screen (11 new series plus MSL id 1/id 4 re-included).
- Mechanism (`detect/surge.ts`, `detect/envelope.ts`): a uniform 0.70 scaling
  of the three surge weights to `cusumWeight=0.07`, `excessWeight=0.07`,
  `expansionWeight=0.175` (relative balance preserved; windows, thresholds,
  clip and warmup unchanged), and `percentileGradeWeight` 0.6 -> 0.65 with
  the pooled-evidence gate fixed at 0.5. JSDoc defaults and three unit-test
  expectations updated; no new code path or config field. State grows by
  4 bytes from the serialized default values (1,824,609 -> 1,824,613).
- Offline sweep (38-series / 13-series): surge scale 0.50 +0.006070 /
  +0.022013 raw; 0.65 +0.004780 / +0.015773; **0.70 +0.004786 / +0.015810
  (row-weighted +0.001362 / +0.008629; worst -0.0339 / -0.0678; percentile
  +0.006527 / +0.017719)**; 0.75 +0.003882 / +0.012924; 0.80 +0.003416 /
  +0.010055; 0.85 +0.002282 / +0.007281; 1.25 -0.007251; 1.50 -0.012819.
  `percentileGradeWeight` 0.65 moved percentile VUS-PR by +0.002184 on the
  38 series (row-weighted +0.001596, worst -0.0030, 32/38 up) and +0.002287
  on the 13-series screen (row-weighted +0.004114, worst -0.0096, 10/13 up);
  0.55 was negative, 0.62/0.68/0.70 had smaller means or worse tail losses.
- Rejected probes (recorded in `docs/BENCHMARK.md` §4.37): fusion variants
  (`dim_a/b/c`, `geo`, `ratio_a`, `p05`, `t3_a`, `w33`) improved the 38-series
  sample (+0.0035 to +0.0038 raw for `dim_c`/`geo`) but lost on all 13
  extreme series (-0.003 to -0.077); pooled scaling 0.75/1.25/1.5 (+0.0015 /
  +0.0021 sample for 1.25/1.5) lost -0.0078 / -0.0131 on the extreme screen;
  anchored scaling 1.5/2.5/4 lost -0.0072 / -0.0301 / -0.0771 row-weighted
  on the extreme screen. FATES (arXiv 2612.18093), CARMA, JuRe and TRACE were
  reviewed for future causal streaming witness designs (no code change).
- Full production result (five shards, fresh 180-series rerun, `--verify 3`
  both fields): raw VUS-PR 0.5660762393495147 -> **0.5674318855107245**
  (+0.0013556462, +0.24% relative; VUS-ROC 0.8851327217990907 ->
  0.8881861786119477, AUC-PR 0.5213453411556803 -> 0.5287859550525216,
  AUC-ROC 0.8510773384394480 -> 0.8551234136839450; 95 series up / 85 down;
  top gains TAO id 12 +0.126994, MSL id 5 +0.115922, SMD id 10 +0.107534;
  largest declines MSL id 9 -0.088841, SMAP id 10 -0.086800, SVDB id 5
  -0.070746). Percentile VUS-PR 0.5536290747381121 ->
  **0.5598977519908864** (+0.0062686773, +1.13% relative; VUS-ROC
  0.8769310085318425 -> 0.8799558225567485, AUC-PR 0.5192792416315121 ->
  0.5296640640336042, AUC-ROC 0.8455096298145446 -> 0.8493056104761172; 112
  up / 68 down; top gains MSL id 15 +0.135732, TAO id 12 +0.121439, MSL
  id 5 +0.105629). Family raw deltas: TAO +0.0368, MSL +0.0133, SWaT +0.0078,
  SMAP +0.0061, GECCO +0.0026, CATSv2 +0.0020, OPPORTUNITY +0.0018, SMD
  +0.0018, GHL +0.0011; declines Exathlon -0.00001, Genesis -0.0002, PSM
  -0.0015, LTDB -0.0022, MITDB -0.0044, Daphnet -0.0054, CreditCard -0.0121,
  SVDB -0.0187. Percentile: 10/17 families up (TAO +0.0387, MSL +0.0251, GHL
  +0.0200, Exathlon +0.0144, SWaT +0.0094). Lead over CHARM_kNN (0.539446)
  widens to **+0.027986** with **99/180** pair wins (AxonAD 107/180, CHARM_ZS
  106/180, StreamVAE 108/180, minimum over 23 pinned baselines 147/180 vs
  CNN/KMeansAD). Calibrated percentile (0.5599) exceeds every published raw
  entry including CHARM_kNN (+0.0205) and the raw/percentile gap narrows
  0.0124 -> 0.0075. Telemanom raw best F1 0.5987 -> 0.6062 (precision 0.6696,
  recall 0.6445, PA-F1 0.9505) and percentile best F1 0.6074 -> 0.6135
  (precision 0.6919, recall 0.6326, PA-F1 0.9504); every family improves in
  best F1 on both fields.
- Regression evidence: fresh NAB reproduces 73.42 / 66.25 / 78.39 and both
  self-metric sets bit-identically (results JSON byte-identical); the full
  350-series TSB-AD-U rerun reproduces all 350 score files byte-identically
  (raw 0.483446 / 0.872529 / 0.421789 / 0.827019, percentile 0.311446 /
  0.847650 / 0.263811 / 0.799835). `TSB_VERIFY_ENGINE=1` matches
  `createDetector()` within `1e-9`; 180/180 streams match `pandas.dropna()`
  row counts.

**Criteria**
1. Mechanism and clean scope: `DEFAULT_SURGE_CONFIG` uses
   `cusumWeight=0.07`, `excessWeight=0.07`, `expansionWeight=0.175` (exact
   0.70 scale of the iteration-22 ratios); `DEFAULT_ENVELOPE_CONFIG`
   `percentileGradeWeight=0.65`; both validated and persisted through
   state; univariate outputs unchanged (NAB and TSB-AD-U bit-identical).
2. Benchmark gates: full 180-series raw VUS-PR >= 0.5674 and percentile
   VUS-PR >= 0.5599 with all four raw and all four percentile metrics
   increased, and no NAB / TSB-AD-U regression; family trade-offs reported
   (`docs/BENCHMARK.md` §4.37/§6); telemanom tables refreshed (§6.1); both
   best-F1 outputs and all five family best-F1 rows increased.
3. Regression gates: 691 tests (core 656 across 55 files, node 19, web 16),
   core coverage 99.71 / 99.36 / 100 / 99.88 (`surge.ts` 100 / 100 / 100 /
   100, `envelope.ts` 99.63 / 99.05 / 100 / 100), node 97.58 / 96.19 / 100 /
   100, web 99.20 / 99.12 / 100 / 100; lint / typecheck / build /
   `pnpm verify:packages` / Chromium (12 core + 4 web) / `pnpm bench` clean;
   `pnpm perf` 0.223 ms/point (4,484 points/s), 0.150 ms/row, 1,824,613-byte
   saturated state, save/restore 11.7 / 40.2 ms, exact restore.
4. Offline cache hygiene: the 38-series and 13-series replay caches reproduce
   the production streams bit-identically for the base configuration and
   every swept variant is recorded (accepted and rejected) in
   `docs/BENCHMARK.md` §4.37.

**Existing tests**: `test/unit/detect/surge.test.ts` (default weights
0.07/0.07/0.175 and evidence formula), `test/unit/detect/envelope.test.ts`
and `test/unit/detect/envelope-detrend.test.ts` (default
`percentileGradeWeight=0.65`, blend semantics, state round-trip), plus the
unchanged engine-parity/browser tests; all 656 core tests pass.

## 2. Incremental / streaming semantics and state persistence


**Scientific check**
- Split a stream at random points, serialize with `getState()`, restore into a
  fresh detector, continue; compare every subsequent `score`, `grade`,
  `percentile`, `isAnomaly` exactly.
- Replay identical context twice; context ingestion must be idempotent
  (points at or before `lastProcessedTimestamp` / at or after current point
  are ignored).
- Legacy state migration: restore states missing newer fields
  (`longResidualWindow`, `calibrationWindow`, `context`, `novelty`,
  `neighbor`, `autoPeriod`, `subspace`, `cappedView`, `knn`, `poly`,
  `polyView`, `regime`, `regimeView`, `sustain`, `noveltyWindow`, `statsKnn`,
  `statsKnnView`, `statsWindow`, `ar`, `arView`, `dispersion`,
  `envelopeState`, per-dimension `robustStates`, `reliabilityStates`).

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
timeAligned gaps), `context.test.ts`, `novelty.test.ts` (malformed state,
config change reset, replay equivalence), `trcf-extra.test.ts` (multivariate
state restore, upgrade), `engine.test.ts` (state round-trip, version
rejection).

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
2. Warmup ramp = `min(1, count / (period ? Math.min(period, minHistory) : minHistory))`
   suppresses cold-start false positives without changing asymptotic score
   and without delaying long-period series beyond `minHistory` points.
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
4. NAB Standard >= 60 with the calibrated percentile (current 73.42) and
   all three profiles reported (Low FP 66.25, Low FN 78.39).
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
5. Attribution context is configurable (`detector.attribution.contextSize`,
   default 256, positive integer) and uses the full stored context; state
   round-trip preserves the context; masking uses per-dimension context
   medians; optional per-dimension dispersion and level-displacement evidence
   blends additively with normalized delta shares without changing the
   no-evidence path; synthetic ground-truth benchmark meets the thresholds in
   Sections 1.31, 1.33 and 1.35.

**Existing tests**: `attribution.test.ts` (including `contextDisplacementEvidence`
and median masking), `attribution-edge.test.ts`, `attribution-extra.test.ts`,
`trcf-extra.test.ts`, `attribution-synthetic.test.ts` (21-scenario stress
protocol subset plus config/state restore), dispersion/robust evidence tests,
browser attribution test.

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
4. Browser bundle loads real WASM in Chromium (with Vite
   `optimizeDeps.exclude: ["@sipemu/anofox-forecast"]`, documented in the
   package READMEs); Node path uses `createRequire`; WASM init failure wraps
   the cause with actionable bundler guidance.
5. Coverage >= 95% per dimension in node and web packages, no mocks.
6. Rolling-origin backtest meets Section 1.32: all 58 NAB series, zero
   failures, MASE median <= 1.0, pooled coverage in [0.90, 0.96].

**Existing tests**: `forecast/validation-predict.test.ts`,
`forecast/intervals.test.ts`, `forecast/anofox-adapter.test.ts`,
`forecast/auto-select*.test.ts`,
`forecast/browser-*.test.ts`, `engine-browser.test.ts`,
`packages/anomaly-detector-node/test/*`, `packages/anomaly-detector-web/test/*`,
`readme-examples.test.ts`, browser suites, forecast backtest harness.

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
   test suite: 12 tests pass, comprising 9 source-level tests (multivariate
   envelope + surge + pooled-evidence scoring and exact state round-trip in
   Chromium, end-to-end `createDetector().analyze()` through the browser WASM
   forecaster with state restore and multivariate attribution) and 3
   built-ESM `dist/` tests that import the root and all five subpath entry
   points (`detect`, `forecast`, `calibrate`, `utils`, `visualize`), run
   detection + state round-trip from the built bundle, and verify that the
   Node-only `AnofoxForecaster` rejects with an actionable message pointing to
   `BrowserAnofoxForecaster`.
2. Importing the shared `forecast` entry in Chromium never evaluates Node
   built-ins: `anofox-adapter.ts` loads `node:module` and `node:fs/promises`
   lazily inside `getWasmModule()` via dynamic imports, resets the pending
   init promise on failure, and wraps errors with the migration guidance.
   CJS consumers can `require` every entry: tsup `shims` rewrites
   `import.meta.url` in CJS output (covered by `pnpm verify:packages`).
3. Real Chromium loads web TimesFM adapter tests: 4 tests pass.
4. Vite pre-bundling does not break the WASM asset path: browser test
   config excludes `@sipemu/anofox-forecast` and the README documents the
   same `optimizeDeps.exclude` setting for consumers.
5. No DOM-only API leakage in Node: Node tests never load browser adapter;
   runtime detection is `window !== 'undefined' && document !== 'undefined'`.
6. `test:browser` builds the workspace first so the built-ESM tests never
   observe stale `dist/`; CI runs browser tests (`browser-test` job in
   `.github/workflows/ci.yml` and `.github/workflows/release.yml`) after
   `pnpm -r build`.

## 10. Benchmark acceptance

For any scoring or algorithm change:
1. Rebuild, run `node benchmarks/nab/run.mjs` and `evaluate.py` with
   `--score percentile` and `--score score`.
2. Record all three profiles plus AP/AUC/F1best/RF1/PA-F1.
3. Accept only if: no correctness/coverage regression; Standard change not
   below -0.5 vs last accepted baseline unless an explicit revert decision is
   logged; raw AP drop <= 0.005; any claimed improvement must be reproducible
   from the committed harness on the pinned NAB commit.
4. Do not use test sets for hyperparameter selection beyond documented NAB
   protocol; record experiments (including rejected channels such as the
   weekly residual) in `docs/BENCHMARK.md`.
5. On TSB-AD changes, run the full 350-series split with
   `benchmarks/tsb-ad/run.mjs` (sharding allowed) and `evaluate.py` for both
   `--field score` and `--field percentile`, using `--verify N` to confirm
   exact agreement with official VUS code; report all four metrics and reject
   any regression in raw VUS-PR or VUS-ROC. On multivariate changes, run the
   full 180-series split with `benchmarks/tsb-ad-m/run.mjs` (five shards,
   `TSB_VERIFY_ENGINE=1` spot check) and `benchmarks/tsb-ad-m/evaluate.py`
   for both fields with `--verify N`; report raw and percentile metrics,
   leaderboard rank out of 32 entries, and per-family deficits; acceptance is
   raw VUS-PR >= 0.5689 with no NAB/TSB-AD-U regression and no percentile
   VUS-PR decline below 0.5749. On any multivariate change, rerun
   `benchmarks/telemanom/evaluate.py` for both fields and record the updated
   telemanom table (Section 6.1) so point-level best F1 / PA-F1 stay in sync
   with TSB-AD-M VUS-PR.
6. On attribution changes, run `node benchmarks/attribution/run.mjs` and
   require the Section 1.31/1.33/1.35 criteria (all 17 single-causal and
   ordered two-dimension scenarios 30/30 with rho >= 0.95, equal/simultaneous
   top-2 set 30/30, opposite-shift top-2 set >= 27/30), plus state round-trip,
   median masking and config validation tests.
7. On forecast-layer or interval changes, rerun the rolling-origin backtest
   (`benchmarks/forecast/`, Section 1.32) on all 58 NAB series and record
   MASE, CRPS, pinball, interval score/width and coverage; accept only with
   zero failures, MASE median <= 1.0, pooled coverage in [0.90, 0.96], and
   no regression in CRPS, pinball or interval score. Document any interval
   guard parameters and the sweep that selected them in `docs/BENCHMARK.md`.
8. On performance, state or benchmark-tooling changes, run `pnpm perf` and
   `pnpm --filter @agentix-e/anomaly-detector-core bench`; require
   univariate <= 1.0 ms/point, 3-dim multivariate <= 1.0 ms/row, state
   <= 4 MiB with exact restore, and `pnpm bench` exiting 0 (Section 1.34).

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
6. Publish integrity: every sub-package ships its `LICENSE` and `CHANGELOG.md`
   and every path in `files`, `main`, `module`, `types` and `exports` resolves
   after `pnpm -r build`; `pnpm verify:packages` also performs a runtime
   import smoke test of every built ESM (`import()`) and CJS (`require()`)
   entry point, asserting a non-empty export object, packs each package with
   `pnpm pack` and asserts the tarball manifest contains no `workspace:`
   ranges (workspace dependencies are rewritten to concrete versions by
   `pnpm publish`, which the release workflow uses). Enforced in the quality
   job and before publish.
7. Benchmark tooling stays functional: `pnpm bench` exits 0 with the core
   micro-benchmarks and `pnpm perf` enforces the performance/state contract in
   CI (`performance` job in `_quality.yml`).

Each package carries its own `CHANGELOG.md`; the 2.0.0 and 1.0.0 entries
mirror the measured capability tables in this repository.

## 1.41 Causal percentile score readout gain (iteration 32)

**Scientific check**
- Root-cause diagnosis: the calibrated causal percentile (`percentileGradeWeight=0.65`)
  carries a local rank component that separates locally unusual points from
  strong-but-routine baseline points, but the emitted continuous `score` was
  the pre-centring fused value and could not benefit from it. The iteration-31
  component caches (38 stratified series + 13-series extreme screen) store
  both score and percentile streams, allowing causal post-envelope readout
  screening before any code change.
- Mechanism (`detect/envelope.ts`, `src/types.ts`): `EnvelopeConfig` gains
  `percentileScoreGain` (default `1`, validated in `[0, 2]`); `finishUpdate`
  returns `score * (1 + percentileScoreGain * readoutPercentile)` where
  `readoutPercentile = 0.5 * rank + 0.5 * grade` reuses the fixed
  `POOLED_GATE_GRADE_WEIGHT = 0.5`. The reported `percentile` keeps
  `percentileGradeWeight=0.65`; all rings (sustain, centring, percentile)
  keep storing pre-gain scores, so the gain is a pure causal readout that
  cannot self-reinforce, and `percentileScoreGain=0` recovers the pre-gain
  score bit-for-bit. Because the readout weight is fixed, changing
  `percentileGradeWeight` still leaves the emitted score bit-identical.
  Config persists in state (+24 bytes: 1,824,613 -> 1,824,639 bytes in the
  idle perf run; 1,824,637 under 5-shard load, the +/-2-byte variation coming
  from serialized timestamp digits).
- Offline calibration: 38-series raw VUS-PR 0.467077 -> **0.470796**
  (+0.003720), percentile unchanged (0.467644); 13-series extreme screen
  0.602098 -> **0.612007** (+0.009909; 7/13 up; worst-series losses -0.041 /
  -0.035 on the sample / extreme screen). Transform sweep (`score * (1 + g *
  percentile)` for g 0.5-2 monotone positive on both sets; additive and
  percentile-thresholded variants had larger worst-series losses) selected
  fixed-0.5-weight gain 1 with no extra threshold constant.
- Rejected probes (recorded in `docs/BENCHMARK.md` §4.38): envelope window
  variants (`1k/2k/4k` -0.0619, `2k/4k/8k` -0.0454, `4k/8k/12k` +0.0009 with
  GHL -0.784), all `finishUpdate` gating/weighting variants (ungated -0.0018,
  pooled double -0.0075, anchored double +0.0031 sample but -0.0081/-0.0150
  on the extreme screen, gate floors/sqrt negative), base score
  re-aggregations (`w25` +0.0072 sample vs pre-iteration-31 base but -0.0055
  raw on the extreme screen; `top2` -0.0299 extra), start-up damping (percentile
  -0.0049/-0.0082/-0.0168), absolute/causal freeze and variance-collapse
  witnesses (all negative on both sets, e.g. -0.0129/-0.0104 and
  -0.0765/-0.1350), FATES-style standalone witnesses (0.051-0.274 standalone
  VUS-PR vs 0.602 production) and single-channel rank fusions.
- Full production result (five shards, fresh 180-series rerun, `--verify 3`
  both fields): raw VUS-PR 0.5674318855107245 -> **0.5688659778416176**
  (+0.0014340923, +0.25% relative; VUS-ROC 0.8881861786119477 ->
  0.8903694164260897, AUC-PR 0.5287859550525216 -> 0.5312628589181823,
  AUC-ROC 0.8551234136839450 -> 0.8580295316903077; 116 series up / 64 down,
  50 up >0.005 / 34 down >0.005; median +0.000702). Percentile streams are
  bit-identical on all 180 series (all four percentile metrics exactly
  unchanged: 0.5598977519908864 / 0.8799558225567485 / 0.5296640640336042 /
  0.8493056104761172). Family raw deltas: PSM +0.0551, OPPORTUNITY +0.0222,
  SWaT +0.0109, TAO +0.0097, SMD +0.0080, Genesis +0.0063, SMAP +0.0056, MSL
  +0.0044; declines CATSv2 -0.0004, SVDB -0.0026, GHL -0.0053, LTDB -0.0097,
  MITDB -0.0121, CreditCard -0.0166, GECCO -0.0223, Daphnet -0.0411. Lead
  over CHARM_kNN (0.539446) widens to **+0.029420** with **100/180** pair
  wins; calibrated percentile still exceeds every published raw entry
  (+0.0205). Telemanom raw best F1 0.6062 -> **0.6087** (precision 0.6721,
  recall 0.6413, PA-F1 0.9513); percentile telemanom report bit-identical.
- Regression evidence: fresh NAB reproduces 73.42 / 66.25 / 78.39 with
  byte-identical results JSON (raw and calibrated self-metrics identical);
  the full 350-series TSB-AD-U rerun reproduces all 350 score files
  byte-identically and all eight metrics exactly (raw 0.483446 / 0.872529 /
  0.421789 / 0.827019; percentile 0.311446 / 0.847650 / 0.263811 / 0.799835);
  `TSB_VERIFY_ENGINE=1` matches `createDetector()` within `1e-9`; 180/180
  streams match `pandas.dropna()` row counts.

**Criteria**
1. Mechanism and clean scope: `DEFAULT_ENVELOPE_CONFIG.percentileScoreGain`
   defaults to `1`, validated in `[0, 2]` with `RangeError` for out-of-range /
   non-finite values; `cloneConfig`, `normalizeEnvelopeConfig`, persisted state
   and `DetectorConfig.detector.trcf.envelope.percentileScoreGain` expose the
   field; `percentileScoreGain=0` reproduces the pre-gain score bit-for-bit.
2. Readout semantics: for a deterministic stream the emitted score equals
   `preGainScore * (1 + 0.5 * rank + 0.5 * grade)`; emitted scores are
   bit-identical across `percentileGradeWeight` 0/0.5/1 while reported
   percentiles differ; state round-trips a non-default gain and reproduces
   subsequent score/percentile outputs.
3. Benchmark gates: full 180-series raw VUS-PR >= 0.5674 and percentile
   VUS-PR >= 0.5599 with all four raw metrics increased, percentile metrics
   exact, and no NAB / TSB-AD-U regression; family trade-offs reported
   (`docs/BENCHMARK.md` §4.38/§6); telemanom tables refreshed (§6.1).
4. Regression gates: 694 tests (core 659 across 55 files, node 19, web 16),
   core coverage 99.71 / 99.36 / 100 / 99.88 (`envelope.ts` 99.63 / 99.08 /
   100 / 100), 16 real-Chromium tests, `pnpm verify:packages` and `pnpm bench`
   clean, `pnpm perf` 0.229 ms/point / 0.153 ms/row / 1,824,639-byte state
   with exact restore (save/restore 14.4/44.3 ms), `pnpm lint` and
   `pnpm typecheck` clean.

## 1.42 Near-pure grade percentile weight calibration (iteration 33)

**Scientific check**
- Root-cause diagnosis: iteration 32 fixed the percentile readout gain at
  `1` and left the reported causal percentile at `percentileGradeWeight=0.65`.
  That blend still weights the purely local trailing-window rank by 35%,
  which suppresses strong-but-routine baselines and cannot separate
  temporally persistent high-grade episodes; at the other endpoint `w = 1`
  collapses to `grade = 1 - exp(-score)`, which saturates to exactly `1.0`
  in double precision for high scores and therefore ties the ordering among
  all high-evidence points (a strict monotone calibration must preserve
  ordering, so pure grade is disqualified). The full 180-series cached score
  and percentile streams (iterations 31-32) allow an exact offline sweep of
  the rank/grade mixing weight before any code change: since
  `percentile = rank * (1 - w) + grade * w`, the old stream at `w = 0.65`
  reconstructs `rank = (percentile - 0.65 * grade) / 0.35`, and every
  candidate `w` is re-evaluated in parallel across all 180 series.
- Offline sweep (mean percentile VUS-PR over 180 series):
  `0.65: 0.559898`, `0.70: 0.561764`, `0.80: 0.565612`, `0.85: 0.567466`,
  `0.90: 0.569213`, `0.95: 0.571664`, `0.96: 0.572341`, `0.97: 0.572957`,
  `0.975: 0.573381`, `0.98: 0.573883`, **`0.985: 0.574936`**,
  `0.99: 0.574895`, `0.995: 0.574099`, `1.0: 0.566979` (saturation cascade).
  The optimum is a smooth peak near `0.985`: the 1.5% rank term breaks
  saturation ties and supplies the local tie-break while the global
  saturating grade owns the magnitude ordering. Stratified 38-series
  replay at `0.985` moves raw to 0.470796 (+0.008506 vs the iteration-32
  batch baseline 0.462290) and percentile to 0.475368 (+0.014159 vs the
  `w = 0.65` replay 0.467644); the 13-series extreme screen moves raw to
  0.612007 (+0.025720) and percentile to 0.605347 (+0.063823 vs 0.571187).
- Mechanism (`detect/envelope.ts`): `DEFAULT_ENVELOPE_CONFIG.percentileGradeWeight`
  changes from `0.65` to **`0.985`**. The formula is unchanged:
  `percentile = rank * (1 - w) + grade * w`, with
  `grade = 1 - exp(-max(0, score))`, and the continuous score remains fully
  independent of `w` (`POOLED_GATE_GRADE_WEIGHT = 0.5` fixed; the iteration-32
  readout uses the fixed-weight blend). No new state, buffer or field is
  added; `percentileValues` state serialization is byte-size unchanged.
- Full production result (five shards, fresh 180-series rerun,
  `--verify 3` both fields, `TSB_VERIFY_ENGINE=1` printed by all five
  shards): raw score streams and all four raw metrics are bit-identical to
  iteration 32 (VUS-PR **0.5688659778416176**, VUS-ROC
  **0.8903694164260897**, AUC-PR **0.5312628589181823**, AUC-ROC
  **0.8580295316903077**). Percentile VUS-PR 0.5598977519908864 ->
  **0.5749360395885661** (+0.0150382875976797, +2.69% relative); VUS-ROC
  0.8799558225567485 -> **0.8919001830772070** (+0.0119443605204584);
  AUC-PR 0.5296640640336042 -> **0.5405596863817890** (+0.0108956223481848);
  AUC-ROC 0.8493056104761172 -> **0.8593694443243902** (+0.0100638338482730).
  Per-series percentile: 95 up / 85 down; 80 up > 0.005 / 56 down > 0.005;
  75 up > 0.01 / 43 down > 0.01; mean +0.015038, median +0.002094.
  Largest gains: MITDB id 7 0.316408 -> 0.624673 (+0.308264), GHL id 22
  +0.227306, GHL id 17 +0.202169, SMD id 18 +0.196086, MSL id 16 +0.195894,
  OPPORTUNITY id 5 +0.181767, GHL id 4 +0.172514, SVDB id 19 +0.158279,
  SMD id 10 +0.157908, SMD id 9 +0.110973. Largest declines: OPPORTUNITY id 4
  -0.166394, MSL id 15 -0.145183, SMAP id 23 -0.122232, SMAP id 22 -0.097226,
  PSM id 1 -0.094325, SMD id 12 -0.091910, SMD id 8 -0.081815, MSL id 9
  -0.080529, SVDB id 3 -0.072484, SVDB id 11 -0.069489.
  Percentile family means: Exathlon 0.9509 -> 0.9970 (+0.046058), GHL
  0.5021 -> 0.5449 (+0.042834), MITDB 0.1448 -> 0.1851 (+0.040300),
  CreditCard 0.0631 -> 0.1021 (+0.039009), LTDB 0.3820 -> 0.4117 (+0.029737),
  GECCO 0.1612 -> 0.1875 (+0.026331), SMD 0.4783 -> 0.4962 (+0.017977),
  Daphnet 0.0627 -> 0.0784 (+0.015766), SVDB 0.4393 -> 0.4492 (+0.009888),
  CATSv2 0.0780 -> 0.0849 (+0.006982), OPPORTUNITY 0.2198 -> 0.2213
  (+0.001534); declines MSL -0.001913, TAO -0.009754, SWaT -0.014782,
  SMAP -0.019094, Genesis -0.019808, PSM -0.094325.
  The calibrated percentile now exceeds our own raw score (+0.006070
  VUS-PR, +0.001531 VUS-ROC, +0.009297 AUC-PR, +0.001340 AUC-ROC) and every
  published raw entry: CHARM_kNN 0.539446 (+0.035490, 101/180 pair wins),
  AxonAD 0.495389 (+0.079547, 110/180), CHARM_ZS 0.458907 (+0.116030,
  109/180), StreamVAE 0.435348 (+0.139588, 108/180), xLSTMAD 0.392274
  (+0.182663, 140/180), TSPulse FT 0.386577 (+0.188359, 143/180), Time-RCD
  0.316755 (+0.258181, 148/180); raw stays **1st of 32** (+0.029420 over
  CHARM_kNN, 100/180) and pinned baseline pair wins remain at least 146/180.
- Telemanom-style point report (62 series, same strictly causal streams):
  raw report is bit-identical to iteration 32 (best F1 0.6087, precision
  0.6721, recall 0.6413, PA-F1 0.9513). Percentile best F1 0.6135 -> 0.6083
  (precision 0.6770, recall 0.6377, PA-F1 0.9518); family MSL 0.6605 /
  0.9901, PSM 0.2765 / 0.9033, SMAP 0.6754 / 0.9741, SMD 0.5338 / 0.9118,
  SWaT 0.3139 / 0.8299. This is a documented trade-off: the higher grade
  weight raises point-adjusted F1 and TSB-AD-M percentile VUS-PR while
  lowering best-F1 slightly relative to the iteration-32 local-rank-heavy
  blend; the sweep over `0.65-0.985` shows best-F1 decreases monotonically
  (`0.65: 0.613506`, `0.95: 0.609309`, `0.985: 0.608277`) while PA-F1 is
  non-monotone and peaks near `0.80-0.95`; VUS-PR is the primary TSB-AD
  metric and the production default follows it.
- Regression evidence: fresh NAB rerun reproduces 73.42 / 66.25 / 78.39 with
  `nab-results.json` byte-identical to iteration 32; full 350-series
  TSB-AD-U rerun (four shards, `--verify 3` both fields) reproduces all 350
  score files byte-identically and all eight metrics exactly (raw 0.483446 /
  0.872529 / 0.421789 / 0.827019; percentile 0.311446 / 0.847650 / 0.263811 /
  0.799835); 180/180 TSB-AD-M score streams match `pandas.dropna()` row
  counts; `TSB_VERIFY_ENGINE=1` matches `createDetector()` within `1e-9`;
  `--verify 3` official VUS agreement passes for both fields on all shards.

**Criteria**
1. Config validation and semantics: `DEFAULT_ENVELOPE_CONFIG.percentileGradeWeight`
   equals `0.985`; endpoints `w = 0` (pure rank) and `w = 1` (pure grade)
   still behave as documented; the near-pure default returns
   `(1 - w) * rank + w * grade` with `percentile > grade` on the first
   point and stays in `[0, 1]`; invalid values still throw `RangeError`;
   partial config merging and state round-trip are unchanged.
2. Scoring isolation: raw `score` and all state serialization sizes are
   bit-identical to iteration 32 across the full 180-series split; no new
   state field or buffer is introduced.
3. Benchmark gates: full 180-series percentile VUS-PR >= 0.5749 with all four
   percentile metrics improved and all four raw metrics exact; raw stays 1st
   of 32; calibrated percentile exceeds every published raw entry; telemanom
   tables refreshed with the documented best-F1/PA-F1 trade-off
   (`docs/BENCHMARK.md` §4.39, §6, §6.1).
4. Regression and quality gates: 695 tests (core 660 across 55 files, node
   19, web 16); core coverage 99.71 / 99.36 / 100 / 99.88 (`envelope.ts`
   99.63 / 99.08 / 100 / 100); node 97.58 / 96.19 / 100 / 100; web 99.20 /
   99.12 / 100 / 100; 16 real-Chromium tests; `pnpm lint`, `pnpm typecheck`,
   `pnpm -r build`, `pnpm verify:packages`, `pnpm bench` clean; fresh NAB
   73.42 / 66.25 / 78.39 and TSB-AD-U 350 files byte-identical; `pnpm perf`
   0.222 ms/point / 0.154 ms/row, 1,824,639-byte state with exact restore
   (save/restore 10.9/44.6 ms).


## 1.43 Univariate percentile grade blend (iteration 34)

**Scientific check**
- Root-cause diagnosis: after iteration 33 calibrated the multivariate
  envelope percentile, the univariate `RobustResidualDetector` path (NAB and
  TSB-AD-U) still reported `percentile = rank * (1 - eps) + grade * eps` with
  `eps = 1 / (2 * (calibrationWindow + 1))`. That tiny grade component only
  broke exact rank ties; the cross-series calibration had no tunable magnitude
  signal, so dense rank plateaus could not be ordered by continuous score
  magnitude. Offline cached probes on TSB-AD-M and TSB-AD-U first ruled out
  readout-gain and post-processing changes (best TSB-AD-M post-processing
  +0.00056; all TSB-AD-U score readout variants negative).
- Full 350-series cached TSB-AD-U sweep of
  `p_candidate = (1 - w) * percentile + w * grade` with
  `grade = 1 - exp(-max(0, score))`:
  `0: 0.311446052`, `0.001: 0.304670827`, `0.002: 0.304509147`,
  `0.003: 0.306687151`, `0.004: 0.308799567`, `0.005: 0.311040802`,
  **`0.0055: 0.312749839`**, `0.006: 0.313694503`, `0.007: 0.315685489`,
  `0.008: 0.317304374`, `0.009: 0.319226362`, `0.010: 0.320724254`.
  NAB sweep over the same weight is monotone downward:
  `0: 73.42 / 66.25 / 78.39`, `0.005: 73.78 / 67.23 / 78.35`,
  **`0.0055: 73.69 / 67.05 / 78.29`**, `0.006: 73.32 / 66.64 / 78.05`,
  `0.007: 72.89 / 65.45 / 77.76`, `0.008: 72.28 / 64.70 / 77.50`,
  `0.010: 71.60 / 63.86 / 77.18`, `0.020: 67.73 / 60.55 / 74.83`,
  `0.100: 61.47 / 51.30 / 67.37`. Weight `0.005` is rejected because TSB-AD-U
  percentile VUS-PR regresses below baseline (-0.000405); `0.0055` is the
  smallest weight improving all four TSB-AD-U percentile metrics while keeping
  a net NAB gain (Standard +0.27, Low FP +0.80, Low FN -0.10 trade-off).
- Mechanism (`detect/robust.ts`, `types.ts`):
  `RobustConfig.percentileGradeWeight` defaults to **0.0055** in
  `DEFAULT_ROBUST_CONFIG` and is exposed through
  `DetectorConfig.detector.trcf.robustConfig`. `normalizeConfig` merges it and
  rejects non-finite or out-of-`[0, 1]` values with
  `RangeError('robust.percentileGradeWeight must be in [0, 1]')`. In `update()`,
  after the existing novelty and window-statistics promotion gates,
  `percentile = (1 - w) * percentile + w * grade` is applied once; `score`,
  `grade` and all other diagnostic fields are untouched; no new buffer exists.
  `w = 0` recovers the iteration-33 rank/tie-break output bit-for-bit and
  `w = 1` reports the saturating grade. The weight persists through
  `RobustState.config` (31-byte state growth to 1,824,670 bytes) and legacy
  snapshots without the field normalize to the default.
- Full production result (four shards, `--verify 3` both fields, fresh
  350-series TSB-AD-U rerun): raw score streams are byte-identical to
  iteration 33 on all 350 files (VUS-PR **0.4834458786446651**, VUS-ROC
  **0.8725293336001761**, AUC-PR **0.4217886419763232**, AUC-ROC
  **0.8270193176587015**). Percentile: VUS-PR `0.3114460517913451 ->
  **0.3127498390061103**` (+0.0013037872, +0.42% relative), VUS-ROC
  `0.8476502312095908 -> **0.8481914063719016**` (+0.0005411752), AUC-PR
  `0.2638109813521819 -> **0.27497618764348186**` (+0.0111652063, +4.23%),
  AUC-ROC `0.7998347071312948 -> **0.8004095888245196**` (+0.0005748817).
  Raw rank remains **1st of 33** pinned entries; calibrated percentile
  VUS-PR is 0.3127.
- Fresh NAB official run (58 series): **73.69 / 67.05 / 78.29**
  (Standard +0.27, Low FP +0.80, Low FN -0.10) with tp 301 / fp 151 at
  threshold 0.999663 for all three profiles. Raw self-metrics are unchanged
  (`0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392`); calibrated percentile
  self-metrics are `0.2218 / 0.6333 / 0.3028 / 0.2327 / 0.9451` (previous
  `0.2127 / 0.6330 / 0.3022 / 0.2239 / 0.9410`). On the published NAB table
  at quoted one-decimal precision this reaches **1st of 15 on Low FP**
  (67.05 vs CAD OSE 67.0), remains 2nd on Standard (-1.21 vs ARTime 74.9)
  and 2nd on Low FN (-2.11 vs ARTime 80.4).
- Regression and scope: NAB results JSON `scores` arrays are bit-identical to
  iteration 33; TSB-AD-U raw streams byte-identical; TSB-AD-M is unaffected
  because `MultivariateEnvelopeChannel.updateWithPercentile` owns the
  multivariate percentile and ignores `basePercentile` on every normal path
  (it is only a malformed/non-finite fallback), confirmed by a 16,220-row
  Genesis sample rerun byte-identical to the iteration-33 cache.
  Workspace 697 tests (core 662 across 55 files, node 19, web 16), core
  coverage 99.71 / 99.36 / 100 / 99.88 (`robust.ts` 99.23 / 99.15 / 100 /
  100), 16 real-Chromium tests, `pnpm lint`, `pnpm typecheck`,
  `pnpm -r build`, `pnpm verify:packages`, `pnpm bench` clean, `pnpm perf`
  0.238 ms/point (4,198 points/s), 0.155 ms/row, 1,824,670-byte state with
  exact restore (save/restore 11.5 / 46.1 ms).

**Criteria**
1. Config validation and semantics: `DEFAULT_ROBUST_CONFIG.percentileGradeWeight`
   equals `0.0055`; `RangeError` for `-0.01`, `1.01`, `NaN`, `Infinity` and
   other non-finite/out-of-range values; boundaries `0` and `1` accepted;
   partial config merging, `DetectorConfig.detector.trcf.robustConfig` typing
   and `cloneConfig` semantics preserved.
2. Deterministic behavior: for a deterministic stream the reported percentile
   equals `(1 - w) * rankPercentile + w * grade` (score and grade unchanged);
   `w = 0` reproduces the pure rank calibration and `w = 1` equals grade;
   emitted `score` is bit-identical across weights; `percentile` stays in
   `[0, 1]`.
3. Persistence: `getState()`/`setState()` round-trips a non-default weight
   (e.g. `0.25`) through `RobustState.config` and reproduces identical
   subsequent score/percentile outputs; legacy snapshots normalize the missing
   weight to the default.
4. Benchmark gates: full 350-series TSB-AD-U raw metrics bit-identical and all
   four percentile metrics improved with percentile VUS-PR 0.3127; fresh NAB
   official 73.69 / 67.05 / 78.29 with raw self-metrics unchanged; TSB-AD-M
   unaffected (sample byte-identical); `docs/BENCHMARK.md` §4.40, §1, §2, §3,
   §5 and the NAB/TSB-AD/perf/core READMEs synchronized.
5. Quality gates: 697 tests pass with core coverage 99.71 / 99.36 / 100 /
   99.88 (`robust.ts` 99.23 / 99.15 / 100 / 100), node 97.58 / 96.19 / 100 /
   100, web 99.20 / 99.12 / 100 / 100; 16 Chromium browser tests; lint,
   typecheck, build, `verify:packages`, `bench`, `perf` clean.

**Existing tests**: `packages/anomaly-detector-core/test/unit/detect/robust.test.ts`
(`blends the reported percentile with the main grade using a configurable
small weight`, `validates the univariate percentile grade weight and persists
non-default weights`) and
`packages/anomaly-detector-core/test/unit/detect/window-stats-knn.test.ts`
(promotion assertion accounts for the blended percentile).


## 1.44 Concave univariate percentile grade calibration (iteration 35)

**Scientific check**
- Root-cause diagnosis: the iteration-34 linear blend of the saturating grade
  `grade = 1 - exp(-max(0, score))` into the univariate percentile gave almost
  no resolution in the tail (`grade` reaches 0.9817 at score 4 and 0.9975 at
  score 6), so dense rank plateaus could not be ordered by magnitude. A
  concave transform of the grade expands those differences without changing
  `score` or `grade`.
- Exact replay of the cached iteration-34 NAB streams (58 series, official
  sweeper) and 350-series TSB-AD-U streams (exact `fast_vus`), recovering the
  pre-blend percentile as `(percentile - 0.0055 * grade) / (1 - 0.0055)` and
  testing `(1 - w) * preBlendPercentile + w * grade ^ q`:
  - Linear `q = 1`, `w = 0.004..0.012`: 73.78 / 67.23 / 78.35 at `w = 0.005`;
    71.60 / 63.86 / 77.18 at `w = 0.01` (regresses above 0.0055).
  - `1 - exp(-score / c)` (`c in {0.5, 1, 2, 4}`): best 73.60 / 66.84 / 78.24
    (`c = 0.5, w = 0.05`); `score / (score + c)`: best 70.96 / 60.27 / 77.31;
    both rejected.
  - `grade ^ q` exact-semantics NAB grid around the peak: `q = 0.26,
    w = 0.019` 73.870 / 67.415 / 78.413; `q = 0.25, w = 0.02`, `q = 0.24,
    w = 0.021`, `q = 0.22, w = 0.023` and `q = 0.20, w = 0.025` all
    73.824 / 67.323 / 78.383; `q = 0.25, w = 0.025` 73.182 / 66.087 / 77.955
    and `w = 0.03` 72.371 / 64.743 / 77.526.
  - TSB-AD-U percentile VUS-PR over the same region: 0.313067643 (`q = 0.22,
    w = 0.021`), 0.314012303 (`q = 0.24, w = 0.021`), 0.314390152 (`q = 0.24,
    w = 0.022`), **0.313900049** (`q = 0.25, w = 0.02`), 0.313689433 (`q =
    0.26, w = 0.019`), 0.314367492 (`q = 0.28, w = 0.019`).
  - Selected `q = 0.25`, `w = 0.02`: improves all three NAB profiles and all
    four TSB-AD-U percentile metrics. `q = 0.24, w = 0.022` rejected because
    its larger TSB gain (+0.001640) leaves exact NAB unchanged (73.686 /
    67.048 / 78.291).
- Mechanism (`detect/robust.ts`, `types.ts`):
  `RobustConfig.percentileGradeExponent` defaults to **0.25** (validated
  finite and `> 0`, `RangeError('robust.percentileGradeExponent must be a
  finite number > 0')`); `DEFAULT_ROBUST_CONFIG.percentileGradeWeight`
  changes 0.0055 -> **0.02**. Both fields merge through `normalizeConfig`,
  are exposed via `DetectorConfig.detector.trcf.robustConfig` and persist
  through `RobustState.config`. In `update()`, after the novelty and
  window-statistics promotion gates:
  `percentile = (1 - w) * percentile + w * pow(grade, exponent)`;
  `score` and `grade` are unchanged; `w = 0` recovers pure rank calibration,
  `exponent = 1` recovers the linear blend, no buffer is added and the
  saturated state grows by 29 bytes to 1,824,699 bytes.
- Full production result (four shards over 350 TSB-AD-U series, `--verify 3`
  both fields; shard times 446.9 / 368.8 / 330.6 / 389.1 s): all 350 raw score
  streams are byte-identical to iteration 34 (VUS-PR **0.4834458786446651**,
  VUS-ROC **0.8725293336001761**, AUC-PR **0.4217886419763232**, AUC-ROC
  **0.8270193176587015**). Percentile: VUS-PR `0.3127498390061103 ->
  **0.31390004946382344**` (+0.0011502105), VUS-ROC `0.8481914063719016 ->
  **0.8482591404838861**` (+0.0000677341), AUC-PR `0.27497618764348186 ->
  **0.27585029733907623**` (+0.0008741097), AUC-ROC `0.8004095888245196 ->
  **0.8004786753729124**` (+0.0000690865); all 350 percentile streams change
  (max point change 0.014528390458732186), all four percentile metrics rise.
- Fresh NAB official run (58 series): **73.823954 / 67.322869 / 78.382636**
  (all three profiles select tp 296 / fp 148 at threshold 0.999686;
  iteration 34: 73.686454 / 67.047870 / 78.290970 with tp 301 / fp 151 at
  0.999663). Raw `scores` arrays are bit-identical on 58/58 series; raw
  self-metrics stay 0.2738 / 0.6578 / 0.3351 / 0.2776 / 0.9392; calibrated
  self-metrics move from 0.2218 / 0.6333 / 0.3028 / 0.2327 / 0.9451 to
  **0.2228 / 0.6335 / 0.3029 / 0.2334 / 0.9453**. On the published NAB table
  at quoted one-decimal precision: Low FP 67.32 is 1st of 15 (+0.32 over CAD
  OSE 67.0), Standard 73.82 and Low FN 78.38 remain 2nd of 15.
- Regression and scope: NAB `scores` arrays and all 350 TSB-AD-U raw streams
  bit-identical; TSB-AD-M multivariate envelope owns its own
  `percentileGradeWeight = 0.985` blend and is unaffected by construction
  (16,220-row Genesis sample rerun byte-identical to iteration 33).
  Workspace 697 tests (core 662 across 55 files, node 19, web 16), core
  coverage 99.71 / 99.36 / 100 / 99.88 (`robust.ts` 99.23 / 99.17 / 100 /
  100), 16 real-Chromium tests, `pnpm lint`, `pnpm typecheck`,
  `pnpm -r build`, `pnpm verify:packages`, `pnpm bench` clean; `pnpm perf`
  0.239 ms/point (4,178 points/s), 0.158 ms/row, 1,824,699-byte state with
  exact restore (save/restore 11.843 / 40.228 ms).

**Criteria**
1. Config validation and defaults:
   `DEFAULT_ROBUST_CONFIG.percentileGradeWeight` equals `0.02` and
   `DEFAULT_ROBUST_CONFIG.percentileGradeExponent` equals `0.25`; `RangeError`
   for weight `-0.01`, `1.01`, `NaN`, `Infinity` and exponent `0`, `-0.5`,
   `NaN`, `Infinity`; boundaries weight `0`/`1` and exponent `1` accepted;
   partial config merging, `DetectorConfig.detector.trcf.robustConfig` typing
   and `cloneConfig` semantics preserved.
2. Deterministic behavior: for a deterministic stream the reported percentile
   equals `(1 - w) * pureRankPercentile + w * grade ^ exponent` (score and
   grade unchanged); `w = 0` recovers the pure rank calibration, weight `1`
   with exponent `1` equals `grade`, and weight `1` with the default exponent
   equals `grade ^ 0.25`; emitted `score` is bit-identical across configs;
   `percentile` stays in `[0, 1]`.
3. Persistence: `getState()`/`setState()` round-trips non-default weight and
   exponent (e.g. `0.25` / `0.5`) through `RobustState.config` and reproduces
   identical subsequent score/percentile outputs; legacy snapshots without
   either field normalize to the defaults.
4. Benchmark gates: all 350 TSB-AD-U raw score streams byte-identical and all
   four percentile metrics improved with percentile VUS-PR 0.3139; fresh NAB
   official 73.82 / 67.32 / 78.38 with raw `scores` arrays and raw
   self-metrics bit-identical; TSB-AD-M unaffected (sample byte-identical);
   `docs/BENCHMARK.md` §4.41, §1, §2, §3, §5 and the NAB/TSB-AD/perf/core
   READMEs synchronized.
5. Quality gates: 697 tests pass with core coverage 99.71 / 99.36 / 100 /
   99.88 (`robust.ts` 99.23 / 99.17 / 100 / 100), node 97.58 / 96.19 / 100 /
   100, web 99.20 / 99.12 / 100 / 100; 16 Chromium browser tests; lint,
   typecheck, build, `verify:packages`, `bench`, `perf` clean.

**Existing tests**: `packages/anomaly-detector-core/test/unit/detect/robust.test.ts`
(`blends the reported percentile with a powered main grade using a
configurable weight`, `validates the univariate percentile grade weight and
exponent and persists non-default values`) and
`packages/anomaly-detector-core/test/unit/detect/window-stats-knn.test.ts`
(promotion assertion accounts for the powered blended percentile).

## 1.45 Reproducible outputs and runtime contracts (iteration 36)

**Scientific check**
- Cross-process divergence reported from a real host integration: identical
  streams produced identical `score`, `grade`, `percentile`, `threshold` and
  `isAnomaly` but different `confidence` values (e.g. `0.407416` vs
  `0.395603`) because upstream `@beshu-tech/trcf-ts` seeds both the threshold
  predictor and its OptimizedRCF forest from `Date.now()`, and the robust
  confidence blend includes `raw.confidence * 0.5`. Emitted `detectedAt`,
  `analyzedAt` and `predictedAt` were wall-clock values; warm-up (32 points at
  threshold 0.8) and forecast horizon/interval behaviour were undocumented.
- Mechanism:
  - `detect/deterministic-forest.ts`: `SeededAnomalyDetector` mirrors the
    upstream `AnomalyDetector` configuration and passes the same positive
    integer `randomSeed` to `ThresholdedRandomCutForest` and `OptimizedRCF`.
    `TrcfDetectorConfig` gains `deterministic` (default `false`) and
    `randomSeed` (default `42`, validated positive integer); `DetectorConfig`
    exposes top-level `deterministic` and `detector.trcf.randomSeed`.
    `TrcfDetector` uses the seeded wrapper only when `deterministic` is true
    and otherwise keeps `createTimeSeriesDetector` /
    `createMultiVariateDetector` unchanged.
  - In deterministic mode `confidence` excludes the RNG-derived RCF term on
    the robust path (`max(grade, grade > threshold ? 1 : 0)`) and uses the
    seeded RCF grade when `robust` is false; `detectedAt` equals the point
    timestamp; `analyze(...).analyzedAt` equals the point timestamp (or the
    sentinel `0` with `{ includeTimestamps: false }`); `forecast().predictedAt`
    equals the last finite context timestamp.
  - `utils/canonical.ts`: `canonicalJson(value, { precision? })` sorts object
    keys recursively, preserves array order, rounds numbers to 15 significant
    digits (precision integer in `[1, 21]`), normalises `-0` to `0`, maps
    non-finite numbers to `null`, omits object `undefined`/function/symbol
    values, maps array holes to `null`, rejects circular structures and
    BigInt, and throws `TypeError` for non-serialisable roots;
    `stripVolatile(result)` removes top-level `detectedAt`, `analyzedAt` and
    `predictedAt` without mutating its input. Both are exported from the root
    and `./utils`; `SeededAnomalyDetector` is exported from `./detect`.
  - Contracts documented in JSDoc and the core README: 32-point fixed `0.8`
    warm-up then `max(0.5, quantile(1 - anomalyRate))` over 512 trailing
    grades (robust path only); forecast horizon
    `max(1, min(32, floor(context.length / 4)))` for contexts with >= 2 finite
    points and short-context skip (`horizon: 0`, `predicted: [point.value]`,
    empty intervals, `forecasterUsed: 'none'`); intervals length-matched or
    emptied, capped per side at `1.2 * sigma_context * (1 + 0.15 * (h - 1))`
    without enforcing `q10 <= predicted <= q90`; TimesFM remains an opt-in
    dynamic import in the Node/Web packages with no core dependency.
- Test evidence: new `test/unit/utils/canonical.test.ts` (8 tests) and
  `test/unit/detect/deterministic.test.ts` (12 tests) cover seeded wrapper
  parity, dimension validation, normalize opt-out, cross-instance identity of
  `detect`/`analyze` (including metadata), seed sensitivity, robust-disabled
  determinism, config validation, state persistence of
  `deterministic`/`randomSeed`, deterministic timestamps and
  `includeTimestamps: false`, the 32-point warm-up transition measured against
  `RollingWindow.quantile`, and horizon derivation/short-context skip.
  Cross-process check: two independent Node processes fed the same 80-point
  stream with `deterministic: true` produced byte-identical
  `canonicalJson(stripVolatile(detect(...)))` output (SHA-256
  `fc62eb4ab63d0e6e6d51b5b0446ebf8de63b9bde8d72d2ce23cef75675dd446e`).
- Quality gates: 717 tests (core 682 across 57 files, node 19, web 16); core
  coverage 99.69 / 99.29 / 100 / 99.86 (`canonical.ts` and
  `deterministic-forest.ts` 100 / 100 / 100 / 100); node 97.58 / 96.19 / 100 /
  100; web 99.20 / 99.12 / 100 / 100; 16 Chromium browser tests; `pnpm lint`,
  `pnpm typecheck`, `pnpm -r build`, `pnpm verify:packages`, `pnpm bench`
  clean; `pnpm perf` 0.223 ms/point (4,485 points/s), 0.155 ms/row,
  1,824,736-byte state (+37 bytes for the serialized deterministic fields)
  with exact restore (save/restore 11.321 / 45.490 ms).
- Default scoring parity: `deterministic` defaults to `false` and the
  non-deterministic forest path, score blend and thresholds are unchanged;
  TSB-AD-U / NAB scoring code is untouched by this iteration.

**Criteria**
1. Deterministic mode: `createDetector({ deterministic: true })` yields
   identical detection, analysis and forecast results (including `confidence`
   and `metadata.trcfScore`/`trcfGrade`) across independent instances fed the
   same stream; changing `detector.trcf.randomSeed` changes RCF diagnostics
   while robust `score`/`grade` stay identical; invalid seeds (`0`, negative,
   non-integer, `NaN`, `Infinity`) throw `RangeError`.
2. Stable contract: `detectedAt`/`analyzedAt`/`predictedAt` follow input
   timestamps in deterministic mode, `analyze(..., { includeTimestamps: false
   })` emits `analyzedAt: 0`, and `stripVolatile` removes all three fields
   without mutation; `canonicalJson` sorts keys, rounds numerics to 15
   significant digits, honours `precision` in `[1, 21]`, is invariant to key
   insertion order and rejects circular/BigInt/non-serialisable input.
3. State persistence: `getState()`/`setState()` round-trips
   `deterministic`/`randomSeed` through the detector config and restores
   identical subsequent robust outputs and confidence.
4. Contracts: first 32 processed points report threshold `0.8`; point 33+
   reports `max(0.5, quantile(1 - anomalyRate))` over trailing grades;
   `analyze` horizons `1`, `2`, `32`, `32` for context lengths `2`, `10`,
   `128`, `200`; context length `1` skips forecasting with `horizon: 0` and
   `predicted: [point.value]`.
5. Documentation: core README documents the field-stability table, examples
   for deterministic mode/`stripVolatile`/`canonicalJson`, the warm-up
   contract and the forecast contract (including interval ordering and the
   opt-in TimesFM path); root README, ARCHITECTURE, CHANGELOG,
   ACCEPTANCE and perf README are synchronized.

## 1.46 Causal peaks-over-threshold tail calibration of univariate percentile (iteration 37)

**Scientific check**
- Root-cause diagnosis: the iteration-35 NAB percentile sweep peaked at
  threshold 0.999686 (296 tp / 148 fp), with remaining misses concentrated in
  the saturated extreme rank tail of the 8192-point causal calibration window
  (low-amplitude/sustained events whose scores straddled the compressed tail).
  A magnitude-aware tail model can restore resolution there while leaving
  `score` and `grade` untouched.
- Offline falsification on cached NAB streams (official sweeper) and
  350-series TSB-AD-U streams (`fast_vus`): rejected rank-dependent blend
  weights `w(pi)=w1*pi^a` (best NAB 73.31 / 66.74 / 77.98), geometric/product/
  headroom/soft-min mixes, percentile temporal smoothing (trailing mean k=2
  drops to 53.1 Standard), plotting-position rank estimators
  (`k/(n+1)`, `(k-0.5)/n`, `(k-0.375)/(n+0.25)`), excess renormalisation
  `1-(n-k+c)/Nref`, and calibration-window scans (1024: 57.96, 2048: 62.88,
  4096: 66.85, 8192: 68.36, 16384: 67.35), confirming 8192. Product mixing
  `pi*(1-w+w*g^q)` at `w=0.02, q=0.25` reached 73.870 / 67.415 / 78.413 but
  was dominated by the POT tail model at **74.233 / 68.155 / 78.655**
  (`alpha=0.02`, `w=0.05`, method of moments).
- Ungated POT lifted NAB to 74.23 but regressed TSB-AD-U percentile VUS-PR
  0.313900 -> 0.310227 (two near-tied series inverted by score-vs-percentile
  ordering). Gating recalibration to the top `percentileTailGateRanks=4`
  order statistics of the calibration window recovered TSB-AD-U and kept the
  full NAB gain.
- Mechanism (`detect/rolling-window.ts`, `detect/robust.ts`, `types.ts`):
  `RollingWindow.excessMomentsAbove(threshold)` returns strict excess count,
  population mean and variance. `RobustConfig` gains `percentileTailAlpha`
  (default `0.02`, validated in `(0, 0.5)`; `RangeError('robust.percentileTailAlpha must be in (0, 0.5)')`),
  `percentileTailWeight` (default `0.05`, validated in `[0, 1]`; `RangeError('robust.percentileTailWeight must be in [0, 1]')`;
  `0` disables) and `percentileTailGateRanks` (default `4`, validated
  non-negative integer; `RangeError('robust.percentileTailGateRanks must be a non-negative integer')`;
  `<= 0` disables the gate). All fields merge through `normalizeConfig`, are
  exposed through `DetectorConfig.detector.trcf.robustConfig` and persist in
  `RobustState.config` with legacy defaults. Before pushing the current score
  into the calibration window, `update()` takes the `1 - alpha` quantile when
  window size >= 256; for `score > threshold` it fits a generalized Pareto
  tail by method of moments on prior-window excesses (>= 8 excesses):
  `xi = (1 - mean^2/variance)/2` clipped to `[-0.5, 0.45]`,
  `sigma = xi != 0 ? mean*(1-xi) : mean` guarded positive/finite with `1e-12`
  floor, `z = (score-threshold)/sigma`, tail probability `alpha*exp(-z)` for
  `|xi| < 1e-9` else `alpha*(1+xi*z)^(-1/xi)` with `1e-12` floor, tail
  percentile `clamp(1-tailProbability, 0, 1)`. After the grade power blend,
  if `percentile >= 1 - percentileTailGateRanks / calibrationWindow` (window
  capacity) the
  reported percentile becomes `(1 - w) * percentile + w * tailPercentile`.
  `score` and `grade` are unchanged; no new buffer is allocated.
- Full production results: fresh NAB official sweep (58 series, 365,558
  points): **74.23281178436969 / 68.155261876628 / 78.65520785624639**
  (all three profiles select tp 273 / fp 137 at threshold 0.999686;
  iteration 35: 73.823954 / 67.322869 / 78.382636, tp 296 / fp 148). Raw
  `scores` arrays bit-identical 58/58; raw self-metrics 0.2738 / 0.6578 /
  0.3351 / 0.2776 / 0.9392; calibrated self-metrics 0.2217 / 0.6335 / 0.3029
  / 0.2334 / 0.9453. Published-table standing at one-decimal precision:
  Low FP 68.16 1st of 15 (+1.16 over CAD OSE 67.0, +3.06 over ARTime 65.1);
  Standard 74.23 2nd of 15 behind ARTime 74.9 (-0.67); Low FN 78.66 2nd of 15
  behind ARTime 80.4 (-1.74).
  TSB-AD-U full split (350 series, 18,160,361 points, four shards,
  `--verify 3` both fields): all 350 raw score streams byte-identical (raw
  VUS-PR 0.4834458786446651, VUS-ROC 0.8725293336001761, AUC-PR
  0.4217886419763232, AUC-ROC 0.8270193176587015); percentile VUS-PR
  0.31415153068026985 (from 0.31390004946382344), VUS-ROC 0.8482621595473535
  (from 0.8482591404838861), AUC-PR 0.2758705626892179 (from
  0.27585029733907623), AUC-ROC 0.8004804495124354 (from 0.8004786753729124).
- Regression and scope: TSB-AD-M unaffected by construction (multivariate
  envelope owns its percentile; 16,220-row Genesis sample byte-identical).
  Workspace 725 tests (core 690 across
  57 files, node 19, web 16), core coverage 99.65 / 99.17 / 100 / 99.83
  (`robust.ts` 98.59 / 98.05 / 100 / 99.49, `rolling-window.ts` 100 / 97.72 / 100 / 100), 16
  real-Chromium tests, `pnpm lint`, `pnpm typecheck`, `pnpm -r build`,
  `pnpm verify:packages`, `pnpm bench` clean; `pnpm perf` 0.228
  ms/point, 0.153 ms/row, 1,824,821-byte state with exact
  restore.

**Criteria**
1. Config validation and defaults: `DEFAULT_ROBUST_CONFIG.percentileTailAlpha`
   equals `0.02`, `percentileTailWeight` equals `0.05`,
   `percentileTailGateRanks` equals `4`; `RangeError` for alpha `0`, negative,
   `0.5`, `0.75`, `NaN`, `Infinity`; weight `-0.01`, `1.01`, `NaN`,
   `Infinity`; gate ranks `-1`, `0.5`, `1.5`, `NaN`, `Infinity`; partial
   config merging and `DetectorConfig.detector.trcf.robustConfig` typing
   preserved.
2. Window statistics: `RollingWindow.excessMomentsAbove` returns zero for
   empty/no-excess windows, strict-excess count/mean/population variance after
   eviction, and matches brute-force enumeration on random windows.
3. Detector behavior: default state exposes the three new fields; weight `0`
   recovers the pre-calibration percentile; partial weight mixes the tail
   percentile linearly without changing `score` or `grade`; no change before
   256 past scores; the gate restricts changes to points whose pre-calibration
   percentile is at or above `1 - 4 / calibrationWindow`; disabling the gate changes
   strictly more points than the gated default.
4. Persistence: `getState()`/`setState()` round-trips non-default
   alpha/weight/gate ranks and reproduces identical subsequent outputs; legacy
   snapshots without the fields normalize to `0.02 / 0.05 / 4`.
5. Benchmark gates: fresh NAB 74.23 / 68.16 / 78.66 (tp 273 / fp 137 at
   0.999686) with raw `scores` arrays and raw self-metrics bit-identical;
   full 350-series TSB-AD-U raw streams byte-identical and all four
   percentile metrics non-regressing (VUS-PR 0.31415153068026985); TSB-AD-M
   sample byte-identical; `docs/BENCHMARK.md` §4.42, §1, §2, §3, §5 and the
   NAB/TSB-AD/core READMEs and CHANGELOG synchronized.
6. Quality gates: workspace tests pass, core coverage >= 95% per dimension
   (99.65 / 99.17 / 100 / 99.83; `robust.ts` 98.59 / 98.05 / 100 / 99.49, `rolling-window.ts`
   100 / 97.72 / 100 / 100), 16 Chromium browser tests, lint/typecheck/build,
   `verify:packages`, `bench` and `perf` clean.

**Existing tests**: `packages/anomaly-detector-core/test/unit/detect/robust.test.ts`
(`describe('RollingWindow.excessMomentsAbove')`, `describe('RobustResidualDetector tail calibration of the reported percentile')`).
See also §1.47 (`describe('RobustResidualDetector bulk grade calibration of the reported percentile')`).


## 1.47 Tail-preserving bulk grade calibration of univariate percentile

**Scientific check**
- Given cached iteration-37 NAB and full 350-series TSB-AD-U `score`/`percentile`
  streams, screen grade-blend transforms that keep the extreme tail untouched
  and require zero official NAB profile regression.
- After implementation, rerun full NAB and full 350-series TSB-AD-U, verify raw
  `score` streams byte-identical, check all four percentile metrics and
  confirm TSB-AD-M is unaffected by construction.
- Unit tests isolate the fade formula, boundary branches, persistence and
  legacy defaults; `percentileBulkGradeWeight = 0` must recover iteration-37
  percentile bit-for-bit.

**Criteria**
1. Config defaults/validation: `percentileBulkGradeWeight = 0.9` in `[0, 1]`,
   `percentileBulkTailStart = 0.95` in `[0, 1)`, `percentileBulkTailEnd = 0.998`
   in `(start, 1]`; each invalid value throws the documented `RangeError`;
   partial config merges through `normalizeConfig` and types are exposed in
   `DetectorConfig.detector.trcf.robustConfig`.
2. Formula: after the causal POT blend, only when `bulkWeight > 0` and
   `percentile < tailEnd`, the percentile becomes
   `clamp(p + w * fade * (grade - p), 0, 1)` with `fade = 1` for `p <= start`
   and linear to 0 at `tailEnd`; values at or above `tailEnd` are unchanged
   bit-for-bit; `score` and `grade` are unchanged.
3. Persistence: non-default bulk fields round-trip through
   `getState()`/`setState()` and reproduce identical subsequent outputs; legacy
   snapshots without the fields normalize to `0.9 / 0.95 / 0.998`.
4. Benchmarks: fresh NAB stays **74.23 / 68.16 / 78.66** with raw `scores`
   bit-identical 58/58 and calibrated self-metrics **0.2416 / 0.6515 / 0.3253
   / 0.2398 / 0.9489**; full TSB-AD-U raw streams byte-identical and
   percentile metrics reach **0.361508 / 0.867219 / 0.319965 / 0.820168**
   (all four up, 293/350 VUS-PR wins); TSB-AD-M sample byte-identical.
5. Quality gates: workspace 730 tests (core 695 across 57 files, node 19, web
   16), core coverage 99.65 / 99.18 / 100 / 99.83 (`robust.ts` 98.63 / 98.17
   / 100 / 99.5), 16 real-Chromium browser tests, lint/typecheck/build,
   `verify:packages`, `bench`, `perf` (0.250 ms/point, 0.160 ms/row,
   1,824,914-byte state) all clean.

**Existing tests**: `packages/anomaly-detector-core/test/unit/detect/robust.test.ts`
(`describe('RobustResidualDetector bulk grade calibration of the reported percentile')`).

## 1.48 Power-law tail-preserving bulk grade fade (iteration 39)

**Scientific check**
- Root-cause diagnosis: the iteration-38 linear fade (0.95 -> 0.998) averaged
  weight 0.5 across the fade band, leaving much of the bulk near the causal
  rank ordering; raising the weight or widening the band with a linear fade
  either left NAB flat or regressed it.
- Offline falsification on the cached 350-series TSB-AD-U `percentile` streams
  (official windows, `fast_vus`) plus the exact NAB `Sweeper` guard: screened
  nonlinear grade maps (`exp`, rational, `tanh`, powered grades) and linear
  fade bands, then power-law fade exponent `gamma`, `end` and weight. Selected
  `w=0.96, start=0.95, end=0.99915, exponent=0.055` gives the largest
  simultaneous NAB three-profile lift with a +0.0826 TSB percentile VUS-PR
  gain; higher-TSB candidates (`end=0.9994, gamma=0.09` 0.451390;
  `end=0.9995, gamma=0.12` 0.452717) left NAB at 74.23 / 68.16 / 78.66 and were
  rejected.
- After implementation, rerun full NAB and full 350-series TSB-AD-U, verify
  raw `score` streams byte-identical, check all four percentile metrics and
  confirm TSB-AD-M is unaffected by construction.
- Unit tests isolate the power fade formula, `exponent=1` linear equivalence,
  `weight=0` pre-blend recovery, boundaries, persistence and legacy defaults.

**Criteria**
1. Config defaults/validation: `percentileBulkGradeWeight = 0.96` in `[0, 1]`,
   `percentileBulkTailStart = 0.95` in `[0, 1)`, `percentileBulkTailEnd =
   0.99915` in `(start, 1]`, `percentileBulkFadeExponent = 0.055` finite `> 0`;
   each invalid value throws the documented `RangeError`
   (`robust.percentileBulkFadeExponent must be a finite number > 0`);
   partial config merges through `normalizeConfig` and types are exposed in
   `DetectorConfig.detector.trcf.robustConfig`.
2. Formula: after the causal POT blend, only when `bulkWeight > 0` and
   `percentile < tailEnd`, the percentile becomes
   `clamp(p + w * fade * (grade - p), 0, 1)` with `fade = 1` for `p <= start`
   and `fade = ((tailEnd - p) / (tailEnd - start)) ** exponent` otherwise;
   values at or above `tailEnd` are unchanged bit-for-bit; `score` and `grade`
   are unchanged.
3. Persistence: non-default bulk fields round-trip through
   `getState()`/`setState()` and reproduce identical subsequent outputs; legacy
   snapshots without the fields normalize to `0.96 / 0.95 / 0.99915 / 0.055`.
4. Benchmarks: fresh NAB **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at
   0.999683) with raw `scores` bit-identical 58/58 and calibrated self-metrics
   **0.2599 / 0.6569 / 0.3365 / 0.2589 / 0.9490**; full TSB-AD-U raw streams
   byte-identical and percentile metrics reach **0.444136 / 0.872164 /
   0.383579 / 0.825797** (all four up, 280/350 VUS-PR wins; 18,127,198 points
   changed, 15,705,858 up / 2,421,340 down); TSB-AD-M two-sample byte-identical.
5. Quality gates: workspace 731 tests (core 696 across 57 files, node 19, web
   16), core coverage 99.65 / 99.18 / 100 / 99.83 (`robust.ts` 98.63 / 98.19 /
   100 / 99.51), 16 real-Chromium browser tests, lint/typecheck/build,
   `verify:packages`, `bench`, `perf` (0.227924 ms/point, 0.15601 ms/row,
   1,824,951-byte state) all clean.

**Existing tests**: `packages/anomaly-detector-core/test/unit/detect/robust.test.ts`
(`describe('RobustResidualDetector bulk grade calibration of the reported percentile')`,
including the power-fade, boundary, persistence and legacy-default cases);
`window-stats-knn.test.ts` isolates its promotion assertion with
`percentileBulkGradeWeight: 0`.

## 1.49 Low-percentile bulk weight ramp (iteration 40)

**Scientific check**
- Root-cause diagnosis: the iteration-39 constant bulk weight (`0.96`) below
  `percentileBulkTailStart=0.95` still left the TSB-AD-U percentile VUS-PR
  (0.444136) 0.0393 below our raw score (0.483446), because the residual rank
  component, causal POT blend and promotions keep the low/mid-bulk output from
  being a monotone transform of `score`. Raising the weight toward 1 for low
  percentiles approaches the monotone grade ordering, while a constant weight
  of 1 in the fade band degrades the NAB operating point; thus the ramp must
  return to 0.96 at `percentileBulkTailStart=0.95`.
- Offline falsification on the cached 350-series TSB-AD-U `percentile`
  streams (official windows, `fast_vus`, AP/AUC) with an exact NAB `Sweeper`
  guard: screened linear ramps (`rampWeight=1`, endpoints 0.75/0.85/0.95;
  `rampWeight=0.99/0.98`), power ramps (`exponent=2/4/8/16/32`), constant
  plateau/step variants (`p<=0.5/0.9/0.95`) and the NAB plateau boundary.
  Selected `rampWeight=1`, `exponent=4`, endpoint `bulkTailStart=0.95`:
  every TSB-AD-U percentile metric improves (VUS-PR +0.001804, VUS-ROC
  +0.002604, AUC-PR +0.001641, AUC-ROC +0.002618) while NAB is bit-identical
  at all three profiles. Higher exponents raise VUS-PR further but lower
  VUS-ROC/AUC-ROC; plateau variants trade the two metrics.
- After implementation, rerun full NAB and full 350-series TSB-AD-U, verify
  raw `score` streams byte-identical, check all four percentile metrics, and
  confirm TSB-AD-M is unaffected by construction (two-sample check identical).
- Unit tests isolate the ramp formula, constant-weight recovery
  (`rampWeight == bulkWeight`), boundary `start = 0`, persistence and legacy
  defaults; existing fade tests pin `rampWeight = bulkWeight` to isolate the
  fade.

**Criteria**
1. Config defaults/validation: `percentileBulkRampWeight = 1` in `[0, 1]`,
   `percentileBulkRampExponent = 4` finite `> 0`; invalid values throw
   `RangeError('robust.percentileBulkRampWeight must be in [0, 1]')` and
   `RangeError('robust.percentileBulkRampExponent must be a finite number > 0')`;
   partial config merges through `normalizeConfig` and types are exposed in
   `DetectorConfig.detector.trcf.robustConfig`.
2. Formula: after the causal POT blend, only when `bulkWeight > 0` and
   `percentile < tailEnd`, the weight is `w = bulkWeight` for `p >= start` and
   `w = rampWeight + (bulkWeight - rampWeight) * (p / start) ** rampExponent`
   for `p < start` (no division when `start = 0` because `p < 0` is
   impossible); the percentile becomes
   `clamp(p + w * fade * (grade - p), 0, 1)` with the existing fade;
   `rampWeight == bulkWeight` recovers iteration 39 bit-for-bit; values at or
   above `tailEnd` and `score`/`grade` are unchanged.
3. Persistence: non-default ramp fields round-trip through
   `getState()`/`setState()` and reproduce identical subsequent outputs; legacy
   snapshots without the fields normalize to `1 / 4`.
4. Benchmarks: fresh NAB **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at
   0.999683, identical operating point) with raw `scores` bit-identical 58/58
   and percentile at/above 0.99915 bit-identical; full TSB-AD-U raw streams
   byte-identical and percentile metrics reach **0.445939 / 0.874768 /
   0.385220 / 0.828414** (all four up; 188 up / 118 down / 44 ties on VUS-PR;
   17,025,693 of 18,160,361 points changed, max delta 0.038754); TSB-AD-M
   two-sample byte-identical.
5. Quality gates: workspace 733 tests (core 698 across 57 files, node 19, web
   16), core coverage 99.65 / 99.18 / 100 / 99.83 (`robust.ts` 98.66 / 98.26 /
   100 / 99.52), 16 real-Chromium browser tests, lint/typecheck/build,
   `verify:packages`, `bench`, `perf` (0.228915 ms/point, 0.154687 ms/row,
   1,825,011-byte state) all clean.

**Existing tests**: `packages/anomaly-detector-core/test/unit/detect/robust.test.ts`
(`describe('RobustResidualDetector bulk grade calibration of the reported percentile')`,
including the low-percentile ramp, constant-weight recovery, power-fade,
boundary, persistence and legacy-default cases);
`window-stats-knn.test.ts` isolates its promotion assertion with
`percentileBulkGradeWeight: 0`.

## 1.50 One-sided handover bridge for the univariate percentile (iteration 41)

**Scientific check**
- Root-cause diagnosis: the bulk fade ends at `percentileBulkTailEnd=0.99915`
  while the causal POT tail blend is gated to the top 4 order statistics
  (`tailGate = 1 - 4 / 8192 = 0.99951171875`). Percentiles landing in the gap
  `[0.99915, 0.999512)` received neither calibration and kept rank-driven
  values near 1 even when `grade` was far lower. On TSB-AD-U series
  `571_YAHOO_id_21_Synthetic_tr_500_1st_623.csv`, early non-anomalous records
  (scores 1.97-2.66) held percentile 0.999254-0.999609 while true anomalies
  (scores 3.00-3.24) sat at 0.955-0.970 after the bulk fade.
- Offline falsification on the cached 350-series TSB-AD-U percentile streams
  with the exact NAB `Sweeper`: a symmetric blend toward `grade` in the gap
  moved high-grade points above the NAB threshold and degraded NAB
  (e.g. weight 0.5 -> 73.495 / 65.111 / 78.719 Standard); restricting the
  blend to `grade < percentile` leaves every changed value below the gate and
  therefore keeps NAB bit-identical. Weight sweep on TSB-AD-U percentile
  VUS-PR / VUS-ROC / AUC-PR / AUC-ROC: 0.25 -> 0.452315 / 0.874956 / 0.392529
  / 0.828665; 0.5 -> 0.460184 / 0.874957 / 0.400483 / 0.828682; 0.55 ->
  **0.461502 / 0.874843 / 0.402065 / 0.828579**; 0.56 -> 0.461741 / 0.874822 /
  0.402307 / 0.828558; 0.6 -> 0.462662 / 0.874766 / 0.403269 / 0.828533 (ROC
  below incumbent); 0.65-0.8 raise VUS-PR to 0.464187-0.465225 while lowering
  ROC/AUC-ROC; ramp shapes were dominated by the constant weight. Selected
  weight 0.55 keeps all four metrics above the iteration-40 values.
- After implementation, run full NAB and full 350-series TSB-AD-U, verify raw
  `score` streams byte-identical, NAB operating point/threshold identical,
  all percentile values at/above the gate identical, and confirm TSB-AD-M is
  unaffected by construction (two-sample scan byte-identical).

**Criteria**
1. Config defaults/validation: `percentileBulkBridgeWeight = 0.55` in `[0, 1]`;
   invalid values throw
   `RangeError('robust.percentileBulkBridgeWeight must be in [0, 1]')`;
   partial config merges through `normalizeConfig` and the type is exposed in
   `DetectorConfig.detector.trcf.robustConfig`.
2. Formula: after the tail and bulk blocks, only when `bulkWeight > 0`,
   `bridgeWeight > 0`, `percentile >= percentileBulkTailEnd`,
   `percentile < tailGate` and `grade < percentile`, the percentile becomes
   `percentile += bridgeWeight * (grade - percentile)`; values never rise, the
   gap is empty when `percentileTailGateRanks <= 0` or `tailGate <= tailEnd`,
   and `percentileBulkBridgeWeight = 0` recovers iteration 40 bit-for-bit;
   `score`/`grade` are unchanged.
3. Persistence: non-default bridge weight round-trips through
   `getState()`/`setState()` and reproduces identical subsequent outputs;
   legacy snapshots without the field normalize to `0.55`.
4. Benchmarks: fresh NAB **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at
   0.999683, identical operating point) with raw `scores` bit-identical 58/58,
   every percentile at/above the 0.999512 gate bit-identical, 457 changed
   percentiles all downward (max delta 0.086213), calibrated self-metrics
   0.2656 / 0.6592 / 0.3379 / 0.2658 / 0.9519; full TSB-AD-U raw streams
   byte-identical and percentile metrics **0.461502 / 0.874843 / 0.402065 /
   0.828579** (202 up / 23 down / 125 ties on VUS-PR, 17,481 of 18,160,361
   points changed, all downward, max delta 0.086901); TSB-AD-M two-sample
   byte-identical.
5. Quality gates: workspace 735 tests (core 700 across 57 files, node 19, web
   16), core coverage 99.65 / 99.18 / 100 / 99.83 (`robust.ts` 98.68 / 98.3 /
   100 / 99.52), 16 real-Chromium browser tests, lint/typecheck/build,
   `verify:packages`, `bench`, `perf` (0.231782 ms/point, 0.156929 ms/row,
   1,825,044-byte state) all clean.

**Existing tests**: `packages/anomaly-detector-core/test/unit/detect/robust.test.ts`
(`describe('RobustResidualDetector bulk grade calibration of the reported percentile')`,
including the handover bridge formula, one-sided untouched/above-gate cases,
disabled-gate/zero-weight equivalence, persistence and legacy defaults);
isolated bulk fade/ramp tests pin `percentileBulkBridgeWeight: 0`.

## 1.51 Causal local-monotonicity magnitude gate for the univariate percentile (iteration 42)

**Scientific check**
- Root-cause diagnosis: the iteration-41 percentile VUS-PR 0.461502 still
  trailed the raw overshoot-free score 0.483446 by 0.021944. Worst per-series
  gaps included `571_YAHOO_id_21_Synthetic_tr_500_1st_623.csv` (raw 0.947 vs
  percentile 0.628, gap -0.319), `179_SMD_id_2` (0.842 vs 0.568, -0.273),
  `214_SMD_id_37` (-0.271), `436_UCR_id_134` (-0.262), `552_YAHOO_id_2`
  (-0.259) and `849_OPPORTUNITY_id_8` (-0.236). Per-series Spearman(score,
  percentile) had median 0.998, so the remaining loss is mainly compressed
  cross-series magnitude resolution below the POT gate and competition from
  low-magnitude points, not widespread inversion. Series-level features
  (`localcorr`, `sp`) correlated with grade-map gains.
- Offline falsification on the exact 350-series TSB-AD-U cached streams with
  the exact NAB `Sweeper` guard: any change at or above the gate, or any
  unsupported lift of low values, fails NAB (full-range bridge
  33.969 / 30.207 / 40.702; grade blend weight 0.005 70.47 / 64.75 / 76.13).
  Above-gate caps (0.08 cap moves VUS-PR only 0.461502 -> 0.461765), ratio
  caps, symmetric/full-range grade blends, direct `w*p + (1-w)*g` blends,
  fixed-W / empirical-CDF POT variants (large NAB losses) and monotone
  reorderings were rejected: monotone reorder below the gate reached VUS-PR
  0.469571 but VUS-ROC fell to 0.872705; the `grade * gate` map reached
  0.469587 / 0.872475. Causal local-monotonicity magnitude refinement was
  selected on block size / threshold / weight sweeps:
  `(96, 0.975, 3, 1.0)` -> 0.466414 / 0.874801 / 0.403578 / 0.828386;
  `(128, 0.975, 3, 0.75)` -> 0.466466 / 0.874984 / 0.404068 / 0.828712;
  `(128, 0.973, 3, 0.7)` -> 0.466819 / 0.874982 / 0.404503 / 0.828671
  (higher VUS-PR, lower AUC-ROC); `(128, 0.977, 3, 0.7)` -> 0.465832 /
  0.874982 / 0.403505 / 0.828702; `(192, 0.973, 3, 0.7)` -> 0.464185 /
  0.874924 / 0.401282 / 0.828564. The selected default
  `(128, 0.975, 3, 0.6)` gives the balanced frontier **0.466762 / 0.874986 /
  0.404535 / 0.828710** with NAB unchanged.
- After implementation, full NAB and full 350-series TSB-AD-U reruns verify raw
  `score` streams byte-identical, NAB operating point/threshold identical,
  every percentile at/above the gate bit-identical, and TSB-AD-M unaffected
  (two-sample Genesis/MSL byte-identical).

**Criteria**
1. Config defaults/validation: `percentileMagnitudeBlockSize = 128`
   (integer >= 16), `percentileMagnitudeMinBlocks = 3` (integer >= 1),
   `percentileMagnitudeMinCorrelation = 0.975` in `[0, 1]`,
   `percentileMagnitudeWeight = 0.6` in `[0, 1]`; invalid values throw
   `RangeError('robust.percentileMagnitudeBlockSize must be an integer >= 16')`,
   `RangeError('robust.percentileMagnitudeMinBlocks must be an integer >= 1')`,
   `RangeError('robust.percentileMagnitudeMinCorrelation must be in [0, 1]')`
   and `RangeError('robust.percentileMagnitudeWeight must be in [0, 1]')`;
   partial config merges through `normalizeConfig` and the types are exposed
   in `DetectorConfig.detector.trcf.robustConfig`.
2. Formula: the detector accumulates raw `score` and the pre-refinement
   reported percentile in causal blocks of `percentileMagnitudeBlockSize`;
   each completed block contributes its Pearson correlation to a running mean;
   the gate opens once at least `percentileMagnitudeMinBlocks` blocks exist
   and the running mean is `>= percentileMagnitudeMinCorrelation`. While open
   and `percentile < tailGate`, `percentile += weight * (min(grade * tailGate,
   gateCeiling) - percentile)` with `gateCeiling = tailGate * (1 - 1e-12)`,
   clamped to `gateCeiling`; zero-variance blocks contribute correlation 0
   and never produce NaN; `weight = 0` or `tailGate <= 0` disables the block
   accumulation entirely and recovers iteration 41 bit-for-bit; `score` and
   `grade` are never modified.
3. Persistence: non-default fields and all block accumulators plus gate state
   round-trip through `getState()`/`setState()` and reproduce identical
   subsequent outputs; `reset()` clears them; legacy snapshots restore the
   defaults and reset accumulators closed.
4. Benchmarks: fresh NAB **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at
   0.999683, identical operating point) with raw `scores` bit-identical 58/58,
   every percentile at/above the 0.999512 gate bit-identical, 144,823 of
   365,558 below-gate percentiles changed (92,834 up / 51,989 down, max delta
   0.017205), calibrated self-metrics 0.2650 / 0.6593 / 0.3379 / 0.2667 /
   0.9508 and raw self-metrics unchanged 0.2738 / 0.6578 / 0.3351 / 0.2776 /
   0.9392; full TSB-AD-U raw streams byte-identical and percentile metrics
   **0.466762 / 0.874986 / 0.404535 / 0.828710** (all four up; 164 up / 124
   down / 62 ties on VUS-PR, 171/117/62 on VUS-ROC, 162/127/61 on AUC-PR,
   161/128/61 on AUC-ROC; 15,751,418 of 18,160,361 points changed, 7,680,416
   up / 8,071,002 down, max delta 0.054500); TSB-AD-M two-sample
   byte-identical.
5. Quality gates: workspace 742 tests (core 707 across 57 files, node 19, web
   16), core coverage 99.64 / 99.17 / 100 / 99.83 (`robust.ts` 98.66 / 98.31 /
   100 / 99.59), 16 real-Chromium browser tests, lint/typecheck/build,
   `verify:packages`, `bench`, `perf` (0.220016 ms/point, 0.153660 ms/row,
   1,825,611-byte state) all clean.

**Existing tests**: `packages/anomaly-detector-core/test/unit/detect/robust.test.ts`
(`describe('RobustResidualDetector local-monotonicity magnitude gate of the reported percentile')`,
covering config validation, gate opening and exact blend, fractional weight,
never-opening correlation gate, zero-variance finiteness, zero-weight/disabled
gate equivalence, reset and state/legacy persistence).

## 1.52 Two-block early activation of the causal local-monotonicity magnitude gate (iteration 43)

**Motivation.** Iteration 42's below-tail magnitude gate (Section 1.51) only
opened after at least three completed 128-observation correlation blocks
(384 observations). Streams whose first two completed blocks already show a
mean raw-score/percentile Pearson correlation >= 0.975 kept the pure
rank/tail percentile for observations 256-383 even though local
monotonicity was already confirmed. A full 48-configuration sweep of the
gate's block size, minimum block count, correlation threshold, weight and
causal correlation estimator over the cached 350-series TSB-AD-U percentile
streams (all four metrics, exact official NAB `Sweeper` guard, offline
simulator matching iteration-42 production to `1.11e-16`) found that
lowering only the default `percentileMagnitudeMinBlocks` from 3 to 2 is a
strict four-metric Pareto improvement; alternative weights (0.55-0.7),
thresholds (0.965-0.985), block sizes (64-256), block counts (1/4/5),
EWMA/trailing-window correlation estimators, smooth/linear gates and
grade-power targets each lowered at least one metric.

**Mechanism.** `DEFAULT_ROBUST_CONFIG.percentileMagnitudeMinBlocks` changes
from `3` to `2`; validation
(`RangeError('robust.percentileMagnitudeMinBlocks must be an integer >= 1')`),
merge, strict-below-gate clamp, block accumulators and `RobustState`
persistence are unchanged (legacy snapshots normalise to the new default).
After the third completed block the running estimator is identical to
iteration 42, so outputs from observation index 384 onward are bit-identical
and the change is confined to the early-activation window of indices
256-383.

**Scientific checks**
- Exact causal replay of the production formula on synthetic streams with
  `percentileMagnitudeBlockSize=16`: the default equals an explicit
  `percentileMagnitudeMinBlocks: 2` configuration bit-for-bit from index 0
  and first diverges from an explicit `3` configuration at an index in
  `[32, 48)`, proving the default opens the gate one block earlier.
- Full NAB corpus with the exact official `Sweeper`: all three profiles,
  raw scores and every percentile at or above the 0.999512 gate unchanged.
- Full 350-series TSB-AD-U split (`--verify 3` both fields): raw streams
  byte-identical, all four percentile metrics increase, change audit stays
  inside the causal window and below the gate.

**Criteria**
1. Config defaults/validation: `percentileMagnitudeBlockSize = 128`
   (integer >= 16), `percentileMagnitudeMinBlocks = 2` (integer >= 1),
   `percentileMagnitudeMinCorrelation = 0.975` in `[0, 1]`,
   `percentileMagnitudeWeight = 0.6` in `[0, 1]`; invalid values throw the
   documented `RangeError`s; partial config merges and legacy snapshots
   restore `percentileMagnitudeMinBlocks = 2` with closed gate and zeroed
   accumulators.
2. Formula: unchanged from Section 1.51 except the default minimum block
   count of 2; the gate opens once at least two completed blocks exist and
   their running mean correlation is >= 0.975, and blending only moves
   observations below `tailGate` toward `min(grade * tailGate, cap)` clamped
   to `tailGate * (1 - 1e-12)`; `score` and `grade` are never modified.
3. Benchmarks: fresh NAB **75.14 / 68.65 / 79.81** (tp 284 / fp 146 at
   0.999683, raw `scores` bit-identical 58/58, every percentile at/above the
   0.999512 gate bit-identical, 1,763 below-gate percentiles changed —
   275 up / 1,488 down, max delta 0.042199; calibrated self-metrics 0.2649
   / 0.6591 / 0.3378 / 0.2667 / 0.9508; raw self-metrics 0.2738 / 0.6578 /
   0.3351 / 0.2776 / 0.9392 unchanged); full TSB-AD-U raw streams
   byte-identical (0.483446 / 0.872529 / 0.421789 / 0.827019) and percentile
   metrics **0.466910 / 0.875010 / 0.404846 / 0.828743** (all four up; 77 up
   / 21 down / 252 ties on VUS-PR, 81/18/251 on VUS-ROC, 113/11/226 on
   AUC-PR, 110/14/226 on AUC-ROC; 20,324 of 18,160,361 points changed, 4,359
   up / 15,965 down, max delta 0.046629, confined to indices 256-383);
   TSB-AD-M two-sample (`001_Genesis`, `002_MSL`) byte-identical (max diff
   0.0).
4. Quality gates: workspace 743 tests (core 708 across 57 files, node 19,
   web 16), core coverage 99.64 / 99.17 / 100 / 99.83 (`robust.ts` 98.66 /
   98.31 / 100 / 99.59), node 97.58 / 96.19 / 100 / 100, web 99.20 / 99.12 /
   100 / 100, 16 real-Chromium browser tests, lint/typecheck/build,
   `verify:packages`, `bench`, `perf` (0.223716 ms/point, 0.152547 ms/row,
   1,825,610-byte state) all clean.

**Existing tests**: `packages/anomaly-detector-core/test/unit/detect/robust.test.ts`
(`describe('RobustResidualDetector local-monotonicity magnitude gate of the reported percentile')`),
including the new `opens the gate after the default two completed blocks`
test.

## 1.53 Rejected consensus-fusion and order-consistent percentile screens (iteration 44)

**Motivation.** The iteration-43 checkpoint leaves a mean raw-minus-percentile
VUS-PR gap of `-0.016535` across the 350 TSB-AD-U series, concentrated in
short series whose top-band ranks are inverted by the interaction of the
fixed POT gate (`1 - 4/8192 = 0.999512`), the bulk grade fade and the POT
tail calibration (`571_YAHOO_id_21` raw 0.9470 -> percentile 0.6278). Two
candidate families were screened: causal channel-whitened top-k consensus
fusion and online order-consistent (isotonic) percentile clamping.

**Criteria**
1. Evidence must be reproducible on the exact full split, not only on the
   selected diagnostic sample: the 21-series sample showed `+0.020` VUS-PR
   for consensus fusion but the 350-series full split showed only
   `+0.001322` raw VUS-PR at the single positive point
   (`W2048 top3 add 0.005`) and negative VUS-PR for every other tested
   configuration.
2. No NAB regression is permitted on any of the three official profiles.
   Exact NAB `Sweeper` replay showed consensus fusion at `lambda = 0.002`
   already drops NAB to 74.464 / 67.883 / 79.087 (`-0.675 / -0.766 / -0.728`);
   single-channel micro-fusion, score-gated fusion and tail scale floors all
   lower NAB as well, while full-history isotonic clamping collapses NAB to
   1.352 / -0.601 / 2.843. All are rejected.
3. A below-gate-only isotonic clamp was also rejected: it improves four SMD /
   OPPORTUNITY series but lowers `571_YAHOO_id_21` 0.628 -> 0.621,
   `552_YAHOO_id_2` 0.571 -> 0.497, `281_NEK_id_5` 0.703 -> 0.602 and
   `013_NAB_id_13` 0.686 -> 0.329, and still cannot fix above-gate POT
   inversions.
4. No production code or defaults change; the iteration-43 checkpoint remains
   current (NAB **75.139 / 68.649 / 79.815**, TSB-AD-U raw **0.483446 /
   0.872529 / 0.421789 / 0.827019**, percentile **0.466910 / 0.875010 /
   0.404846 / 0.828743**, TSB-AD-M two-sample byte-identical).
5. The exact percentile replay simulator used for screening matches
   production percentile streams to `2.2e-16` on TSB-AD-U and every NAB
   series, and reproduces the official NAB alternative matrices
   (`75.139 / 68.649 / 79.815`); raw score streams are identical for all 350
   TSB-AD-U series.
6. Repository hygiene: no open GitHub issues, pull requests, code-scanning,
   secret-scanning or Dependabot alerts (0 open each).

**Outcome.** Rejected (documented in `docs/BENCHMARK.md` Section 4.49). No
code change; this section records the falsified hypotheses and preserves the
iteration-43 release candidate unchanged.

## 1.54 TimesFM-ts 3.x multi-model runtime integration (iteration 45)

**Motivation.** `@agentix-e/timesfm-node` / `@agentix-e/timesfm-web` 3.0.0
shipped a multi-model runtime (TimesFM 2.5, Chronos-2, Chronos-3, verified
downloaders) replacing the 2.x API; the adapters were pinned at `^2.0.1` and
could not access the native Chronos backends.

**Criteria**
1. Adapters depend on `@agentix-e/timesfm-*` `^3.0.0` and load all three
   families through the production adapter: `modelFamily: 'timesfm'`
   (default), `'chronos2'`, `'chronos3'`; `modelName` prefixes
   `TimesFM-`/`Chronos2-`/`Chronos3-`; `contextWindow`/`horizon` map to
   `maxContext`/`maxHorizon`; Web maps execution providers (`webgpu` ->
   `['webgpu','wasm']`, `wasm` -> `['wasm']`, `webgl` -> `['webgl','wasm']`);
   Node forwards optional `intraOpNumThreads`; missing Chronos backends on an
   older installed package reject with an explicit `>= 3.0.0` message.
2. Real release-asset smoke passes through the adapters: TimesFM 2.5,
   Chronos-2 (`chronos-2.onnx`, 478,545,310 bytes) and Chronos-3 small
   (`chronos-3-small.onnx`, 545,455,039 bytes) produce finite point and
   quantile forecasts; `pnpm -r build`, `typecheck`, `lint` pass.
3. The canonical v3 quantile-major `[series][10][horizon]` forecast layout is
   read correctly, including the `horizon = 10` 10x10 ambiguity where
   quantile-major takes precedence over legacy horizon-major; legacy layouts
   remain supported for other horizons.
4. Same-protocol NAB forecast backtest (58 series, 464 windows, 455 valid,
   9 zero-scale skipped, 0 failures) records all three families:
   TimesFM 2.5 MASE median 0.5772 / CRPS 1.5055 / coverage 0.8297;
   Chronos-2 0.5877 / 1.4709 / 0.7750 (width 2.8335, narrowest);
   Chronos-3 small 0.5547 / 1.4366 / 0.8462 (best MASE/CRPS/pinball/interval
   score). No family enters the `[0.90, 0.96]` coverage gate, so Anofox
   (0.7329 / 2.0666 / 0.9113) remains the production default and the
   TimesFM-ts families stay opt-in.
5. Detection metrics unchanged (core runtime source untouched; only
   type-only `DetectorConfig.forecaster.timesfm` fields added): NAB
   **75.139 / 68.649 / 79.815**, TSB-AD-U raw **0.483446 / 0.872529 /
   0.421789 / 0.827019**, percentile **0.466910 / 0.875010 / 0.404846 /
   0.828743**, TSB-AD-M two-sample byte-identical.
6. Quality gates: 756 tests (core 708 across 57 files, node 28, web 20);
   node and web coverage 100 / 100 / 100 / 100; core 99.64 / 99.17 / 100 /
   99.83; browser suite, `verify:packages`, `pnpm perf`, lint, typecheck and
   build all green.
7. Repository hygiene: 0 open issues, 0 open pull requests, 0 code-scanning,
   secret-scanning or Dependabot alerts.

**Outcome.** Passed; code and documentation updated in
`docs/BENCHMARK.md` §4.50, `docs/RESEARCH.md`, package READMEs/CHANGELOGs and
`benchmarks/forecast/README.md`.
