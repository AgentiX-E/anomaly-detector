import { defineConfig } from 'tsup'

export default defineConfig({
  entry: {
    index: 'src/index.ts',
    'detect/index': 'src/detect/index.ts',
    'forecast/index': 'src/forecast/index.ts',
    'calibrate/index': 'src/calibrate/index.ts',
    'utils/index': 'src/utils/index.ts',
    'visualize/index': 'src/visualize/index.ts',
  },
  format: ['esm', 'cjs'],
  dts: true,
  clean: true,
  splitting: true,
  shims: true,
  sourcemap: false,
  outExtension({ format }) {
    return { js: format === 'esm' ? '.js' : '.cjs' }
  },
})
