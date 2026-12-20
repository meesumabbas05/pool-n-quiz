// Date of birth, age limits and submission IDs (Stage I, I1). Dates are plain
// 'YYYY-MM-DD' strings: no Date objects, no time zones.

export type AgeLimit = { minAge: number | null; maxAge: number | null; asOf: string | null }
export type AgeCheck = 'ok' | 'too_young' | 'too_old' | 'no_dob'

export const SUBMISSION_ID_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'

const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/

function isLeap(y: number): boolean {
  return (y % 4 === 0 && y % 100 !== 0) || y % 400 === 0
}

function daysIn(y: number, m: number): number {
  if (m === 2) return isLeap(y) ? 29 : 28
  return m === 4 || m === 6 || m === 9 || m === 11 ? 30 : 31
}

/** True only for exactly `YYYY-MM-DD` naming a real date from 1900-01-01 to 2200-12-31. */
export function isCalendarDate(s: unknown): s is string {
  if (typeof s !== 'string') return false
  const m = DATE_RE.exec(s)
  if (!m) return false
  const y = Number(m[1])
  const mo = Number(m[2])
  const d = Number(m[3])
  if (y < 1900 || y > 2200) return false
  if (mo < 1 || mo > 12) return false
  return d >= 1 && d <= daysIn(y, mo)
}

export type DobValidation =
  | { ok: true; dob: string }
  | { ok: false; code: 'type_invalid' | 'dob_required' | 'dob_invalid' | 'dob_in_future' }

/** Validates a typed date of birth against `today` ('YYYY-MM-DD', trusted). Today itself is allowed. */
export function validateDob(input: unknown, today: string): DobValidation {
  if (input === undefined || input === null) return { ok: false, code: 'dob_required' }
  if (typeof input !== 'string') return { ok: false, code: 'type_invalid' }
  const dob = input.trim()
  if (dob === '') return { ok: false, code: 'dob_required' }
  if (!isCalendarDate(dob)) return { ok: false, code: 'dob_invalid' }
  if (dob > today) return { ok: false, code: 'dob_in_future' }
  return { ok: true, dob }
}

/**
 * Age in full years on `asOf`. The birthday counts on the day itself; a 29 Feb
 * birthday is reached on 1 Mar in non-leap years.
 */
export function ageOn(dob: string, asOf: string): number {
  const by = Number(dob.slice(0, 4))
  const bm = Number(dob.slice(5, 7))
  const bd = Number(dob.slice(8, 10))
  const ay = Number(asOf.slice(0, 4))
  const am = Number(asOf.slice(5, 7))
  const ad = Number(asOf.slice(8, 10))
  let age = ay - by
  // Birthday of this year; 29 Feb moves to 1 Mar when the year has no 29 Feb.
  const [pm, pd] = bm === 2 && bd === 29 && !isLeap(ay) ? [3, 1] : [bm, bd]
  if (am < pm || (am === pm && ad < pd)) age -= 1
  return age
}

/** null when no limit is active; otherwise how the dob measures up (inclusive bounds). */
export function ageCheck(dob: string | null, limit: AgeLimit | null | undefined): AgeCheck | null {
  if (!limit || limit.asOf === null || (limit.minAge === null && limit.maxAge === null)) return null
  if (dob === null) return 'no_dob'
  const age = ageOn(dob, limit.asOf)
  if (limit.minAge !== null && age < limit.minAge) return 'too_young'
  if (limit.maxAge !== null && age > limit.maxAge) return 'too_old'
  return 'ok'
}

/** Search input to `XXXX-XXXX`, or null when it cannot be a submission ID. */
export function normalizeSubmissionId(s: unknown): string | null {
  if (typeof s !== 'string') return null
  const t = s.trim().toUpperCase().replace(/[\s-]/g, '')
  if (t.length !== 8) return null
  for (const ch of t) if (!SUBMISSION_ID_ALPHABET.includes(ch)) return null
  return `${t.slice(0, 4)}-${t.slice(4)}`
}
