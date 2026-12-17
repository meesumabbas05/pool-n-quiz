import { describe, expect, it } from 'vitest'
import type { QuizConfig } from '@quiz/shared'
import { changedFields, pickConfig } from './config.js'

const base: QuizConfig = {
  title: 'T',
  slug: 'my-quiz',
  durationSec: 1200,
  questionsPerAttempt: 2,
  categories: [{ id: 'a', name: 'A', count: 2 }],
  languages: ['ur'],
  marksPerQuestion: 1,
  negativeMarking: { enabled: false, penalty: 0.25 },
  rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
  display: { shuffleOptions: true, autoSubmitAfterSwitches: 0, tabWarningText: {} },
}

describe('pickConfig', () => {
  it('keeps only known config fields', () => {
    const picked = pickConfig({ ...base, ownerUid: 'evil', lockedAt: 1, extra: 1 })
    expect(picked).toEqual(base)
  })

  it('drops unknown nested keys and non-string warning text', () => {
    const picked = pickConfig({
      ...base,
      categories: [{ id: 'a', name: 'A', count: 2, junk: 1 }],
      display: { ...base.display, tabWarningText: { ur: 'x', en: 5, fr: 'y' } },
    })
    expect(picked.categories).toEqual([{ id: 'a', name: 'A', count: 2 }])
    expect(picked.display.tabWarningText).toEqual({ ur: 'x' })
  })

  it('tolerates malformed shapes so validation can report them', () => {
    const picked = pickConfig({ title: 5, categories: 'nope', languages: null, rules: 3 })
    expect(picked.categories).toEqual([])
    expect(picked.languages).toEqual([])
    expect(picked.rules).toBeDefined()
    expect(picked.display).toBeDefined()
    expect(pickConfig(undefined).categories).toEqual([])
  })
})

describe('changedFields', () => {
  it('returns only the differing top-level fields, before and after', () => {
    const after = { ...base, title: 'New', negativeMarking: { enabled: true, penalty: 0.5 } }
    expect(changedFields(base, after)).toEqual({
      before: { title: 'T', negativeMarking: base.negativeMarking },
      after: { title: 'New', negativeMarking: after.negativeMarking },
    })
  })

  it('is empty when nothing changed', () => {
    expect(changedFields(base, structuredClone(base))).toEqual({ before: {}, after: {} })
  })
})
