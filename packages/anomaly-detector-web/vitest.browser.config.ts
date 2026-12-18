import { defineConfig } from 'vitest/config'
import { playwright } from '@vitest/browser-playwright'
import { fileURLToPath } from 'node:url'
import { dirname, resolve } from 'node:path'

const packageDir = dirname(fileURLToPath(import.meta.url))

export default defineConfig({
  test: {
    include: ['test/browser/**/*.browser.test.ts'],
    browser: {
      enabled: true,
      instances: [{ browser: 'chromium' }],
      provider: playwright(),
      headless: true,
    },
  },
  server: {
    fs: { allow: [resolve(packageDir, '../..')] },
  },
})
