import { describe, expect, it } from 'vitest'
import { validateQuizConfig, type QuizConfig } from '@quiz/shared'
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

  it('drops unknown nested keys but keeps wrong types for validation to report', () => {
    const picked = pickConfig({
      ...base,
      categories: [{ id: 'a', name: 'A', count: 2, junk: 1 }, 7],
      negativeMarking: { enabled: { deep: 1 }, penalty: 1, junk: 1 },
      languages: 'ur',
    })
    expect(picked.categories).toEqual([{ id: 'a', name: 'A', count: 2 }, 7])
    expect(picked.negativeMarking).toEqual({ enabled: { deep: 1 }, penalty: 1 })
    expect(picked.languages).toBe('ur')
  })

  it('never throws, and validation rejects what it returns', () => {
    for (const v of [
      undefined,
      null,
      5,
      'x',
      [],
      {},
      { categories: [null, [], 'x'], rules: 3, display: [] },
    ]) {
      expect(() => pickConfig(v)).not.toThrow()
      expect(validateQuizConfig(pickConfig(v)).ok).toBe(false)
    }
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
