import type { Credentials, Lang } from './types.js'

const LANGS: readonly string[] = ['ur', 'en', 'ro']

type StorageLike = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

/** The stored attempt: its credentials and, when known, the submission ID shown on the finish page. */
export type StoredAttempt = Credentials & { submissionId?: string }

export type AttemptStore = {
  loadAttempt(): StoredAttempt | null
  saveAttempt(c: StoredAttempt): void
  clearAttempt(): void
  loadLang(): Lang | null
  saveLang(l: Lang): void
}

/** `quiz-attempt:{slug}` and `quiz-lang:{slug}` in localStorage; never throws (private mode, quota). */
export function createAttemptStore(slug: string, storage: StorageLike): AttemptStore {
  const attemptKey = `quiz-attempt:${slug}`
  const langKey = `quiz-lang:${slug}`
  const safe = <T>(fn: () => T, fallback: T): T => {
    try {
      return fn()
    } catch {
      return fallback
    }
  }
  return {
    loadAttempt: () =>
      safe(() => {
        const raw = storage.getItem(attemptKey)
        if (!raw) return null
        const v = JSON.parse(raw) as Partial<StoredAttempt> | null
        if (typeof v?.attemptId !== 'string' || typeof v.attemptToken !== 'string') return null
        return {
          attemptId: v.attemptId,
          attemptToken: v.attemptToken,
          ...(typeof v.submissionId === 'string' && v.submissionId !== ''
            ? { submissionId: v.submissionId }
            : {}),
        }
      }, null),
    saveAttempt: (c) => safe(() => storage.setItem(attemptKey, JSON.stringify(c)), undefined),
    clearAttempt: () => safe(() => storage.removeItem(attemptKey), undefined),
    loadLang: () =>
      safe(() => {
        const v = storage.getItem(langKey)
        return LANGS.includes(v ?? '') ? (v as Lang) : null
      }, null),
    saveLang: (l) => safe(() => storage.setItem(langKey, l), undefined),
  }
}
