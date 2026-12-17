export type ManifestChunk = {
  file: string
  isEntry?: boolean
  isDynamicEntry?: boolean
  imports?: string[]
  dynamicImports?: string[]
  css?: string[]
}
export type Manifest = Record<string, ManifestChunk>
export const BUDGET: { raw: number; gzip: number }
export const CANDIDATE_KEY: string
/** Output-relative paths of everything a browser fetches on first load of /q/:slug. */
export function firstLoadFiles(manifest: Manifest): string[]
export function checkBudget(size: { raw: number; gzip: number }): {
  ok: boolean
  problems: string[]
}
