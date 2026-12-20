// Stage I (I4): submission IDs and the Asia/Karachi calendar date.
import { randomInt } from 'node:crypto'
import { SUBMISSION_ID_ALPHABET } from '@quiz/shared'

/** A fresh submission ID `XXXX-XXXX` from the 31-character alphabet (crypto.randomInt, never Math.random). */
export function newSubmissionId(): string {
  let s = ''
  for (let i = 0; i < 8; i++) {
    s += SUBMISSION_ID_ALPHABET[randomInt(0, SUBMISSION_ID_ALPHABET.length)]
    if (i === 3) s += '-'
  }
  return s
}

/** The ID stored on an attempt, or null for attempts created before Stage I. */
export function submissionIdOf(a: { submissionId?: unknown }): string | null {
  return typeof a.submissionId === 'string' && a.submissionId !== '' ? a.submissionId : null
}

/** Today's calendar date in Asia/Karachi (UTC+5, no daylight saving) as 'YYYY-MM-DD'. */
export function todayInKarachi(nowMs: number): string {
  return new Date(nowMs + 5 * 3_600_000).toISOString().slice(0, 10)
}
