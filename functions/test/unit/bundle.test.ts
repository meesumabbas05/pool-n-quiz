import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')

describe('deployable bundle', () => {
  it('inlines @quiz/shared and ships a package.json npm can install', () => {
    execFileSync('node', ['build.mjs'], { cwd: root })
    const bundle = readFileSync(join(root, 'deploy/index.js'), 'utf8')
    expect(bundle).not.toMatch(/from\s+["']@quiz\/shared/)
    expect(bundle).toContain('function validateQuizConfig')
    expect(bundle).toMatch(/from\s+["']firebase-functions\/v2\/https["']/)
    // D6: the time-out helper is exported by name from the entry point (so tests can call it)
    expect(bundle).toMatch(/export\s*\{[^}]*\bexpireOverdueAttempts\b[^}]*\}/)
    expect(bundle).toContain('function expireOverdueAttempts')

    const pkg = JSON.parse(readFileSync(join(root, 'deploy/package.json'), 'utf8'))
    expect(pkg.main).toBe('index.js')
    const specs = JSON.stringify({ ...pkg.dependencies, ...pkg.devDependencies })
    expect(specs).not.toContain('workspace:')
    expect(specs).not.toContain('@quiz/')
    expect(pkg.dependencies).toHaveProperty('firebase-functions')
    // G4: the export function is in the bundle and its client is a declared runtime dependency
    expect(bundle).toContain('dailyFirestoreExport')
    expect(bundle).toMatch(/from\s+["']@google-cloud\/firestore["']/)
    // ...and Node ESM can really resolve the client the bundle imports (named `v1` is not exported)
    execFileSync(
      'node',
      [
        '--input-type=module',
        '-e',
        "import f from '@google-cloud/firestore'; if (typeof f.v1.FirestoreAdminClient !== 'function') process.exit(1)",
      ],
      { cwd: root },
    )
    expect(pkg.dependencies).toHaveProperty('@google-cloud/firestore')
  }, 30000)

  it('copies functions/.env* files next to the bundle, but not .env.example', () => {
    const envFile = join(root, '.env.build-test')
    const example = join(root, '.env.example')
    writeFileSync(envFile, 'CANDIDATE_MAX_INSTANCES=7\n')
    const hadExample = existsSync(example)
    if (!hadExample) writeFileSync(example, 'IGNORED=1\n')
    try {
      execFileSync('node', ['build.mjs'], { cwd: root })
      expect(readFileSync(join(root, 'deploy/.env.build-test'), 'utf8')).toBe(
        'CANDIDATE_MAX_INSTANCES=7\n',
      )
      expect(existsSync(join(root, 'deploy/.env.example'))).toBe(false)
    } finally {
      rmSync(envFile)
      if (!hadExample) rmSync(example)
      execFileSync('node', ['build.mjs'], { cwd: root })
    }
  }, 30000)
})
