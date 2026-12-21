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
