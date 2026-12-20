import { describe, expect, it } from 'vitest'
import {
  ageCheck,
  ageOn,
  isCalendarDate,
  normalizeSubmissionId,
  SUBMISSION_ID_ALPHABET,
  validateDob,
} from './dob.js'

describe('isCalendarDate', () => {
  it.each(['2024-02-29', '1900-01-01', '2200-12-31', '2000-02-29', '2026-12-20'])(
    'accepts %s',
    (s) => {
      expect(isCalendarDate(s)).toBe(true)
    },
  )
  it.each([
    '2023-02-29',
    '1900-02-29',
    '1899-12-31',
    '2201-01-01',
    '2020-00-10',
    '2020-13-10',
    '2020-01-00',
    '2020-04-31',
    '2020-1-01',
    '2020-01-1',
    ' 2020-01-01',
    '2020-01-01 ',
    '2020/01/01',
    '20200101',
    '+2020-01-01',
    '2020-01-01T00:00',
    '',
  ])('rejects %j', (s) => {
    expect(isCalendarDate(s)).toBe(false)
  })
  it('rejects non-strings', () => {
    for (const v of [null, undefined, 20200101, new Date(), {}, []])
      expect(isCalendarDate(v)).toBe(false)
  })
})

describe('validateDob', () => {
  const today = '2026-12-20'
  it('requires a value', () => {
    for (const v of [undefined, null, '', '   ']) {
      expect(validateDob(v, today)).toEqual({ ok: false, code: 'dob_required' })
    }
  })
  it('type_invalid for non-strings', () => {
    for (const v of [5, {}, [], true, new Date()]) {
      expect(validateDob(v, today)).toEqual({ ok: false, code: 'type_invalid' })
    }
  })
  it('trims then validates', () => {
    expect(validateDob(' 2010-05-06 ', today)).toEqual({ ok: true, dob: '2010-05-06' })
    expect(validateDob('2010-02-30', today)).toEqual({ ok: false, code: 'dob_invalid' })
    expect(validateDob('hello', today)).toEqual({ ok: false, code: 'dob_invalid' })
  })
  it('future is refused, today allowed', () => {
    expect(validateDob('2026-12-21', today)).toEqual({ ok: false, code: 'dob_in_future' })
    expect(validateDob('2026-12-20', today)).toEqual({ ok: true, dob: '2026-12-20' })
  })
})

describe('ageOn', () => {
  it('counts the birthday on the day itself', () => {
    expect(ageOn('2010-01-01', '2027-01-01')).toBe(17)
    expect(ageOn('2010-01-02', '2027-01-01')).toBe(16)
    expect(ageOn('2010-12-31', '2027-01-01')).toBe(16)
  })
  it('29 Feb birthday reached on 1 Mar in non-leap years', () => {
    expect(ageOn('2012-02-29', '2027-02-28')).toBe(14)
    expect(ageOn('2012-02-29', '2027-03-01')).toBe(15)
    expect(ageOn('2012-02-29', '2028-02-28')).toBe(15)
    expect(ageOn('2012-02-29', '2028-02-29')).toBe(16)
  })
  it('is <= 0 when asOf precedes dob', () => {
    expect(ageOn('2020-01-01', '2019-01-01')).toBeLessThanOrEqual(0)
  })
})

describe('ageCheck', () => {
  const limit = { minAge: 8, maxAge: 14, asOf: '2027-01-01' }
  it('null without an active limit', () => {
    expect(ageCheck('2015-01-01', undefined)).toBeNull()
    expect(ageCheck('2015-01-01', null)).toBeNull()
    expect(ageCheck('2015-01-01', { minAge: null, maxAge: null, asOf: '2027-01-01' })).toBeNull()
    expect(ageCheck('2015-01-01', { minAge: 8, maxAge: 14, asOf: null })).toBeNull()
    expect(ageCheck(null, null)).toBeNull()
  })
  it('no_dob', () => {
    expect(ageCheck(null, limit)).toBe('no_dob')
  })
  it('inclusive bounds', () => {
    expect(ageCheck('2019-01-01', limit)).toBe('ok') // 8
    expect(ageCheck('2019-01-02', limit)).toBe('too_young') // 7
  })
  it('too_old', () => {
    expect(ageCheck('2012-01-02', limit)).toBe('ok') // 14
    expect(ageCheck('2012-01-01', limit)).toBe('too_old') // 15
  })
  it('null bound is not checked', () => {
    expect(ageCheck('2000-01-01', { minAge: 8, maxAge: null, asOf: '2027-01-01' })).toBe('ok')
    expect(ageCheck('2026-01-01', { minAge: null, maxAge: 14, asOf: '2027-01-01' })).toBe('ok')
  })
})

describe('normalizeSubmissionId', () => {
  it('alphabet', () => {
    expect(SUBMISSION_ID_ALPHABET).toBe('23456789ABCDEFGHJKMNPQRSTUVWXYZ')
    expect(SUBMISSION_ID_ALPHABET).toHaveLength(31)
  })
  it('normalises', () => {
    expect(normalizeSubmissionId('abcd-2345')).toBe('ABCD-2345')
    expect(normalizeSubmissionId('  ab cd 23-45 ')).toBe('ABCD-2345')
    expect(normalizeSubmissionId('ABCD2345')).toBe('ABCD-2345')
  })
  it('null for bad input', () => {
    for (const v of [
      '',
      'ABC-123',
      'ABCD-23456',
      'ABCD-2I45',
      'ABCD-2O45',
      'ABCD-2045',
      'ABCD-2145',
      'ABCD-2L45',
      null,
      5,
      undefined,
    ]) {
      expect(normalizeSubmissionId(v)).toBeNull()
    }
  })
})
