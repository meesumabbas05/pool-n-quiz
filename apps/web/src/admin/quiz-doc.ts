import type { AgeLimit, QuizConfig } from '@quiz/shared'

/** A quizzes/{id} document as the admin screens use it. */
export type QuizRow = {
  id: string
  config: QuizConfig
  archived: boolean
  locked: boolean
  createdAtMs: number
  /** Creator uid and (display only) email; a quiz is "shared with" the user when ownerUid differs. */
  ownerUid: string
  ownerEmail: string
  /** Co-admins in the order they were added (empty for quizzes made before co-admins). */
  admins: QuizAdmin[]
}

/** `verified` is display only (coAdmins[uid].verified): false means still waiting for the password link. */
export type QuizAdmin = { uid: string; email: string; verified: boolean }

type TimestampLike = { toMillis(): number } | null | undefined

/** Converts raw Firestore document data (Timestamps and all) into a QuizRow. */
export function toQuizRow(id: string, data: Record<string, unknown>): QuizRow {
  const ts = (v: unknown) => (v as TimestampLike)?.toMillis?.() ?? 0
  const config: QuizConfig = {
    title: data.title as string,
    slug: data.slug as string,
    durationSec: data.durationSec as number,
    questionsPerAttempt: data.questionsPerAttempt as number,
    categories: data.categories as QuizConfig['categories'],
    languages: data.languages as QuizConfig['languages'],
    marksPerQuestion: data.marksPerQuestion as number,
    negativeMarking: data.negativeMarking as QuizConfig['negativeMarking'],
    rules: data.rules as QuizConfig['rules'],
    display: {
      ...(data.display as QuizConfig['display']),
      tabWarningText: (data.display as QuizConfig['display'])?.tabWarningText ?? {},
    },
    // A quiz from before Stage I has no field at all; it is kept as it is.
    ...(data.ageLimit === undefined ? {} : { ageLimit: ageLimitOf(data.ageLimit) }),
  }
  return {
    id,
    config,
    archived: data.archived === true,
    locked: data.lockedAt != null,
    createdAtMs: ts(data.createdAt),
    ownerUid: typeof data.ownerUid === 'string' ? data.ownerUid : '',
    ownerEmail: typeof data.ownerEmail === 'string' ? data.ownerEmail : '',
    admins: adminsOf(data),
  }
}

/** The stored age limit; a quiz from before Stage I has none (null). */
function ageLimitOf(v: unknown): AgeLimit | null {
  if (typeof v !== 'object' || v === null || Array.isArray(v)) return null
  const o = v as Record<string, unknown>
  const age = (x: unknown) => (typeof x === 'number' ? x : null)
  return {
    minAge: age(o.minAge),
    maxAge: age(o.maxAge),
    asOf: typeof o.asOf === 'string' ? o.asOf : null,
  }
}

function adminsOf(data: Record<string, unknown>): QuizAdmin[] {
  const uids = Array.isArray(data.adminUids) ? (data.adminUids as unknown[]) : []
  const info = (
    typeof data.coAdmins === 'object' && data.coAdmins !== null ? data.coAdmins : {}
  ) as Record<string, { email?: unknown; verified?: unknown } | undefined>
  return uids
    .filter((u): u is string => typeof u === 'string')
    .map((uid) => ({
      uid,
      email: typeof info[uid]?.email === 'string' ? (info[uid]!.email as string) : '',
      verified: info[uid]?.verified !== false,
    }))
}

/** Rows of several queries merged without duplicates (by id), newest first. */
export function mergeQuizRows(...lists: QuizRow[][]): QuizRow[] {
  const byId = new Map<string, QuizRow>()
  for (const list of lists) for (const r of list) byId.set(r.id, r)
  return [...byId.values()].sort((a, b) => b.createdAtMs - a.createdAtMs)
}
