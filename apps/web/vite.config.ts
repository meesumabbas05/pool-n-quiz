import { defineConfig } from 'vitest/config'
import { defaultClientConditions } from 'vite'
import preact from '@preact/preset-vite'

// "source" export condition: resolve @quiz/shared from src (dev, build and tests).
// envDir: the repo-root .env (see .env.example) configures the web app too.
export default defineConfig({
  plugins: [preact()],
  envDir: '../..',
  resolve: { conditions: [...defaultClientConditions, 'source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: {
    include: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
    environment: 'jsdom',
    setupFiles: ['test/setup.ts'],
    // Bundle testing-library through Vite so it shares the one preact instance with the app.
    server: { deps: { inline: [/@testing-library\/preact/] } },
  },
})
