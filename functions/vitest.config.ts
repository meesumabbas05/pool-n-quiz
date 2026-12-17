import { defineConfig } from 'vitest/config'

// Unit tests: pure helpers and the bundle check. Integration tests (which need the
// emulators) use vitest.integration.config.ts via `pnpm test:integration`.
// "source" export condition: resolve @quiz/shared from src, no prior build needed.
export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: { include: ['test/unit/**/*.test.ts', 'src/**/*.test.ts'] },
})
