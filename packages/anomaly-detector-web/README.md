# @agentix-e/anomaly-detector-web

> Browser entry for anomaly-detector — adds TimesFM foundation-model forecasting via ONNX Runtime Web. TimesFM is opt-in — install `@agentix-e/timesfm-web` separately.

[![npm](https://img.shields.io/npm/v/@agentix-e/anomaly-detector-web?color=orange)](https://www.npmjs.com/package/@agentix-e/anomaly-detector-web)
[![CI](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml/badge.svg)](https://github.com/AgentiX-E/anomaly-detector/actions/workflows/ci.yml)
[![Coverage](https://img.shields.io/badge/coverage-report-blue)](https://agentix-e.github.io/anomaly-detector/coverage/)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](https://github.com/AgentiX-E/anomaly-detector/blob/master/LICENSE)

## Overview

`@agentix-e/anomaly-detector-web` is the browser platform entry for the
anomaly-detector ecosystem. It re-exports `createDetector` and all public
core types and adds optional TimesFM Web support — Google Research's
foundation model running directly in the browser via ONNX Runtime Web
(WebAssembly + WebGL/WebGPU).

TimesFM is **opt-in**: `createWebDetector()` without a TimesFM forecaster
uses the browser anofox-forecast WASM backend. When `forecaster.type` is
`'timesfm'`, the adapter is wired through `forecaster.adapter` and lazily
loads `@agentix-e/timesfm-web` on the first forecast; if the package or a
`modelPath`/`modelUrl` is missing, the call rejects with installation
instructions rather than silently changing the forecasting backend. The
adapter uses variable-based `import()` to prevent bundler static analysis
and avoid tree-shaking failures.

## Installation

```bash
npm install @agentix-e/anomaly-detector-web
```

For TimesFM Web support, install the optional dependency:

```bash
npm install @agentix-e/timesfm-web onnxruntime-web
```

`onnxruntime-web` is a peer dependency of `@agentix-e/timesfm-web`.

### Browser bundling note (Vite)

The default browser anofox-forecast backend loads its WASM binary relative to
the module URL. When using Vite, exclude the package from dependency
pre-bundling so the binary is served from `node_modules`:

```ts
export default defineConfig({
  optimizeDeps: {
    exclude: ['@sipemu/anofox-forecast'],
  },
})
```

Without this, initialization fails with a `WebAssembly.compile` HTTP error and
the adapter reports an actionable message pointing at the missing
`optimizeDeps.exclude` entry. The TimesFM path does not need this setting.

## Quick Start

### Basic Usage (anofox-forecast via WASM — no extra deps)

```ts
import { createWebDetector } from '@agentix-e/anomaly-detector-web'

const detector = createWebDetector()

const now = Date.now()
const history = [
  { value: 50, timestamp: now - 120_000 },
  { value: 51, timestamp: now - 60_000 },
]
const result = await detector.analyze({ value: 95, timestamp: now }, history)

console.log(result.jointConfidence)
```

### With TimesFM Web (opt-in)

```bash
npm install @agentix-e/timesfm-web onnxruntime-web
```

```ts
import {
  createWebDetector,
  type TimesfmWebConfig
} from '@agentix-e/anomaly-detector-web'

const timesfmConfig: TimesfmWebConfig = {
  modelPath: 'https://cdn.example.com/timesfm-2.5-200m.onnx', // or modelUrl alias
  model: 'timesfm-2.5-200m', // default
  contextWindow: 1024,        // default
  horizon: 64,                // default compiled horizon
  executionProvider: 'wasm',  // 'webgpu' (default) | 'wasm' | 'webgl'
}

const detector = createWebDetector({
  forecaster: {
    type: 'timesfm',
    timesfm: timesfmConfig,
  },
})

const result = await detector.analyze(current, history)
```

If TimesFM Web is requested but `@agentix-e/timesfm-web` is not installed (or
no model path/URL is configured), `forecast()` and `analyze()` reject with a
descriptive error that includes the install command. To use the default
backend instead, omit `forecaster.type: 'timesfm'` or call
`createWebDetector()` with no TimesFM configuration.

### Direct TimesFM Adapter Usage

```ts
import { TimesfmWebAdapter } from '@agentix-e/anomaly-detector-web'
import { createDetector } from '@agentix-e/anomaly-detector-web'

const adapter = new TimesfmWebAdapter({
  modelPath: 'https://cdn.example.com/timesfm-2.5-200m.onnx',
  executionProvider: 'wasm',
})

const detector = createDetector({
  forecaster: { type: 'custom', adapter },
})
```

## API Documentation

📚 **`createDetector` and all public core types are re-exported from `@agentix-e/anomaly-detector-core`**.
Classes such as `TrcfDetector` and the calibrators live in the core package's
subpath entry points. See the [core README](../anomaly-detector-core/README.md)
for the full API reference.

### Key Exports

| Export | Kind | Description |
|--------|------|-------------|
| `createWebDetector(config?)` | function | Creates a detector with TimesFM Web support (opt-in, graceful fallback) |
| `TimesfmWebAdapter` | class | Browser TimesFM adapter — wraps `@agentix-e/timesfm-web` via onnxruntime-web |
| `TimesfmWebConfig` | type | Configuration for TimesFM Web (`modelPath`/`modelUrl`, `executionProvider`, `contextWindow`, `horizon`, DI seams) |
| `createDetector` | function | Re-exported from core — zero-config shortcut |
| `IAnomalyDetector` | interface | Detector interface (re-exported) |
| `DetectorConfig` | type | Full configuration type (re-exported) |

## License

MIT
