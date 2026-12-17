// Stage F §F0: input limits shared by the admin control and grading callables.
// Odd JSON must never reach Firestore as an unusable path (that would surface as `internal`).
import { fail, type FieldError } from './errors.js'

const MAX_ID = 200
export const MAX_TEXT = 500

/** A string of 1..200 characters that Firestore accepts as a document id. */
export function isDocId(v: unknown): v is string {
  return (
    typeof v === 'string' &&
    v.length >= 1 &&
    v.length <= MAX_ID &&
    !v.includes('/') &&
    v !== '.' &&
    v !== '..' &&
    !/^__.*__$/.test(v)
  )
}

/** quizId from callable data; anything unusable is reported as quiz_not_found. */
export function requireQuizId(data: Record<string, unknown>): string {
  const id = data.quizId
  if (!isDocId(id)) throw fail('not-found', 'quiz_not_found', 'Quiz not found')
  return id
}

/** The attempt id if it is a usable id of this quiz (`<quizId>.<rest>`), else null. */
export function attemptIdFor(quizId: string, raw: unknown): string | null {
  if (!isDocId(raw) || !raw.startsWith(`${quizId}.`) || raw.length === quizId.length + 1) {
    return null
  }
  return raw
}

/** Trimmed text for a value already known to be a string. */
export const textValue = (s: string): string => s.trim()

/**
 * An optional free-text field (`note`, `reason`): trimmed, undefined when absent or null.
 * A non-string adds `type_invalid`, text over 500 characters adds `tooLongCode`.
 */
export function readText(
  data: Record<string, unknown>,
  field: string,
  tooLongCode: string,
  errors: FieldError[],
): string | undefined {
  const raw = data[field]
  if (raw === undefined || raw === null) return undefined
  if (typeof raw !== 'string') {
    errors.push({ field, code: 'type_invalid' })
    return undefined
  }
  const text = textValue(raw)
  if (text.length > MAX_TEXT) {
    errors.push({ field, code: tooLongCode })
    return undefined
  }
  return text
}

/** A required boolean; anything else adds `type_invalid`. */
export function readBoolean(
  data: Record<string, unknown>,
  field: string,
  errors: FieldError[],
): boolean | undefined {
  const raw = data[field]
  if (typeof raw === 'boolean') return raw
  errors.push({ field, code: 'type_invalid' })
  return undefined
}
