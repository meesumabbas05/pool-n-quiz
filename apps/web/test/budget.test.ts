import { describe, expect, it } from 'vitest'
import { checkBudget, firstLoadFiles, BUDGET, type Manifest } from '../scripts/budget.mjs'

const manifest: Manifest = {
  'index.html': {
    file: 'assets/index.js',
    isEntry: true,
    css: ['assets/index.css'],
    dynamicImports: ['src/admin/AdminApp.tsx', 'src/candidate/CandidateApp.tsx'],
  },
  '_shared.js': { file: 'assets/shared.js' },
  'src/candidate/CandidateApp.tsx': {
    file: 'assets/Candidate.js',
    isDynamicEntry: true,
    imports: ['index.html', '_shared.js'],
    css: ['assets/Candidate.css'],
  },
  'src/admin/AdminApp.tsx': {
    file: 'assets/Admin.js',
    isDynamicEntry: true,
    imports: ['index.html', '_shared.js', '_admin-only.js'],
    dynamicImports: ['xlsx'],
  },
  '_admin-only.js': { file: 'assets/adminonly.js' },
  xlsx: { file: 'assets/xlsx.js' },
}

describe('first-load file set for /q/:slug (E1)', () => {
  it('is the html, the entry, the candidate chunk and their static imports and css, each once', () => {
    expect(firstLoadFiles(manifest).sort()).toEqual(
      [
        'index.html',
        'assets/index.js',
        'assets/index.css',
        'assets/Candidate.js',
        'assets/Candidate.css',
        'assets/shared.js',
      ].sort(),
    )
  })

  it('never includes admin chunks or on-demand imports', () => {
    const files = firstLoadFiles(manifest).join(' ')
    expect(files).not.toMatch(/Admin|adminonly|xlsx/)
  })

  it('fails loudly when the candidate chunk is missing from the manifest', () => {
    expect(() => firstLoadFiles({ 'index.html': manifest['index.html']! })).toThrow(/CandidateApp/)
  })
})

describe('checkBudget', () => {
  const size = (raw: number, gzip: number) => ({ raw, gzip })
  it('passes within 300 KB raw and 120 KB gzipped', () => {
    expect(BUDGET).toEqual({ raw: 300 * 1024, gzip: 120 * 1024 })
    expect(checkBudget(size(300 * 1024, 120 * 1024)).ok).toBe(true)
  })
  it('fails over either limit and says which', () => {
    const r = checkBudget(size(300 * 1024 + 1, 1))
    expect(r.ok).toBe(false)
    expect(r.problems.join()).toMatch(/raw/)
    expect(checkBudget(size(1, 120 * 1024 + 1)).problems.join()).toMatch(/gzip/)
  })
})
