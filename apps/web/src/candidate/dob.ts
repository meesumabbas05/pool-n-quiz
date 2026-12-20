// Date of birth on the candidate form (Stage I, I6): select values to 'YYYY-MM-DD', client-side checks.
import { validateDob } from '@quiz/shared'

/** Today's calendar date in Asia/Karachi (UTC+5, no daylight saving), the same day the server uses. */
export function todayKarachi(nowMs: number): string {
  return new Date(nowMs + 5 * 3_600_000).toISOString().slice(0, 10)
}

/** Years for the Year select: the current year back 100 years, newest first. */
export function dobYears(nowMs: number): number[] {
  const year = Number(todayKarachi(nowMs).slice(0, 4))
  return Array.from({ length: 101 }, (_, i) => year - i)
}

const pad = (n: number) => String(n).padStart(2, '0')

/**
 * The three select values as the date to send, or the error code to show next to the field:
 * `dob_required` when any part is missing, `dob_invalid` for a date that does not exist
 * (31 April), `dob_in_future` for a date after today.
 */
export function dobFromParts(
  parts: { dobDay: string; dobMonth: string; dobYear: string },
  nowMs: number,
): { ok: true; dob: string } | { ok: false; code: string } {
  const { dobDay, dobMonth, dobYear } = parts
  if (dobDay === '' || dobMonth === '' || dobYear === '') return { ok: false, code: 'dob_required' }
  const d = Number(dobDay)
  const m = Number(dobMonth)
  const y = Number(dobYear)
  if (!Number.isInteger(d) || !Number.isInteger(m) || !Number.isInteger(y)) {
    return { ok: false, code: 'dob_invalid' }
  }
  const r = validateDob(`${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`, todayKarachi(nowMs))
  return r.ok ? r : { ok: false, code: r.code }
}
