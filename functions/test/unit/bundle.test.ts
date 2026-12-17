import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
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
  }, 30000)
})
