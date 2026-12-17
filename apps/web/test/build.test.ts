import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const outDirs: string[] = []
const EMULATOR_STRINGS = /127\.0\.0\.1|demo-quiz|demo-key|connectAuthEmulator|USE_EMULATORS/

const baseEnv = Object.fromEntries(
  Object.entries(process.env).filter(
    ([k]) => !k.startsWith('VITE_') && !k.startsWith('VITEST') && k !== 'NODE_ENV' && k !== 'MODE',
  ),
)
const fakeEnv = {
  VITE_FIREBASE_API_KEY: 'k',
  VITE_FIREBASE_AUTH_DOMAIN: 'x.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'prod-p',
  VITE_FIREBASE_APP_ID: 'app',
}

function build(mode: string | null, env: Record<string, string>) {
  const out = mkdtempSync(join(tmpdir(), 'quiz-web-'))
  outDirs.push(out)
  const args = [
    'vite',
    'build',
    '--outDir',
    out,
    '--emptyOutDir',
    ...(mode ? ['--mode', mode] : []),
  ]
  const r = spawnSync('npx', args, { cwd: root, env: { ...baseEnv, ...env }, encoding: 'utf8' })
  const assets = join(out, 'assets')
  const js =
    r.status === 0 ? readdirSync(assets).map((f) => readFileSync(join(assets, f), 'utf8')) : []
  return { status: r.status, output: r.stdout + r.stderr, js: js.join('\n') }
}

afterAll(() => outDirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

describe('web build modes', () => {
  it('emulator mode builds with no env and talks to the emulators', () => {
    const r = build('emulator', {})
    expect(r.status).toBe(0)
    expect(r.js).toMatch(/127\.0\.0\.1/)
    expect(r.js).toMatch(/demo-quiz/)
  }, 60000)

  it('production mode fails without the Firebase config', () => {
    const r = build(null, {})
    expect(r.status).not.toBe(0)
    expect(r.output).toMatch(/VITE_FIREBASE_API_KEY/)
  }, 60000)

  it('production mode succeeds with the config and contains no emulator or demo strings', () => {
    const r = build(null, fakeEnv)
    expect(r.status).toBe(0)
    expect(r.js).toContain('prod-p')
    expect(r.js).not.toMatch(EMULATOR_STRINGS)
  }, 60000)

  it('production mode ignores VITE_USE_EMULATORS=true', () => {
    const r = build(null, { ...fakeEnv, VITE_USE_EMULATORS: 'true' })
    expect(r.status).toBe(0)
    expect(r.js).not.toMatch(EMULATOR_STRINGS)
  }, 60000)
})
