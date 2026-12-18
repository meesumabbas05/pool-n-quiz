import { describe, expect, it } from 'vitest'
import type { QuestionRow } from './question-doc.js'
import {
  addOption,
  draftFromRow,
  draftToPayload,
  emptyDraft,
  errorsFor,
  placeServerErrors,
  removeLastOption,
  validateDraft,
} from './question-form.js'

const langs = ['ur', 'en'] as const
const L = [...langs]

function valid() {
  const d = emptyDraft(L, 'fiqh')
  d.text = { ur: 'سوال', en: 'Q' }
  d.options = { ur: ['ا', 'ب'], en: ['a', 'b'] }
  return d
}

describe('drafts', () => {
  it('starts with two empty options per language', () => {
    const d = emptyDraft(L, 'c')
    expect(d.options).toEqual({ ur: ['', ''], en: ['', ''] })
    expect(d.questionId).toBeNull()
    expect(d.active).toBe(true)
  })

  it('loads an existing question, padding languages with fewer options', () => {
    const row: QuestionRow = {
      id: 'q1',
      externalId: 'E',
      categoryId: 'c',
      text: { en: 'T' },
      options: { en: ['a', 'b', 'c'] },
      correctIndex: 2,
      image: null,
      active: false,
      importBatchId: null,
    }
    const d = draftFromRow(row, L)
    expect(d).toMatchObject({ questionId: 'q1', externalId: 'E', correctIndex: 2, active: false })
    expect(d.options).toEqual({ ur: ['', '', ''], en: ['a', 'b', 'c'] })
    expect(d.text.ur).toBe('')
  })

  it('adds and removes options for every language within 2 to 6', () => {
    let d = valid()
    for (let i = 0; i < 10; i++) d = addOption(d, L)
    expect(d.options.ur).toHaveLength(6)
    expect(d.options.en).toHaveLength(6)
    d = { ...d, correctIndex: 5 }
    for (let i = 0; i < 10; i++) d = removeLastOption(d, L)
    expect(d.options.ur).toHaveLength(2)
    expect(d.correctIndex).toBe(1)
  })
})

describe('joiners in hand edits (C4)', () => {
  it('draftToPayload keeps inner joiners and drops edge ones', () => {
    const d = valid()
    d.text = { ur: ' \u200Cخوش\u200Cقسمت\u200D ', en: 'Q' }
    d.options = { ur: ['ک\u200Dر\u200C', 'ب'], en: ['a', 'b'] }
    const p = draftToPayload(d, L)
    expect(p.text.ur).toBe('خوش\u200Cقسمت')
    expect(p.options.ur).toEqual(['ک\u200Dر', 'ب'])
  })

  it('validateDraft treats joiner-only text and options as empty', () => {
    const d = valid()
    d.text = { ur: '\u200C \u200D', en: 'Q' }
    d.options = { ur: ['ا', '\u200D'], en: ['a', 'b'] }
    const codes = validateDraft(d, L, ['fiqh']).map((e) => `${e.field}:${e.code}`)
    expect(codes).toContain('text.ur:missing_question_text')
    expect(codes).toContain('options.ur.1:option_empty')
  })
})

describe('draftToPayload', () => {
  it('trims, nulls empty id/image and includes questionId only when editing', () => {
    const d = { ...valid(), externalId: ' ', image: ' ', text: { ur: ' س ', en: ' Q ' } }
    expect(draftToPayload(d, L)).toEqual({
      externalId: null,
      categoryId: 'fiqh',
      text: { ur: 'س', en: 'Q' },
      options: { ur: ['ا', 'ب'], en: ['a', 'b'] },
      correctIndex: 0,
      image: null,
      active: true,
    })
    expect(draftToPayload({ ...d, questionId: 'q9', externalId: 'E-1' }, L)).toMatchObject({
      questionId: 'q9',
      externalId: 'E-1',
    })
  })
})

describe('validateDraft', () => {
  it('accepts a valid draft', () => {
    expect(validateDraft(valid(), L, ['fiqh'])).toEqual([])
  })
  it('rejects ids Firestore reserves', () => {
    for (const id of ['.', '..', '__x__']) {
      const d = emptyDraft(L, 'fiqh')
      d.externalId = id
      expect(validateDraft(d, L, ['fiqh'])).toContainEqual({
        field: 'externalId',
        code: 'invalid_id',
      })
    }
  })

  it('reports each problem at its own field', () => {
    const d = emptyDraft(L, 'zzz')
    d.externalId = 'bad id'
    d.options = { ur: ['x', 'x'], en: ['', 'b'] }
    d.correctIndex = 5
    d.image = 'i'.repeat(1001)
    expect(validateDraft(d, L, ['fiqh'])).toEqual([
      { field: 'categoryId', code: 'unknown_category' },
      { field: 'externalId', code: 'invalid_id' },
      { field: 'text.ur', code: 'missing_question_text' },
      { field: 'options.ur.1', code: 'duplicate_option' },
      { field: 'text.en', code: 'missing_question_text' },
      { field: 'options.en.0', code: 'option_empty' },
      { field: 'correctIndex', code: 'correct_out_of_range' },
      { field: 'image', code: 'image_too_long' },
    ])
  })
  it('enforces the length limits', () => {
    const d = valid()
    d.text = { ur: 'x'.repeat(2001), en: 'Q' }
    d.options = { ur: ['ا', 'b'.repeat(501)], en: ['a', 'b'] }
    expect(validateDraft(d, L, ['fiqh'])).toEqual([
      { field: 'text.ur', code: 'text_too_long' },
      { field: 'options.ur.1', code: 'option_too_long' },
    ])
  })
})

describe('server errors', () => {
  it('places each code at its form field, unknown codes at the top', () => {
    expect(
      placeServerErrors([
        { field: 'question', code: 'unknown_category' },
        { field: 'question', code: 'text_too_long' },
        { field: 'question', code: 'duplicate_option' },
        { field: 'question', code: 'type_invalid' },
      ]),
    ).toEqual([
      { field: 'categoryId', code: 'unknown_category' },
      { field: 'text', code: 'text_too_long' },
      { field: 'options', code: 'duplicate_option' },
      { field: 'question', code: 'type_invalid' },
    ])
  })
  it('errorsFor matches a field and its sub-fields', () => {
    const e = [
      { field: 'options', code: 'a' },
      { field: 'options.ur.1', code: 'b' },
      { field: 'text', code: 'c' },
      { field: 'optionsX', code: 'd' },
    ]
    expect(errorsFor(e, 'options').map((x) => x.code)).toEqual(['a', 'b'])
  })
})
