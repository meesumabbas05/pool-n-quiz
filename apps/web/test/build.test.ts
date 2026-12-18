import { spawnSync } from 'node:child_process'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { afterAll, describe, expect, it } from 'vitest'
import { firstLoadFiles } from '../scripts/budget.mjs'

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

/** Chunks that hold the admin screens (they contain admin-only UI text). */
function adminChunks0(all: string[], assets: string): string[] {
  return all.filter((f) => readFileSync(join(assets, f), 'utf8').includes('Open windows'))
}

/** Static import graph of the page's entry script: what a candidate downloads up front. */
function entryGraph(out: string): string[] {
  const html = readFileSync(join(out, 'index.html'), 'utf8')
  const entry = /<script[^>]+src="\/assets\/([^"]+)"/.exec(html)![1]!
  const seen = new Set<string>()
  const visit = (file: string) => {
    if (seen.has(file)) return
    seen.add(file)
    const src = readFileSync(join(out, 'assets', file), 'utf8')
    // static imports only: `import ... from"./x.js"` and `import"./x.js"`; dynamic import("./x") is not matched
    for (const m of src.matchAll(/(?:\bfrom|\bimport)\s*"\.\/([^"]+\.js)"/g)) visit(m[1]!)
  }
  visit(entry)
  return [...seen]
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
  return { status: r.status, output: r.stdout + r.stderr, js: js.join('\n'), out }
}

afterAll(() => outDirs.forEach((d) => rmSync(d, { recursive: true, force: true })))

describe('web build modes', () => {
  it('keeps SheetJS and the import wizard out of the first-load bundle (candidate page)', () => {
    const r = build('emulator', {})
    expect(r.status).toBe(0)
    const assets = join(r.out, 'assets')
    const all = readdirSync(assets)
    const sheetjs = all.filter((f) => readFileSync(join(assets, f), 'utf8').includes('!merges'))
    expect(sheetjs).toHaveLength(1)
    const graph = entryGraph(r.out)
    expect(graph.length).toBeGreaterThan(0)
    // the entry chunk and everything it imports statically carry no SheetJS, no admin code
    for (const f of graph) {
      const src = readFileSync(join(assets, f), 'utf8')
      expect(src).not.toContain('!merges')
      expect(src).not.toContain('Import questions')
      expect(src).not.toContain('firebase')
    }
    expect(graph).not.toContain(sheetjs[0])
    // the QR library lives in a chunk of its own that only the admin link page fetches
    const qrLib = all.filter((f) =>
      readFileSync(join(assets, f), 'utf8').includes('cannot contain this amount of data'),
    )
    expect(qrLib).toHaveLength(1)
    expect(graph).not.toContain(qrLib[0])
    expect(adminChunks0(all, assets).length).toBeGreaterThan(0)
    for (const f of adminChunks0(all, assets)) {
      expect(readFileSync(join(assets, f), 'utf8')).not.toContain(
        'cannot contain this amount of data',
      )
    }
    // and the admin chunk reaches SheetJS only through a dynamic import
    const adminChunks = all.filter((f) =>
      readFileSync(join(assets, f), 'utf8').includes('Import questions'),
    )
    expect(adminChunks.length).toBeGreaterThan(0)
    for (const f of adminChunks) {
      expect(readFileSync(join(assets, f), 'utf8')).not.toContain('!merges')
    }
  }, 60000)

  it('the candidate first load (/q/:slug) has no admin, Firestore, Auth, SheetJS or QR code', () => {
    const r = build('emulator', {})
    expect(r.status).toBe(0)
    const manifest = JSON.parse(readFileSync(join(r.out, '.vite', 'manifest.json'), 'utf8'))
    const files = firstLoadFiles(manifest).filter((f) => f.endsWith('.js'))
    expect(files.length).toBeGreaterThan(1)
    const text = files.map((f) => readFileSync(join(r.out, f), 'utf8')).join('\n')
    // firebase/app + firebase/functions are there (the callables), nothing else of the SDK
    expect(text).toContain('functions/')
    for (const marker of ['Firestore', 'auth/', 'Open windows', 'Import questions', '!merges']) {
      expect(text, marker).not.toContain(marker)
    }
    expect(text).not.toContain('cannot contain this amount of data')
  }, 60000)

  it('emulator mode builds with no env and talks to the emulators', () => {
    const r = build('emulator', {})
    expect(r.status).toBe(0)
    expect(r.js).toMatch(/127\.0\.0\.1/)
    expect(r.js).toMatch(/demo-quiz/)
  }, 60000)

  it('production mode fails without the Firebase config', () => {
    // an empty env folder: the owner's git-ignored apps/web/.env.local must not leak in
    const emptyEnvDir = mkdtempSync(join(tmpdir(), 'quiz-web-env-'))
    outDirs.push(emptyEnvDir)
    const r = build(null, { QUIZ_WEB_ENV_DIR: emptyEnvDir })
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
