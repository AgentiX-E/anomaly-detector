# Changelog

All notable changes to `@agentix-e/anomaly-detector-node` are documented here.

## 1.0.0 — 2026-12-21

First public release.

- Node.js entry for anomaly-detector: `createNodeDetector`, `TimesfmNodeAdapter`
  and opt-in TimesFM foundation-model forecasting through
  `@agentix-e/timesfm-node` (ONNX Runtime), re-exporting the core engine and
  its types.
- Runtime-safe adapter loading: TimesFM is optional and never required for
  detection, calibration or state serialization.
- Multi-model TimesFM-ts 3.x integration (`@agentix-e/timesfm-node` >= 3.0.0):
  `TimesfmConfig.modelFamily` selects `'timesfm'` (TimesFM 2.5, default),
  `'chronos2'` or `'chronos3'`; Chronos families load through
  `createChronos2Forecaster` / `createChronos3Forecaster` with
  `maxContext`/`maxHorizon` derived from `contextWindow`/`horizon`, and
  `modelName` reports `TimesFM-*` / `Chronos2-*` / `Chronos3-*`.
  `intraOpNumThreads` is forwarded to `TimesFMNodeEngine`; injected
  `ChronosModelLike` instances and `loadModule` seams are supported; missing
  v3 backends reject with an explicit `>= 3.0.0` instruction. Quantile
  extraction treats the canonical v3 quantile-major `[series][10][horizon]`
  layout as authoritative when a horizon of 10 makes both layouts 10x10.
