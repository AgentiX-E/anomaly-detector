# @agentix-e/anomaly-detector-node

> Node.js entry for anomaly-detector — adds multi-model foundation-model forecasting (TimesFM 2.5, Chronos-2, Chronos-3) via `@agentix-e/timesfm-node` 3.x on ONNX Runtime. Opt-in — install the runtime separately.

[![npm](https://img.shields.io/npm/v/@agentix-e/anomaly-detector-node?color=orange)](https://www.npmjs.com/package/@agentix-e/anomaly-detector-node)
[![CI](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml/badge.svg)](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/badge/coverage-report-blue)](https://agentix-e.github.io/anomaly-detector/coverage/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/AgentiX-E/anomaly-detector/blob/master/LICENSE)

## Overview

`@agentix-e/anomaly-detector-node` is the Node.js platform entry for the
anomaly-detector ecosystem. It re-exports `createDetector` and all public
core types from `@agentix-e/anomaly-detector-core` and adds optional
foundation-model forecasting through the `@agentix-e/timesfm-node` 3.x
multi-model runtime: TimesFM 2.5 (`modelFamily: 'timesfm'`, default),
Chronos-2 (`'chronos2'`) and Chronos-3 (`'chronos3'`).

Foundation-model forecasting is **opt-in**: `createNodeDetector()` without a TimesFM forecaster
uses the default anofox-forecast WASM backend. When `forecaster.type` is
`'timesfm'`, the adapter is wired through `forecaster.adapter` and lazily
loads `@agentix-e/timesfm-node` on the first forecast; if the package or a
`modelPath` is missing, the call rejects with installation instructions
rather than silently changing the forecasting backend.

## Installation

```bash
npm install @agentix-e/anomaly-detector-node
```

For TimesFM-ts 3.x support (TimesFM 2.5, Chronos-2, Chronos-3), install the
optional dependency:

```bash
npm install @agentix-e/timesfm-node@^3.0.0
```

Requires **Node.js >= 22**.

## Quick Start

### Basic Usage (anofox-forecast — no extra deps)

```ts
import { createNodeDetector } from '@agentix-e/anomaly-detector-node'

const detector = createNodeDetector()

const now = Date.now()
const history = [
  { value: 50, timestamp: now - 120_000 },
  { value: 51, timestamp: now - 60_000 },
]
const result = await detector.analyze({ value: 95, timestamp: now }, history)

console.log(result.jointConfidence)
```

### With TimesFM (opt-in)

```bash
npm install @agentix-e/timesfm-node
```

```ts
import { createNodeDetector, type TimesfmConfig } from '@agentix-e/anomaly-detector-node'

const timesfmConfig: TimesfmConfig = {
  modelFamily: 'timesfm',       // 'timesfm' | 'chronos2' | 'chronos3'
  modelPath: './models/timesfm-2.5-200m.onnx',
  model: 'timesfm-2.5-200m',    // family default; sets modelName
  contextWindow: 1024,          // default
  horizon: 64,                  // default compiled horizon (max(config, 256))
  executionProvider: 'cpu',     // 'cpu' | 'cuda' | 'dml'
  intraOpNumThreads: 0,         // optional ONNX Runtime intra-op threads (TimesFM)
  // Optional dependency-injection seams for custom hosts / tests:
  // modelInstance: customModel, loadModule: (pkg) => import(pkg),
}

const detector = createNodeDetector({
  forecaster: {
    type: 'timesfm',
    timesfm: timesfmConfig,
  },
})

const result = await detector.analyze(current, history)
```

Select another native family from the same runtime by changing `modelFamily`
and pointing `modelPath` at the corresponding ONNX model (verified download
assets and `npx timesfm setup` / `npx timesfm chronos2 setup` /
`npx timesfm chronos3 setup --size small` come from `@agentix-e/timesfm-cli`):

```ts
const detector = createNodeDetector({
  forecaster: {
    type: 'timesfm',
    timesfm: {
      modelFamily: 'chronos3',
      modelPath: './models/chronos-3-small.onnx',
      contextWindow: 1024,
      horizon: 64,
    },
  },
})
```

If a family is requested but `@agentix-e/timesfm-node` is not installed, is
older than 3.x (missing the Chronos backend), or no model path is configured,
`forecast()` and `analyze()` reject with a descriptive error that includes the
install command or required version. To use the default anofox backend
instead, omit `forecaster.type: 'timesfm'` or call `createNodeDetector()` with
no TimesFM configuration.

## API Documentation

📚 **`createDetector` and all public core types are re-exported from `@agentix-e/anomaly-detector-core`**.
Classes such as `TrcfDetector` and the calibrators live in the core package's
subpath entry points. See the [core README](../anomaly-detector-core/README.md)
for the full API reference.

### Key Exports

| Export | Kind | Description |
|--------|------|-------------|
| `createNodeDetector(config?)` | function | Creates a detector with TimesFM support (opt-in, graceful fallback) |
| `TimesfmNodeAdapter` | class | Node.js multi-model adapter — wraps `@agentix-e/timesfm-node` 3.x |
| `TimesfmConfig` | type | Configuration (`modelFamily`, `modelPath`, `executionProvider`, `contextWindow`, `horizon`, `intraOpNumThreads`, DI seams) |
| `TimesfmModelFamily` | type | `'timesfm' \| 'chronos2' \| 'chronos3'` |
| `ChronosModelLike` | type | Native Chronos-2/Chronos-3 forecaster contract (`forecast({ horizon, targets })`) |
| `createDetector` | function | Re-exported from core — zero-config shortcut |
| `IAnomalyDetector` | interface | Detector interface (re-exported) |
| `DetectorConfig` | type | Full configuration type (re-exported) |

## License

MIT
