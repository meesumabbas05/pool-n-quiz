import js from '@eslint/js'
import tseslint from 'typescript-eslint'
import prettier from 'eslint-config-prettier'

export default tseslint.config(
  {
    ignores: [
      'acceptance/**',
      '**/dist/**',
      '**/deploy/**',
      '**/node_modules/**',
      '.firebase/**',
      'coverage/**',
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  prettier,
  {
    // load/: Node script (seed.mjs) and k6 script (runs in k6's own runtime, not Node)
    files: ['load/**/*.{js,mjs}', 'scripts/**/*.mjs'],
    languageOptions: {
      globals: {
        process: 'readonly',
        console: 'readonly',
        fetch: 'readonly',
        Buffer: 'readonly',
        setTimeout: 'readonly',
        WebSocket: 'readonly',
        document: 'readonly',
        getComputedStyle: 'readonly',
        URL: 'readonly',
        __ENV: 'readonly',
        __VU: 'readonly',
        __ITER: 'readonly',
      },
    },
  },
  {
    rules: {
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_' }],
    },
  },
)
