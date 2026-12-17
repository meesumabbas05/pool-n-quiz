// Pure helpers for the candidate bundle budget (Stage E, E1). Used by check-budget.mjs and its test.
export const BUDGET = { raw: 300 * 1024, gzip: 120 * 1024 }

export const CANDIDATE_KEY = 'src/candidate/CandidateApp.tsx'
const ENTRY_KEY = 'index.html'

/**
 * What the browser downloads on first load of /q/:slug: index.html, the entry chunk and the candidate
 * route chunk with their static imports and CSS. Dynamic imports (admin, SheetJS, QR) are not followed.
 * The Urdu font is not a build asset (public/fonts), so it never shows up here.
 */
export function firstLoadFiles(manifest) {
  if (!manifest[ENTRY_KEY]) throw new Error(`manifest has no ${ENTRY_KEY} entry`)
  if (!manifest[CANDIDATE_KEY]) throw new Error(`manifest has no ${CANDIDATE_KEY} chunk`)
  const files = new Set(['index.html'])
  const seen = new Set()
  const visit = (key) => {
    if (seen.has(key)) return
    seen.add(key)
    const chunk = manifest[key]
    if (!chunk) throw new Error(`manifest references missing chunk ${key}`)
    files.add(chunk.file)
    for (const css of chunk.css ?? []) files.add(css)
    for (const imp of chunk.imports ?? []) visit(imp)
  }
  visit(ENTRY_KEY)
  visit(CANDIDATE_KEY)
  return [...files]
}

export function checkBudget(size) {
  const problems = []
  if (size.raw > BUDGET.raw) problems.push(`raw ${size.raw} B is over the ${BUDGET.raw} B budget`)
  if (size.gzip > BUDGET.gzip) {
    problems.push(`gzip ${size.gzip} B is over the ${BUDGET.gzip} B budget`)
  }
  return { ok: problems.length === 0, problems }
}
