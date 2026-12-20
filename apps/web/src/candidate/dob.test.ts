import { describe, expect, it } from 'vitest'
import { dobFromParts, dobYears, todayKarachi } from './dob.js'

// 2026-12-20 20:00 UTC is already 2026-12-21 in Karachi.
const NOW = Date.UTC(2026, 11, 20, 20, 0, 0)
const parts = (dobDay: string, dobMonth: string, dobYear: string) => ({ dobDay, dobMonth, dobYear })

describe('candidate dob helpers', () => {
  it('todayKarachi is UTC+5', () => {
    expect(todayKarachi(NOW)).toBe('2026-12-21')
    expect(todayKarachi(Date.UTC(2026, 11, 20, 18, 59, 59))).toBe('2026-12-20')
  })

  it('years: the current year back 100 years, newest first', () => {
    const ys = dobYears(NOW)
    expect(ys[0]).toBe(2026)
    expect(ys[100]).toBe(1926)
    expect(ys).toHaveLength(101)
    expect(dobYears(Date.UTC(2026, 11, 31, 20, 0, 0))[0]).toBe(2027)
  })

  it('builds the date, zero padded', () => {
    expect(dobFromParts(parts('6', '5', '2012'), NOW)).toEqual({ ok: true, dob: '2012-05-06' })
    expect(dobFromParts(parts('29', '2', '2012'), NOW)).toEqual({ ok: true, dob: '2012-02-29' })
  })

  it('a missing part is dob_required', () => {
    expect(dobFromParts(parts('', '', ''), NOW)).toEqual({ ok: false, code: 'dob_required' })
    expect(dobFromParts(parts('6', '', '2012'), NOW)).toEqual({ ok: false, code: 'dob_required' })
    expect(dobFromParts(parts('6', '5', ''), NOW)).toEqual({ ok: false, code: 'dob_required' })
  })

  it('a date that does not exist is dob_invalid', () => {
    expect(dobFromParts(parts('31', '4', '2012'), NOW)).toEqual({ ok: false, code: 'dob_invalid' })
    expect(dobFromParts(parts('29', '2', '2013'), NOW)).toEqual({ ok: false, code: 'dob_invalid' })
    expect(dobFromParts(parts('x', '2', '2013'), NOW)).toEqual({ ok: false, code: 'dob_invalid' })
  })

  it('a future date is dob_in_future, today is fine', () => {
    expect(dobFromParts(parts('22', '12', '2026'), NOW)).toEqual({
      ok: false,
      code: 'dob_in_future',
    })
    expect(dobFromParts(parts('21', '12', '2026'), NOW)).toEqual({ ok: true, dob: '2026-12-21' })
  })
})
