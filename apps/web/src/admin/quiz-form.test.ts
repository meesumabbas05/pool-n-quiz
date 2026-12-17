import { describe, expect, it } from 'vitest'
import { validateQuizConfig } from '@quiz/shared'
import { categorySum, defaultConfig, messageFor, sumMatches } from './quiz-form.js'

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
