import { describe, expect, it } from 'vitest'
import type { Category, ParsedQuestion, QuizConfig } from '@quiz/shared'
import { defaultConfig } from './quiz-form.js'
import {
  applySelect,
  categoryMapFrom,
  choiceProblems,
  chunkQuestions,
  cleanMapping,
  configWithNewCategories,
  countExisting,
  distinctValues,
  fieldLabel,
  importCalls,
  initialChoices,
  matchCategory,
  missingRequired,
  newCategoriesFrom,
  requiredFields,
  sourceToSelect,
} from './import-wizard.js'

const cats: Category[] = [
  { id: 'fiqh', name: 'Fiqh', count: 3 },
  { id: 'seerah', name: ' Seerah ', count: 1 },
]

describe('field labels and required fields', () => {
  it('labels fields readably', () => {
    expect(fieldLabel('question_id')).toBe('Question ID')
    expect(fieldLabel('question_ur')).toBe('Question text (Urdu)')
    expect(fieldLabel('option_c_ro')).toBe('Option C (Roman Urdu)')
    expect(fieldLabel('correct_option')).toBe('Correct answer')
  })
  it('requires category, question text, options a and b per language, and the correct answer', () => {
    expect(requiredFields(['ur', 'en'])).toEqual([
      'category',
      'question_ur',
      'option_a_ur',
      'option_b_ur',
      'question_en',
      'option_a_en',
      'option_b_en',
      'correct_option',
    ])
  })
  it('reports what is still missing; an empty fixed value does not count', () => {
    const mapping = {
      category: { fixed: ' ' },
      question_en: { column: 0 },
      option_a_en: { column: 1 },
    }
    expect(missingRequired(mapping, ['en'])).toEqual(['category', 'option_b_en', 'correct_option'])
    expect(
      missingRequired(
        {
          category: { fixed: 'Fiqh' },
          question_en: { column: 0 },
          option_a_en: { column: 1 },
          option_b_en: { column: 2 },
          correct_option: { column: 3 },
        },
        ['en'],
      ),
    ).toEqual([])
  })
})

describe('mapping dropdown helpers', () => {
  it('round-trips column, fixed and unmapped choices', () => {
    expect(sourceToSelect(undefined)).toBe('')
    expect(sourceToSelect({ column: 4 })).toBe('col:4')
    expect(sourceToSelect({ fixed: 'x' })).toBe('fixed')
    let m = applySelect({}, 'category', 'col:2', 5)
    expect(m).toEqual({ category: { column: 2 } })
    m = applySelect(m, 'category', 'fixed', 5)
    expect(m).toEqual({ category: { fixed: '' } })
    m = applySelect({ category: { fixed: 'Fiqh' } }, 'category', 'fixed', 5)
    expect(m.category).toEqual({ fixed: 'Fiqh' })
    expect(applySelect(m, 'category', '', 5)).toEqual({})
    expect(applySelect({}, 'category', 'col:9', 5)).toEqual({})
  })
  it('cleanMapping keeps only listed fields and drops empty fixed values', () => {
    const m = {
      category: { fixed: 'Fiqh' },
      image: { fixed: ' ' },
      question_ro: { column: 1 },
      question_en: { column: 2 },
    }
    expect(cleanMapping(m, ['category', 'image', 'question_en'])).toEqual({
      category: { fixed: 'Fiqh' },
      question_en: { column: 2 },
    })
  })
})

describe('category values', () => {
  const rows = [
    ['fiqh', 'x'],
    [' FIQH ', 'y'],
    ['Hadith', 'z'],
    ['', 'w'],
    ['Had\u200Bith', 'v'],
  ]
  it('lists distinct cleaned values case-insensitively with counts', () => {
    expect(distinctValues(rows, { column: 0 })).toEqual([
      { value: 'fiqh', count: 2 },
      { value: 'Hadith', count: 2 },
    ])
    expect(distinctValues(rows, { fixed: 'Fiqh' })).toEqual([{ value: 'Fiqh', count: rows.length }])
    expect(distinctValues(rows, undefined)).toEqual([])
  })
  it('matches existing categories by trimmed, case-insensitive name', () => {
    expect(matchCategory('SEERAH', cats)).toBe('seerah')
    expect(matchCategory('nope', cats)).toBeNull()
  })
  it('pre-selects matches and leaves the rest undecided', () => {
    const values = distinctValues(rows, { column: 0 })
    const choices = initialChoices(values, cats)
    expect(choices).toEqual({
      fiqh: { kind: 'existing', categoryId: 'fiqh' },
      hadith: { kind: 'none' },
    })
    expect(choiceProblems(choices)).toEqual([{ key: 'hadith', code: 'choose_category' }])
  })
  it('flags new categories without a name or a count of at least 1', () => {
    expect(
      choiceProblems({
        a: { kind: 'new', name: ' ', count: 0 },
        b: { kind: 'new', name: 'Ok', count: 2 },
        c: { kind: 'new', name: 'Ok', count: 1.5 },
      }),
    ).toEqual([
      { key: 'a', code: 'new_name' },
      { key: 'a', code: 'new_count' },
      { key: 'c', code: 'new_count' },
    ])
  })
})

describe('creating categories', () => {
  const choices = {
    hadith: { kind: 'new' as const, name: 'Hadith', count: 2 },
    hadees: { kind: 'new' as const, name: 'hadith', count: 2 },
    fiqh: { kind: 'existing' as const, categoryId: 'fiqh' },
  }
  it('creates one category per distinct name', () => {
    let n = 0
    const created = newCategoriesFrom(choices, () => `new-${n++}`)
    expect(created.map((c) => [c.key, c.category.id])).toEqual([
      ['hadith', 'new-0'],
      ['hadees', 'new-0'],
    ])
    expect(categoryMapFrom(choices, created)).toEqual({
      fiqh: 'fiqh',
      hadith: 'new-0',
      hadees: 'new-0',
    })
  })
  it('adds the counts to questionsPerAttempt so the sum still matches', () => {
    const config: QuizConfig = { ...defaultConfig(), categories: cats, questionsPerAttempt: 4 }
    const next = configWithNewCategories(config, [{ id: 'h', name: 'Hadith', count: 2 }])
    expect(next.questionsPerAttempt).toBe(6)
    expect(next.categories).toHaveLength(3)
    expect(configWithNewCategories(config, [])).toBe(config)
  })
})

const pq = (n: number, externalId: string | null = null): ParsedQuestion => ({
  externalId,
  categoryId: 'fiqh',
  text: { en: 'q' },
  options: { en: ['a', 'b'] },
  correctIndex: 0,
  image: null,
  active: true,
  sourceRow: n + 2,
})

describe('chunking', () => {
  it('splits above 2000 questions into several calls', () => {
    const qs = Array.from({ length: 4500 }, (_, i) => pq(i))
    expect(chunkQuestions(qs).map((c) => c.length)).toEqual([2000, 2000, 500])
    expect(chunkQuestions([])).toEqual([])
    const calls = importCalls({
      fileName: 'f.csv',
      mapping: {},
      rowsTotal: 4600,
      problemCount: 100,
      onExisting: 'skip',
      questions: qs,
    })
    expect(calls.map((c) => [c.rowsTotal, c.problemCount, c.questions.length])).toEqual([
      [4600, 100, 2000],
      [2000, 0, 2000],
      [500, 0, 500],
    ])
    expect(calls.every((c) => c.onExisting === 'skip' && c.fileName === 'f.csv')).toBe(true)
  })
})

describe('countExisting', () => {
  it('counts questions whose id is already in the bank', () => {
    expect(countExisting([pq(0, 'A'), pq(1, 'B'), pq(2, null)], new Set(['B', 'Z']))).toBe(1)
  })
})
