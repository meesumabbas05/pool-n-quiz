import { defineConfig } from 'vitest/config'
import { defaultClientConditions, loadEnv } from 'vite'
import preact from '@preact/preset-vite'
import { missingFirebaseEnv } from './src/admin/firebase-env.js'

// "source" export condition: resolve @quiz/shared from src (dev, build and tests).
// envDir: the repo-root .env files (see .env.example) configure the web app too.
export default defineConfig(({ command, mode }) => {
  if (command === 'build') {
    const missing = missingFirebaseEnv(loadEnv(mode, '../..', 'VITE_'))
    if (missing.length > 0) {
      throw new Error(
        `Production build needs the Firebase web config: set ${missing.join(', ')} (see .env.example).`,
      )
    }
  }
  return {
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
  }
})
