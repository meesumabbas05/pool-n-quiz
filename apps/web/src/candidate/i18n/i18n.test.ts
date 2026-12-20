import { describe, expect, it } from 'vitest'
import { dictionaries, dirOf, t } from './index.js'
import { en } from './en.js'
import { ro } from './ro.js'
import { ur } from './ur.js'

describe('candidate dictionaries (E6)', () => {
  const keys = (d: object) => Object.keys(d).sort()

  it('have identical key sets in ur, en and ro', () => {
    expect(keys(ur)).toEqual(keys(en))
    expect(keys(ro)).toEqual(keys(en))
  })

  it('have no empty values, and the same {placeholders} per key', () => {
    const holders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort().join(',')
    for (const [name, dict] of Object.entries(dictionaries)) {
      for (const [k, v] of Object.entries(dict)) {
        expect(v.trim(), `${name}.${k}`).not.toBe('')
        expect(holders(v), `${name}.${k}`).toBe(holders((en as Record<string, string>)[k]!))
      }
    }
  })

  it('tell the candidate to type names in English letters', () => {
    for (const d of [en, ro, ur]) {
      expect(d['err.name_not_english']).toBeTruthy()
      expect(d['err.father_name_not_english']).toBeTruthy()
    }
    expect(en['err.name_not_english']).toMatch(/English/)
  })

  it('label the retry button of the voided and rejected screens "Check again" (R-H1)', () => {
    expect(en.retryCheck).toBe('Check again')
    expect(ur.retryCheck).not.toBe(ur.retry)
    expect(ro.retryCheck).not.toBe(ro.retry)
  })

  it('end attempt_voided with an instruction, not a question (L4)', () => {
    for (const d of [en, ro, ur]) expect(d['error.attempt_voided']).not.toMatch(/[?؟]/)
    expect(ur['error.attempt_voided']).toMatch(
      /دوبارہ دینے کے لیئے براہِ کرم امتحان کے منتظم سے درخواست کریں۔$/,
    )
    expect(ro['error.attempt_voided']).toMatch(
      /Dobara quiz dene ki ijazat ke liye quiz admin se poochein\.$/,
    )
  })

  it('have the date of birth, month and submission ID labels in every language', () => {
    for (const d of [en, ro, ur]) {
      for (const k of ['field.dob', 'field.day', 'field.month', 'field.year'] as const) {
        expect(d[k]).toBeTruthy()
      }
      for (const k of ['err.dob_required', 'err.dob_invalid', 'err.dob_in_future'] as const) {
        expect(d[k]).toBeTruthy()
      }
      for (const k of ['done.submissionId', 'done.keepId'] as const) expect(d[k]).toBeTruthy()
      const months = Array.from({ length: 12 }, (_, i) => d[`month.${i + 1}` as keyof typeof d])
      expect(new Set(months).size).toBe(12)
    }
  })

  it('t() fills placeholders', () => {
    expect(t('en', 'progress', { n: 2, total: 5 })).toBe('2 / 5')
  })

  it('only Urdu is right-to-left', () => {
    expect(dirOf('ur')).toBe('rtl')
    expect(dirOf('en')).toBe('ltr')
    expect(dirOf('ro')).toBe('ltr')
  })
})
