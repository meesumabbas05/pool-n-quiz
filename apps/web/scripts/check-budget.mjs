/* global console, process */
// `pnpm --filter @quiz/web check:budget`: builds the web app into a temporary directory, computes the
// first-load asset set of /q/:slug from the Vite manifest, prints the sizes and exits 1 over budget.
import { spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { BUDGET, checkBudget, firstLoadFiles } from './budget.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = mkdtempSync(join(tmpdir(), 'quiz-budget-'))
try {
  // The default emulator-mode build needs no secrets; emulator code is tree-shaken from the real build only,
  // so this slightly over-counts compared with a deploy build, which is the safe direction.
  const r = spawnSync(
    'npx',
    ['vite', 'build', '--mode', 'emulator', '--outDir', out, '--emptyOutDir'],
    { cwd: root, encoding: 'utf8' },
  )
  if (r.status !== 0) {
    console.error(r.stdout + r.stderr)
    process.exit(1)
  }
  const manifest = JSON.parse(readFileSync(join(out, '.vite', 'manifest.json'), 'utf8'))
  const files = firstLoadFiles(manifest)
  let raw = 0
  let gzip = 0
  console.log('First load of /q/:slug (HTML, JS, CSS; the Urdu font is loaded separately):')
  for (const f of files) {
    const buf = readFileSync(join(out, f))
    const gz = gzipSync(buf).length
    raw += buf.length
    gzip += gz
    console.log(
      `  ${f.padEnd(44)} ${String(buf.length).padStart(8)} B raw ${String(gz).padStart(8)} B gzip`,
    )
  }
  const kb = (n) => (n / 1024).toFixed(1)
  console.log(
    `Total: ${kb(raw)} KB raw (budget ${kb(BUDGET.raw)}), ${kb(gzip)} KB gzip (budget ${kb(BUDGET.gzip)})`,
  )
  const result = checkBudget({ raw, gzip })
  if (!result.ok) {
    console.error(`Over budget: ${result.problems.join('; ')}`)
    process.exit(1)
  }
  console.log('Within budget.')
} finally {
  rmSync(out, { recursive: true, force: true })
}
