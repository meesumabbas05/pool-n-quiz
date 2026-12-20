import { describe, expect, it } from 'vitest'
import {
  bankWarnings,
  LOCKED_FIELDS,
  lockedFieldChanges,
  validateQuizConfig,
} from './quiz-config.js'
import type { QuizConfig } from './types.js'

function valid(): QuizConfig {
  return {
    title: 'Audition',
    slug: 'audition-2026',
    durationSec: 600,
    questionsPerAttempt: 5,
    categories: [
      { id: 'c1', name: 'Fiqh', count: 2 },
      { id: 'c2', name: 'Seerah', count: 3 },
    ],
    languages: ['ur', 'en'],
    marksPerQuestion: 1,
    negativeMarking: { enabled: true, penalty: 0.25 },
    rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
    display: { shuffleOptions: true, autoSubmitAfterSwitches: 3, tabWarningText: {} },
  }
}

function errorsOf(patch: (c: QuizConfig) => void) {
  const c = valid()
  patch(c)
  const r = validateQuizConfig(c)
  return r.ok ? [] : r.errors
}

describe('validateQuizConfig', () => {
  it('accepts a valid config', () => {
    expect(validateQuizConfig(valid())).toEqual({ ok: true })
  })

  it('title_required', () => {
    expect(errorsOf((c) => (c.title = ''))).toEqual([{ field: 'title', code: 'title_required' }])
    expect(errorsOf((c) => (c.title = '   \n'))).toEqual([
      { field: 'title', code: 'title_required' },
    ])
  })

  it.each([
    ['ab'],
    ['Has-Caps'],
    ['-lead'],
    ['trail-'],
    ['dou--ble'],
    ['with space'],
    ['a_b_c'],
    ['x'.repeat(65)],
    [''],
  ])('slug_invalid for %j', (slug) => {
    expect(errorsOf((c) => (c.slug = slug))).toEqual([{ field: 'slug', code: 'slug_invalid' }])
  })

  it.each([['abc'], ['a1-b2-c3'], ['x'.repeat(64)], ['123']])('slug ok for %j', (slug) => {
    expect(errorsOf((c) => (c.slug = slug))).toEqual([])
  })

  it.each([[0], [-5], [1.5]])('duration_invalid for %j', (v) => {
    expect(errorsOf((c) => (c.durationSec = v))).toEqual([
      { field: 'durationSec', code: 'duration_invalid' },
    ])
  })

  it('questions_per_attempt_invalid', () => {
    const errs = errorsOf((c) => (c.questionsPerAttempt = 0))
    expect(errs).toContainEqual({
      field: 'questionsPerAttempt',
      code: 'questions_per_attempt_invalid',
    })
  })

  it('no_categories', () => {
    expect(errorsOf((c) => (c.categories = []))).toEqual([
      { field: 'categories', code: 'no_categories' },
    ])
  })

  it('category_count_invalid, per index, suppresses sum mismatch', () => {
    const errs = errorsOf((c) => {
      c.categories = [
        { id: 'a', name: 'A', count: 0 },
        { id: 'b', name: 'B', count: 2.5 },
        { id: 'c', name: 'C', count: 3 },
      ]
    })
    expect(errs).toEqual([
      { field: 'categories[0].count', code: 'category_count_invalid' },
      { field: 'categories[1].count', code: 'category_count_invalid' },
    ])
  })

  it('category_name_required', () => {
    const errs = errorsOf((c) => (c.categories[1]!.name = '  '))
    expect(errs).toEqual([{ field: 'categories[1].name', code: 'category_name_required' }])
  })

  it('duplicate_category is case-insensitive after trim and flags the later one', () => {
    const errs = errorsOf((c) => {
      c.categories = [
        { id: 'a', name: 'Fiqh', count: 2 },
        { id: 'b', name: ' fiqh ', count: 3 },
      ]
    })
    expect(errs).toEqual([{ field: 'categories[1].name', code: 'duplicate_category' }])
  })

  it('does not report two empty names as duplicates', () => {
    const errs = errorsOf((c) => {
      c.categories = [
        { id: 'a', name: '', count: 2 },
        { id: 'b', name: ' ', count: 3 },
      ]
    })
    expect(errs).toEqual([
      { field: 'categories[0].name', code: 'category_name_required' },
      { field: 'categories[1].name', code: 'category_name_required' },
    ])
  })

  it.each([[''], ['has space'], ['a/b'], ['é'], ['x'.repeat(65)]])(
    'category_id_invalid for %j',
    (id) => {
      expect(errorsOf((c) => (c.categories[0]!.id = id))).toEqual([
        { field: 'categories[0].id', code: 'category_id_invalid' },
      ])
    },
  )

  it('accepts ids of letters, digits, _ and - up to 64 chars', () => {
    expect(errorsOf((c) => (c.categories[0]!.id = 'Cat_1-a'.padEnd(64, 'x')))).toEqual([])
  })

  it('duplicate_category_id flags the later category (case-sensitive)', () => {
    expect(errorsOf((c) => (c.categories[1]!.id = 'c1'))).toEqual([
      { field: 'categories[1].id', code: 'duplicate_category_id' },
    ])
    expect(errorsOf((c) => (c.categories[1]!.id = 'C1'))).toEqual([])
  })

  it('invalid id is not also reported as duplicate', () => {
    const errs = errorsOf((c) => {
      c.categories[0]!.id = ''
      c.categories[1]!.id = ''
    })
    expect(errs.map((e) => e.code)).toEqual(['category_id_invalid', 'category_id_invalid'])
  })

  it('categories_sum_mismatch', () => {
    expect(errorsOf((c) => (c.questionsPerAttempt = 6))).toEqual([
      { field: 'categories', code: 'categories_sum_mismatch' },
    ])
    expect(errorsOf((c) => (c.categories[0]!.count = 1))).toEqual([
      { field: 'categories', code: 'categories_sum_mismatch' },
    ])
  })

  it('languages', () => {
    expect(errorsOf((c) => (c.languages = []))).toEqual([
      { field: 'languages', code: 'no_languages' },
    ])
    expect(errorsOf((c) => (c.languages = ['en', 'fr' as never]))).toEqual([
      { field: 'languages', code: 'invalid_language' },
    ])
    expect(errorsOf((c) => (c.languages = ['en', 'en']))).toEqual([
      { field: 'languages', code: 'invalid_language' },
    ])
  })

  it.each([[0], [-1]])('marks_invalid for %j', (v) => {
    expect(errorsOf((c) => (c.marksPerQuestion = v))).toEqual([
      { field: 'marksPerQuestion', code: 'marks_invalid' },
    ])
  })

  it('accepts fractional marks', () => {
    expect(errorsOf((c) => (c.marksPerQuestion = 0.5))).toEqual([])
  })

  it('penalty_invalid (0 is fine, negative is not)', () => {
    expect(errorsOf((c) => (c.negativeMarking.penalty = 0))).toEqual([])
    expect(errorsOf((c) => (c.negativeMarking.penalty = -0.1))).toEqual([
      { field: 'negativeMarking.penalty', code: 'penalty_invalid' },
    ])
  })

  it('auto_names_invalid', () => {
    expect(errorsOf((c) => (c.rules.autoNamesPerPhone = 0))).toEqual([
      { field: 'rules.autoNamesPerPhone', code: 'auto_names_invalid' },
    ])
    expect(errorsOf((c) => (c.rules.autoNamesPerPhone = 1.2))).toEqual([
      { field: 'rules.autoNamesPerPhone', code: 'auto_names_invalid' },
    ])
  })

  it.each([[''], ['+92'], ['0092'], ['92a'], ['12345'], ['0'], [' 92']])(
    'country_code_invalid for %j',
    (cc) => {
      expect(errorsOf((c) => (c.rules.defaultCountryCode = cc))).toEqual([
        { field: 'rules.defaultCountryCode', code: 'country_code_invalid' },
      ])
    },
  )

  it('accepts 1 to 4 digit country codes', () => {
    for (const cc of ['1', '92', '971', '1264']) {
      expect(errorsOf((c) => (c.rules.defaultCountryCode = cc))).toEqual([])
    }
  })

  it('auto_submit_invalid (0 allowed)', () => {
    expect(errorsOf((c) => (c.display.autoSubmitAfterSwitches = 0))).toEqual([])
    expect(errorsOf((c) => (c.display.autoSubmitAfterSwitches = -1))).toEqual([
      { field: 'display.autoSubmitAfterSwitches', code: 'auto_submit_invalid' },
    ])
    expect(errorsOf((c) => (c.display.autoSubmitAfterSwitches = 2.5))).toEqual([
      { field: 'display.autoSubmitAfterSwitches', code: 'auto_submit_invalid' },
    ])
  })

  it('reports every problem, not just the first', () => {
    const errs = errorsOf((c) => {
      c.title = ''
      c.slug = 'X'
      c.durationSec = 0
      c.languages = []
      c.marksPerQuestion = 0
      c.negativeMarking.penalty = -1
      c.rules.autoNamesPerPhone = 0
      c.display.autoSubmitAfterSwitches = -1
    })
    expect(errs.map((e) => e.code).sort()).toEqual(
      [
        'title_required',
        'slug_invalid',
        'duration_invalid',
        'no_languages',
        'marks_invalid',
        'penalty_invalid',
        'auto_names_invalid',
        'auto_submit_invalid',
      ].sort(),
    )
  })
})

describe('lockedFieldChanges', () => {
  it('exposes LOCKED_FIELDS', () => {
    expect(LOCKED_FIELDS).toEqual([
      'durationSec',
      'questionsPerAttempt',
      'categories',
      'marksPerQuestion',
      'rules.defaultCountryCode',
    ])
  })

  it('reports a changed default country code', () => {
    const a = valid()
    const b = valid()
    b.rules.defaultCountryCode = '1'
    expect(lockedFieldChanges(a, b)).toEqual(['rules.defaultCountryCode'])
  })

  it('returns [] for equal configs and for negative marking changes', () => {
    const a = valid()
    const b = valid()
    b.negativeMarking = { enabled: false, penalty: 2 }
    b.title = 'Other'
    expect(lockedFieldChanges(a, b)).toEqual([])
  })

  it('reports scalar locked fields in LOCKED_FIELDS order', () => {
    const a = valid()
    const b = valid()
    b.marksPerQuestion = 2
    b.durationSec = 1
    b.questionsPerAttempt = 9
    expect(lockedFieldChanges(a, b)).toEqual([
      'durationSec',
      'questionsPerAttempt',
      'marksPerQuestion',
    ])
  })

  it('deep-compares categories by id, name and count in order', () => {
    const a = valid()
    const same = valid()
    expect(lockedFieldChanges(a, same)).toEqual([])
    const renamed = valid()
    renamed.categories[0]!.name = 'Other'
    expect(lockedFieldChanges(a, renamed)).toEqual(['categories'])
    const recount = valid()
    recount.categories[0]!.count = 3
    expect(lockedFieldChanges(a, recount)).toEqual(['categories'])
    const reid = valid()
    reid.categories[0]!.id = 'zzz'
    expect(lockedFieldChanges(a, reid)).toEqual(['categories'])
    const reordered = valid()
    reordered.categories.reverse()
    expect(lockedFieldChanges(a, reordered)).toEqual(['categories'])
    const added = valid()
    added.categories.push({ id: 'c3', name: 'X', count: 1 })
    expect(lockedFieldChanges(a, added)).toEqual(['categories'])
  })
})

describe('bankWarnings', () => {
  const cats = [
    { id: 'c1', name: 'A', count: 5 },
    { id: 'c2', name: 'B', count: 3 },
    { id: 'c3', name: 'C', count: 2 },
  ]
  it('flags categories whose bank is smaller than count x max attempts', () => {
    expect(bankWarnings(cats, { c1: 10, c2: 9, c3: 3 }, 3)).toEqual([
      { categoryId: 'c1', bankSize: 10, needed: 15 },
      { categoryId: 'c3', bankSize: 3, needed: 6 },
    ])
  })
  it('does not warn when bank equals exactly what is needed', () => {
    expect(bankWarnings(cats, { c1: 15, c2: 9, c3: 6 }, 3)).toEqual([])
  })
  it('treats a missing bank size as 0', () => {
    expect(bankWarnings(cats, { c1: 5, c2: 3 }, 1)).toEqual([
      { categoryId: 'c3', bankSize: 0, needed: 2 },
    ])
  })
  it('returns entries in category order', () => {
    expect(bankWarnings(cats, {}, 1).map((w) => w.categoryId)).toEqual(['c1', 'c2', 'c3'])
  })
})

describe('validateQuizConfig types and limits (amended A3)', () => {
  const codes = (patch: (c: any) => void) => errorsOf(patch) // eslint-disable-line @typescript-eslint/no-explicit-any

  it.each([
    ['negativeMarking.enabled', (c: any) => (c.negativeMarking.enabled = { deep: 1 })], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['display.shuffleOptions', (c: any) => (c.display.shuffleOptions = 'no')], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['title', (c: any) => (c.title = 5)], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['durationSec', (c: any) => (c.durationSec = '60')], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['marksPerQuestion', (c: any) => (c.marksPerQuestion = null)], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['categories', (c: any) => (c.categories = 'x')], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['categories[0]', (c: any) => (c.categories[0] = 7)], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['languages', (c: any) => (c.languages = 'ur')], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['rules', (c: any) => (c.rules = null)], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['display.tabWarningText', (c: any) => (c.display.tabWarningText = [])], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['display.tabWarningText.fr', (c: any) => (c.display.tabWarningText = { fr: 'x' })], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['display.tabWarningText.ur', (c: any) => (c.display.tabWarningText = { ur: 1 })], // eslint-disable-line @typescript-eslint/no-explicit-any
    ['durationSec', (c: any) => (c.durationSec = NaN)], // eslint-disable-line @typescript-eslint/no-explicit-any
  ])('type_invalid at %s', (field, patch) => {
    expect(codes(patch)).toContainEqual({ field, code: 'type_invalid' })
  })

  it('never throws on garbage input', () => {
    for (const v of [null, undefined, 5, 'x', [], {}, { categories: [null], rules: 1 }]) {
      expect(validateQuizConfig(v as never).ok).toBe(false)
    }
  })

  it('new_name_rule_invalid', () => {
    expect(codes((c) => (c.rules.newNameOnSamePhone = 'Approval'))).toEqual([
      { field: 'rules.newNameOnSamePhone', code: 'new_name_rule_invalid' },
    ])
  })

  it('length limits', () => {
    expect(codes((c) => (c.title = 'x'.repeat(201)))).toEqual([
      { field: 'title', code: 'title_too_long' },
    ])
    expect(codes((c) => (c.categories[0].name = 'x'.repeat(101)))).toEqual([
      { field: 'categories[0].name', code: 'category_name_too_long' },
    ])
    expect(codes((c) => (c.display.tabWarningText = { ur: 'x'.repeat(1001) }))).toEqual([
      { field: 'display.tabWarningText.ur', code: 'tab_warning_too_long' },
    ])
    expect(codes((c) => (c.title = 'x'.repeat(200)))).toEqual([])
  })

  it('too_many_categories', () => {
    const r = codes((c) => {
      c.categories = Array.from({ length: 51 }, (_, i) => ({
        id: `c${i}`,
        name: `n${i}`,
        count: 1,
      }))
      c.questionsPerAttempt = 51
    })
    expect(r).toEqual([{ field: 'categories', code: 'too_many_categories' }])
  })

  it.each([
    ['durationSec', 86_401, 'duration_invalid'],
    ['questionsPerAttempt', 501, 'questions_per_attempt_invalid'],
    ['marksPerQuestion', 1001, 'marks_invalid'],
    ['marksPerQuestion', 1e300, 'marks_invalid'],
  ])('upper bound on %s (%s)', (field, value, code) => {
    expect(codes((c) => (c[field] = value))).toContainEqual({ field, code })
  })

  it('upper bounds on nested fields and category count', () => {
    expect(codes((c) => (c.negativeMarking.penalty = 1001))).toEqual([
      { field: 'negativeMarking.penalty', code: 'penalty_invalid' },
    ])
    expect(codes((c) => (c.rules.autoNamesPerPhone = 51))).toEqual([
      { field: 'rules.autoNamesPerPhone', code: 'auto_names_invalid' },
    ])
    expect(codes((c) => (c.display.autoSubmitAfterSwitches = 101))).toEqual([
      { field: 'display.autoSubmitAfterSwitches', code: 'auto_submit_invalid' },
    ])
    expect(codes((c) => (c.categories[0].count = 501))).toContainEqual({
      field: 'categories[0].count',
      code: 'category_count_invalid',
    })
  })

  it('accepts the maximum allowed values', () => {
    expect(
      codes((c) => {
        c.durationSec = 86_400
        c.marksPerQuestion = 1000
        c.negativeMarking.penalty = 1000
        c.rules.autoNamesPerPhone = 50
        c.display.autoSubmitAfterSwitches = 100
      }),
    ).toEqual([])
  })
})

describe('validateQuizConfig ageLimit (Stage I)', () => {
  const lim = (l: unknown) => errorsOf((c) => (c.ageLimit = l as never))
  it('missing, null and all-null are fine', () => {
    expect(validateQuizConfig(valid())).toEqual({ ok: true })
    expect(lim(null)).toEqual([])
    expect(lim({ minAge: null, maxAge: null, asOf: null })).toEqual([])
    expect(lim({ minAge: null, maxAge: null, asOf: '2027-01-01' })).toEqual([])
    expect(lim({ minAge: 8, maxAge: 14, asOf: '2027-01-01' })).toEqual([])
    expect(lim({ minAge: 8, maxAge: 8, asOf: '2027-01-01' })).toEqual([])
    expect(lim({ minAge: 1, maxAge: 100, asOf: '2027-01-01' })).toEqual([])
  })
  it('type_invalid for a non-object', () => {
    for (const v of ['x', 5, [], true]) {
      expect(lim(v)).toEqual([{ field: 'ageLimit', code: 'type_invalid' }])
    }
  })
  it('minAge / maxAge type and range', () => {
    expect(lim({ minAge: '8', maxAge: null, asOf: '2027-01-01' })).toEqual([
      { field: 'ageLimit.minAge', code: 'type_invalid' },
    ])
    expect(lim({ minAge: null, maxAge: '8', asOf: '2027-01-01' })).toEqual([
      { field: 'ageLimit.maxAge', code: 'type_invalid' },
    ])
    for (const bad of [0, 101, 8.5, -3]) {
      expect(lim({ minAge: bad, maxAge: null, asOf: '2027-01-01' })).toEqual([
        { field: 'ageLimit.minAge', code: 'age_invalid' },
      ])
      expect(lim({ minAge: null, maxAge: bad, asOf: '2027-01-01' })).toEqual([
        { field: 'ageLimit.maxAge', code: 'age_invalid' },
      ])
    }
  })
  it('age_range_invalid when min > max', () => {
    expect(lim({ minAge: 15, maxAge: 14, asOf: '2027-01-01' })).toEqual([
      { field: 'ageLimit', code: 'age_range_invalid' },
    ])
  })
  it('asOf must be a calendar date', () => {
    for (const bad of ['2027-02-30', 'x', 5, '']) {
      expect(lim({ minAge: null, maxAge: null, asOf: bad })).toEqual([
        { field: 'ageLimit.asOf', code: 'age_as_of_invalid' },
      ])
    }
  })
  it('asOf is required once an age is set', () => {
    expect(lim({ minAge: 8, maxAge: null, asOf: null })).toEqual([
      { field: 'ageLimit.asOf', code: 'age_as_of_required' },
    ])
    expect(lim({ minAge: null, maxAge: 14, asOf: null })).toEqual([
      { field: 'ageLimit.asOf', code: 'age_as_of_required' },
    ])
  })
  it('is not a locked field', () => {
    expect(LOCKED_FIELDS).not.toContain('ageLimit')
  })
})
