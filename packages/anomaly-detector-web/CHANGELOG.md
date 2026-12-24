# Changelog

All notable changes to `@agentix-e/anomaly-detector-web` are documented here.

## 2.0.0 — 2026-12-24

Major release upgrading the optional forecasting runtime to TimesFM-ts 3.x.

### Breaking changes

- `optionalDependencies.@agentix-e/timesfm-web` is now `^3.0.0`; browser builds
  must pair with the TimesFM-ts 3.x runtime (TimesFM 2.5, Chronos-2,
  Chronos-3).
- Quantile extraction prefers the canonical v3 quantile-major layout when a
  horizon of 10 makes both layouts 10x10.

### Features

- Multi-model TimesFM-ts 3.x integration (`@agentix-e/timesfm-web` >= 3.0.0):
  `TimesfmWebConfig.modelFamily` selects `'timesfm'` (TimesFM 2.5, default),
  `'chronos2'` or `'chronos3'`; Chronos families load through
  `createChronos2Forecaster` / `createChronos3Forecaster` with the mapped
  ONNX Runtime Web execution providers (`webgpu` -> `['webgpu','wasm']`,
  `wasm` -> `['wasm']`, `webgl` -> `['webgl','wasm']`), `modelPath`/`modelUrl`
  sources and `maxContext`/`maxHorizon` derived from the adapter config.
- Exported `TimesfmModelFamily` and `ChronosModelLike` types.

## 1.0.0 — 2026-12-21

First public release.

- Browser entry for anomaly-detector: `createWebDetector`, `TimesfmWebAdapter`
  and opt-in TimesFM foundation-model forecasting through
  `@agentix-e/timesfm-web` (ONNX Runtime Web), re-exporting the core engine and
  the types needed by browser callers.
- Verified in real headless Chromium: configuration construction and instance
  isolation, the dynamic-import forecast path and the cached-engine path.
- Default browser anofox WASM loading requires Vite
  `optimizeDeps.exclude: ['@sipemu/anofox-forecast']` so the wasm-bindgen
  relative URL resolves to the real binary; failures include actionable
  guidance (also documented in the README).
