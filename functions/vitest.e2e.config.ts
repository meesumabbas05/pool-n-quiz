import { defineConfig } from 'vitest/config'

// Full-quiz end-to-end run against the Auth, Firestore and Functions emulators
// (see package.json test:e2e). Callables only, plus owner reads through the rules.
export default defineConfig({
  resolve: { conditions: ['source'] },
  ssr: { resolve: { conditions: ['source'] } },
  test: {
    include: ['test/e2e/**/*.test.ts'],
    testTimeout: 120000,
    hookTimeout: 30000,
    fileParallelism: false,
  },
})
