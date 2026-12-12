import { resolve } from 'node:path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  resolve: { alias: { '@shared': resolve('src/shared') } },
  test: {
    include: ['tests/**/*.test.ts'],
    testTimeout: 30_000,
    hookTimeout: 30_000,
    // The unit tests cover the main process, the shared code and the syntax colours. The screens and the preload script are covered by
    // the end-to-end tests, which do not feed this report, so they stay out of it.
    coverage: {
      provider: 'v8',
      include: ['src/main/**/*.ts', 'src/shared/**/*.ts', 'src/renderer/highlight/**/*.ts'],
      exclude: ['src/**/*.d.ts'],
      reporter: ['text-summary', 'json-summary', 'lcov'],
      // A few points under the measure of 2026-12-12 (lines 74.6, statements 73.5, functions 70.5, branches 69.3), so a real drop fails and noise does not.
      thresholds: { lines: 70, statements: 70, functions: 65, branches: 65 }
    }
  }
})
