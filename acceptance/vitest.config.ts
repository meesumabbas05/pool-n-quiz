import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';
// Placeholder web config so production builds run inside tests (the app refuses to build without it).
process.env.VITE_FIREBASE_API_KEY ??= 'acceptance';
process.env.VITE_FIREBASE_AUTH_DOMAIN ??= 'demo-quiz.firebaseapp.com';
process.env.VITE_FIREBASE_PROJECT_ID ??= 'demo-quiz';
process.env.VITE_FIREBASE_APP_ID ??= 'acceptance';


// Tests run against the app's source (no build needed).
// QUIZ_SHARED_ENTRY can override the target (used only to self-check these tests).
const sharedEntry =
  process.env.QUIZ_SHARED_ENTRY ??
  fileURLToPath(new URL('../packages/shared/src/index.ts', import.meta.url));

export default defineConfig({
  resolve: {
    alias: {
      '@quiz/shared': sharedEntry,
    },
  },
  test: {
    include: ['tests/**/*.test.ts'],
    // Emulator-backed suites share one emulator: run files one at a time.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});
