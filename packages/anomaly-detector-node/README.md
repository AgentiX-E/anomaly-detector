# @agentix-e/anomaly-detector-node

> Node.js entry for anomaly-detector — adds TimesFM foundation-model forecasting via ONNX Runtime. TimesFM is opt-in — install `@agentix-e/timesfm-node` separately.

[![npm](https://img.shields.io/npm/v/@agentix-e/anomaly-detector-node?color=orange)](https://www.npmjs.com/package/@agentix-e/anomaly-detector-node)
[![CI](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml/badge.svg)](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/badge/coverage-report-blue)](https://agentix-e.github.io/anomaly-detector/coverage/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/AgentiX-E/anomaly-detector/blob/master/LICENSE)

## Overview

`@agentix-e/anomaly-detector-node` is the Node.js platform entry for the
anomaly-detector ecosystem. It re-exports `createDetector` and all public
core types from `@agentix-e/anomaly-detector-core` and adds optional TimesFM
support — Google Research's foundation model for zero-shot time-series
forecasting.

TimesFM is **opt-in**: `createNodeDetector()` without a TimesFM forecaster
uses the default anofox-forecast WASM backend. When `forecaster.type` is
`'timesfm'`, the adapter is wired through `forecaster.adapter` and lazily
loads `@agentix-e/timesfm-node` on the first forecast; if the package or a
`modelPath` is missing, the call rejects with installation instructions
rather than silently changing the forecasting backend.

## Installation

```bash
npm install @agentix-e/anomaly-detector-node
```

For TimesFM support, install the optional dependency:

```bash
npm install @agentix-e/timesfm-node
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
  modelPath: './models/timesfm-2.5-200m.onnx',
  model: 'timesfm-2.5-200m',   // default
  contextWindow: 1024,          // default
  horizon: 64,                  // default compiled horizon
  executionProvider: 'cpu',     // 'cpu' | 'cuda' | 'dml'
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

If TimesFM is requested but `@agentix-e/timesfm-node` is not installed (or
no model path is configured), `forecast()` and `analyze()` reject with a
descriptive error that includes the install command. To use the default
backend instead, omit `forecaster.type: 'timesfm'` or call
`createNodeDetector()` with no TimesFM configuration.

## API Documentation

📚 **`createDetector` and all public core types are re-exported from `@agentix-e/anomaly-detector-core`**.
Classes such as `TrcfDetector` and the calibrators live in the core package's
subpath entry points. See the [core README](../anomaly-detector-core/README.md)
for the full API reference.

### Key Exports

| Export | Kind | Description |
|--------|------|-------------|
| `createNodeDetector(config?)` | function | Creates a detector with TimesFM support (opt-in, graceful fallback) |
| `TimesfmNodeAdapter` | class | Node.js TimesFM adapter — wraps `@agentix-e/timesfm-node` |
| `TimesfmConfig` | type | Configuration for TimesFM (`modelPath`, `executionProvider`, `contextWindow`, `horizon`, DI seams) |
| `createDetector` | function | Re-exported from core — zero-config shortcut |
| `IAnomalyDetector` | interface | Detector interface (re-exported) |
| `DetectorConfig` | type | Full configuration type (re-exported) |

## License

MIT
