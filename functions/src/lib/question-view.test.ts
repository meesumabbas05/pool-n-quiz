import { describe, expect, it } from 'vitest'
import { parseBankDoc, toQuestionView } from './question-view.js'

describe('question view keeps Urdu joiners (C4)', () => {
  it('passes U+200C and U+200D through from the stored doc to the candidate view', () => {
    const t = 'خوش\u200Cقسمت'
    const o = 'ک\u200Dر'
    const q = parseBankDoc('q1', {
      categoryId: 'c',
      active: true,
      text: { ur: t },
      options: { ur: [o, 'ب'] },
    })
    const v = toQuestionView(q, 'ur', [0, 1])
    expect(v.text).toBe(t)
    expect(v.options).toEqual([o, 'ب'])
  })
})
