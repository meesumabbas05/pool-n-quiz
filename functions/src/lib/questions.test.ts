import { describe, expect, it } from 'vitest'
import {
  parseImportInput,
  parseMapping,
  parseQuestion,
  parseQuestionId,
  quizShape,
} from './questions.js'

const shape = quizShape({
  languages: ['ur', 'en'],
  categories: [{ id: 'fiqh', name: 'Fiqh', count: 1 }, 7, null],
})
const good = () => ({
  externalId: 'Q-1',
  categoryId: 'fiqh',
  text: { ur: 'سوال', en: 'Question' },
  options: { ur: ['ا', 'ب'], en: ['a', 'b'] },
  correctIndex: 1,
  image: null,
  active: true,
  sourceRow: 5,
})
const codes = (raw: unknown) => parseQuestion(raw, 'questions[0]', shape).errors.map((e) => e.code)

describe('quizShape', () => {
  it('reads languages and category ids, ignoring junk', () => {
    expect(shape.languages).toEqual(['ur', 'en'])
    expect([...shape.categoryIds]).toEqual(['fiqh'])
    expect(quizShape({}).languages).toEqual([])
  })
})

describe('parseQuestion joiners (C4)', () => {
  const zwnj = 'خوش\u200Cقسمت'
  it('keeps inner U+200C/U+200D in text and options, drops edge joiners and other invisibles', () => {
    const r = parseQuestion(
      {
        ...good(),
        text: { ur: ' \u200C' + zwnj + '\u200D ', en: 'a\u200Db\u200Bc' },
        options: { ur: [zwnj, '\u200Dک\u200Dر\u200C'], en: ['x\u200Cy', 'z'] },
      },
      'q',
      shape,
    )
    expect(r.errors).toEqual([])
    expect(r.question!.text).toEqual({ ur: zwnj, en: 'a\u200Dbc' })
    expect(r.question!.options).toEqual({ ur: [zwnj, 'ک\u200Dر'], en: ['x\u200Cy', 'z'] })
  })

  it('counts joiner-only text and options as empty', () => {
    expect(codes({ ...good(), text: { ur: '\u200C \u200D', en: 'Q' } })).toEqual([
      'missing_question_text',
    ])
    expect(codes({ ...good(), options: { ur: ['ا', ' \u200C'], en: ['a', 'b'] } })).toEqual([
      'option_empty',
    ])
  })
})

describe('parseQuestion', () => {
  it('accepts a valid question and keeps only known fields', () => {
    const r = parseQuestion({ ...good(), extra: 1, text: { ...good().text, ro: 'x' } }, 'q', shape)
    expect(r.errors).toEqual([])
    expect(r.question).toEqual({
      externalId: 'Q-1',
      categoryId: 'fiqh',
      text: { ur: 'سوال', en: 'Question' },
      options: { ur: ['ا', 'ب'], en: ['a', 'b'] },
      correctIndex: 1,
      image: null,
      active: true,
    })
  })

  it('never throws on odd JSON and reports type_invalid at the given field', () => {
    for (const v of [undefined, null, 5, 'x', [], true]) {
      expect(parseQuestion(v, 'questions[2]', shape).errors).toEqual([
        { field: 'questions[2]', code: 'type_invalid' },
      ])
    }
    const weird = {
      externalId: 5,
      categoryId: {},
      text: [],
      options: 'x',
      correctIndex: '1',
      image: 3,
      active: 'yes',
    }
    expect(codes(weird)).toEqual(['type_invalid'])
    for (const k of Object.keys(good())) {
      expect(() => parseQuestion({ ...good(), [k]: { deep: [null] } }, 'f', shape)).not.toThrow()
    }
  })

  it('checks category, ids and text per enabled language', () => {
    expect(codes({ ...good(), categoryId: 'nope' })).toEqual(['unknown_category'])
    expect(codes({ ...good(), externalId: 'bad id' })).toEqual(['invalid_id'])
    for (const id of ['.', '..', '__x__']) {
      expect(codes({ ...good(), externalId: id })).toEqual(['invalid_id'])
    }
    expect(codes({ ...good(), text: { ur: 'x' } })).toEqual(['missing_question_text'])
    expect(codes({ ...good(), text: { ur: 'x', en: '  ' } })).toEqual(['missing_question_text'])
    expect(codes({ ...good(), text: { ur: 'x', en: 5 } })).toEqual(['type_invalid'])
  })

  it('checks option counts, equality of lengths, duplicates and the correct index', () => {
    expect(codes({ ...good(), options: { ur: ['a'], en: ['a'] } })).toEqual([
      'too_few_options',
      'correct_out_of_range',
    ])
    expect(
      codes({ ...good(), options: { ur: 'abcdefg'.split(''), en: 'abcdefg'.split('') } }),
    ).toEqual(['too_many_options'])
    expect(codes({ ...good(), options: { ur: ['a', 'b', 'c'], en: ['a', 'b'] } })).toEqual([
      'option_count_mismatch',
    ])
    expect(codes({ ...good(), options: { ur: ['a', 'a'], en: ['a', 'b'] } })).toEqual([
      'duplicate_option',
    ])
    expect(codes({ ...good(), options: { ur: ['a', ' '], en: ['a', 'b'] } })).toEqual([
      'option_empty',
    ])
    expect(codes({ ...good(), correctIndex: 2 })).toEqual(['correct_out_of_range'])
    expect(codes({ ...good(), correctIndex: -1 })).toEqual(['correct_out_of_range'])
    expect(codes({ ...good(), correctIndex: 0.5 })).toEqual(['type_invalid'])
    expect(codes({ ...good(), options: { ur: ['a', 'b'] } })).toContain('too_few_options')
  })

  it('enforces the size limits', () => {
    expect(codes({ ...good(), text: { ur: 'x'.repeat(2001), en: 'y' } })).toEqual(['text_too_long'])
    expect(
      parseQuestion({ ...good(), text: { ur: 'x'.repeat(2000), en: 'y' } }, 'f', shape).errors,
    ).toEqual([])
    expect(codes({ ...good(), options: { ur: ['a', 'x'.repeat(501)], en: ['a', 'b'] } })).toEqual([
      'option_too_long',
    ])
    expect(codes({ ...good(), image: 'x'.repeat(1001) })).toEqual(['image_too_long'])
  })

  it('checks image and active types; empty image becomes null', () => {
    expect(codes({ ...good(), active: 1 })).toEqual(['type_invalid'])
    expect(codes({ ...good(), image: 5 })).toEqual(['type_invalid'])
    expect(parseQuestion({ ...good(), image: '  ' }, 'f', shape).question!.image).toBeNull()
    expect(
      parseQuestion({ ...good(), externalId: undefined }, 'f', shape).question!.externalId,
    ).toBeNull()
  })
})

describe('parseQuestionId', () => {
  it('accepts absent, valid; rejects wrong types and patterns', () => {
    expect(parseQuestionId(undefined, 'f').id).toBeNull()
    expect(parseQuestionId('A-1', 'f').id).toBe('A-1')
    expect(parseQuestionId(1, 'f').errors).toEqual([{ field: 'f', code: 'type_invalid' }])
    expect(parseQuestionId('a/b', 'f').errors).toEqual([{ field: 'f', code: 'invalid_id' }])
    for (const id of ['.', '..', '__x__']) {
      expect(parseQuestionId(id, 'f').errors).toEqual([{ field: 'f', code: 'invalid_id' }])
    }
  })
})

describe('parseMapping', () => {
  it('accepts known keys with column or fixed sources', () => {
    expect(parseMapping({ category: { fixed: 'Fiqh' }, question_ur: { column: 2 } })).toEqual({
      mapping: { category: { fixed: 'Fiqh' }, question_ur: { column: 2 } },
      errors: [],
    })
  })
  it('rejects unknown keys, bad columns and long fixed values, and never throws', () => {
    const codesOf = (v: unknown) => parseMapping(v).errors.map((e) => e.code)
    expect(codesOf({ nope: { column: 1 } })).toEqual(['type_invalid'])
    expect(codesOf({ category: { column: -1 } })).toEqual(['type_invalid'])
    expect(codesOf({ category: { column: 1.5 } })).toEqual(['type_invalid'])
    expect(codesOf({ category: { fixed: 5 } })).toEqual(['type_invalid'])
    expect(codesOf({ category: 'x' })).toEqual(['type_invalid'])
    expect(codesOf({ category: { fixed: 'x'.repeat(201) } })).toEqual(['text_too_long'])
    expect(codesOf('x')).toEqual(['type_invalid'])
    expect(codesOf(null)).toEqual(['type_invalid'])
    expect(codesOf({ __proto__: { x: 1 }, constructor: { column: 1 } })).toEqual(['type_invalid'])
  })
})

describe('parseImportInput', () => {
  const ok = {
    fileName: 'a.csv',
    mapping: {},
    rowsTotal: 3,
    problemCount: 0,
    onExisting: 'skip',
    questions: [],
  }
  it('accepts a valid input', () => {
    expect(parseImportInput(ok).errors).toEqual([])
    expect(parseImportInput(ok).input).toMatchObject({ onExisting: 'skip', rowsTotal: 3 })
  })
  it('reports each bad field by name', () => {
    const r = parseImportInput({
      fileName: 'x'.repeat(201),
      mapping: [],
      rowsTotal: -1,
      problemCount: 1.5,
      onExisting: 'replace',
      questions: {},
    })
    expect(r.errors).toEqual([
      { field: 'fileName', code: 'file_name_too_long' },
      { field: 'mapping', code: 'type_invalid' },
      { field: 'rowsTotal', code: 'type_invalid' },
      { field: 'problemCount', code: 'type_invalid' },
      { field: 'onExisting', code: 'type_invalid' },
      { field: 'questions', code: 'type_invalid' },
    ])
    expect(parseImportInput({ ...ok, fileName: 5 }).errors).toEqual([
      { field: 'fileName', code: 'type_invalid' },
    ])
    expect(parseImportInput({ ...ok, rowsTotal: 1_000_001 }).errors).toHaveLength(1)
    expect(parseImportInput({}).errors.length).toBeGreaterThan(0)
  })
})
