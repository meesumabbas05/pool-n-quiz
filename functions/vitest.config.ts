import { defineConfig } from 'vitest/config'

// "source" export condition: resolve @quiz/shared from src, no prior build needed.
export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: { include: ['test/**/*.test.ts', 'src/**/*.test.ts'] },
})
