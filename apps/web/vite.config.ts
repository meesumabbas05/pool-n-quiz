import { defineConfig } from 'vitest/config'
import { defaultClientConditions, loadEnv } from 'vite'
import preact from '@preact/preset-vite'
import { missingFirebaseEnv } from './src/admin/firebase-env.js'

// "source" export condition: resolve @quiz/shared from src (dev, build and tests).
// Env files live in apps/web (.env.development, .env.emulator, your own .env / .env.local).
export default defineConfig(({ command, mode }) => {
  if (command === 'build' && mode !== 'emulator') {
    const missing = missingFirebaseEnv(loadEnv(mode, process.cwd(), 'VITE_'))
    if (missing.length > 0) {
      throw new Error(
        `Production build needs the Firebase web config: set ${missing.join(', ')} (see .env.example).`,
      )
    }
  }
  return {
    plugins: [preact()],
    // dist/.vite/manifest.json: scripts/check-budget.mjs computes the candidate first-load size from it.
    build: { manifest: true },
    resolve: { conditions: [...defaultClientConditions, 'source'] },
    ssr: { resolve: { conditions: ['source'] } },
    test: {
      include: ['test/**/*.test.{ts,tsx}', 'src/**/*.test.{ts,tsx}'],
      environment: 'jsdom',
      setupFiles: ['test/setup.ts'],
      // Bundle testing-library through Vite so it shares the one preact instance with the app.
      server: { deps: { inline: [/@testing-library\/preact/] } },
    },
  }
})
