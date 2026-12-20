import { describe, expect, it } from 'vitest'
import { validateQuizConfig } from '@quiz/shared'
import {
  categorySum,
  emptyNumberErrors,
  defaultConfig,
  ageLimitToSave,
  messageFor,
  sumMatches,
} from './quiz-form.js'

describe('defaultConfig', () => {
  it('has the contract defaults', () => {
    const c = defaultConfig()
    expect(c).toMatchObject({
      durationSec: 1200,
      marksPerQuestion: 1,
      negativeMarking: { enabled: false, penalty: 0.25 },
      rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
      display: { shuffleOptions: true, autoSubmitAfterSwitches: 0 },
      languages: ['ur'],
    })
  })

  it('passes validation once title, slug and category name are filled', () => {
    const c = defaultConfig()
    c.title = 'T'
    c.slug = 'my-quiz'
    c.categories[0]!.name = 'General'
    expect(validateQuizConfig(c)).toEqual({ ok: true })
  })
})

describe('category sum', () => {
  it('sums counts and compares with the total', () => {
    const cats = [
      { id: 'a', name: 'A', count: 3 },
      { id: 'b', name: 'B', count: 2 },
    ]
    expect(categorySum(cats)).toBe(5)
    expect(sumMatches({ categories: cats, questionsPerAttempt: 5 })).toBe(true)
    expect(sumMatches({ categories: cats, questionsPerAttempt: 6 })).toBe(false)
  })

  it('never matches when a count is not a number', () => {
    const cats = [{ id: 'a', name: 'A', count: NaN }]
    expect(sumMatches({ categories: cats, questionsPerAttempt: NaN })).toBe(false)
  })
})

describe('messageFor', () => {
  it('maps known codes and falls back for unknown ones', () => {
    expect(messageFor('slug_taken')).toMatch(/already used/)
    expect(messageFor('weird_code')).toContain('weird_code')
  })
})

describe('emptyNumberErrors', () => {
  it('reports required for every NaN numeric field with its field path', () => {
    const c = defaultConfig()
    c.durationSec = NaN
    c.categories[0]!.count = NaN
    c.negativeMarking.penalty = NaN
    expect(emptyNumberErrors(c)).toEqual([
      { field: 'durationSec', code: 'required' },
      { field: 'categories[0].count', code: 'required' },
      { field: 'negativeMarking.penalty', code: 'required' },
    ])
  })

  it('is empty for a complete config', () => {
    expect(emptyNumberErrors(defaultConfig())).toEqual([])
  })
})

describe('ageLimitToSave', () => {
  it('is null when nothing is set', () => {
    expect(ageLimitToSave(null)).toBeNull()
    expect(ageLimitToSave(undefined)).toBeNull()
    expect(ageLimitToSave({ minAge: null, maxAge: null, asOf: null })).toBeNull()
    expect(ageLimitToSave({ minAge: NaN, maxAge: NaN, asOf: '' })).toBeNull()
  })

  it('keeps what is set and turns empty boxes into null', () => {
    expect(ageLimitToSave({ minAge: 8, maxAge: NaN, asOf: '2027-01-01' })).toEqual({
      minAge: 8,
      maxAge: null,
      asOf: '2027-01-01',
    })
    // a date alone is saved too: the age is shown but nothing is checked
    expect(ageLimitToSave({ minAge: null, maxAge: null, asOf: '2027-01-01' })).toEqual({
      minAge: null,
      maxAge: null,
      asOf: '2027-01-01',
    })
    // an age without a date goes to the server, which answers age_as_of_required
    expect(ageLimitToSave({ minAge: 8, maxAge: null, asOf: null })).toEqual({
      minAge: 8,
      maxAge: null,
      asOf: null,
    })
  })
})

describe('age limit messages', () => {
  it('every age code has a readable message', () => {
    for (const code of [
      'age_invalid',
      'age_range_invalid',
      'age_as_of_invalid',
      'age_as_of_required',
    ]) {
      expect(messageFor(code), code).not.toMatch(/^Error:/)
    }
  })
})
