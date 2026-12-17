import { defineConfig } from 'vitest/config'
import { defaultClientConditions } from 'vite'
import preact from '@preact/preset-vite'

// "source" export condition: resolve @quiz/shared from src (dev, build and tests).
export default defineConfig({
  plugins: [preact()],
  resolve: { conditions: [...defaultClientConditions, 'source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: { include: ['test/**/*.test.ts', 'src/**/*.test.ts'] },
})
