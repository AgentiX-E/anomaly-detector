# Changelog

All notable changes to `@agentix-e/anomaly-detector-web` are documented here.

## 1.0.0 — 2026-12-21

First public release.

- Browser entry for anomaly-detector: `createWebDetector`, `TimesfmWebAdapter`
  and opt-in TimesFM foundation-model forecasting through
  `@agentix-e/timesfm-web` (ONNX Runtime Web), re-exporting the core engine and
  the types needed by browser callers.
- Verified in real headless Chromium: configuration construction and instance
  isolation, the dynamic-import forecast path and the cached-engine path.
