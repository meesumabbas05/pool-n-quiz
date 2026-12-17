import { describe, expect, it } from 'vitest'
import type { FieldError } from './errors.js'
import {
  attemptIdFor,
  isDocId,
  readBoolean,
  readText,
  requireQuizId,
  textValue,
} from './control-input.js'

describe('isDocId', () => {
  it('accepts plain ids up to 200 characters', () => {
    expect(isDocId('abc123')).toBe(true)
    expect(isDocId('q1.AbCdEf')).toBe(true)
    expect(isDocId('é')).toBe(true)
    expect(isDocId('a'.repeat(200))).toBe(true)
  })
  it('rejects what Firestore would refuse or what is too long', () => {
    for (const bad of [
      '',
      '.',
      '..',
      '__x__',
      'a/b',
      'a'.repeat(201),
      5,
      null,
      undefined,
      {},
      ['a'],
    ]) {
      expect(isDocId(bad)).toBe(false)
    }
  })
})

describe('requireQuizId', () => {
  it('returns a valid id and reports anything else as quiz_not_found', () => {
    expect(requireQuizId({ quizId: 'abc' })).toBe('abc')
    for (const bad of ['..', '__a__', 'a/b', '', 'x'.repeat(201), 3, null, undefined]) {
      expect(() => requireQuizId({ quizId: bad })).toThrowError(
        expect.objectContaining({ code: 'not-found', details: { code: 'quiz_not_found' } }),
      )
    }
  })
})

describe('attemptIdFor', () => {
  it('requires the <quizId>. prefix and a usable remainder', () => {
    expect(attemptIdFor('quiz1', 'quiz1.abc')).toBe('quiz1.abc')
    expect(attemptIdFor('quiz1', 'quiz2.abc')).toBeNull()
    expect(attemptIdFor('quiz1', 'quiz1.')).toBeNull()
    expect(attemptIdFor('quiz1', 'quiz1abc')).toBeNull()
    expect(attemptIdFor('quiz1', 'quiz1.a/b')).toBeNull()
    expect(attemptIdFor('quiz1', `quiz1.${'a'.repeat(200)}`)).toBeNull()
    expect(attemptIdFor('quiz1', 7)).toBeNull()
  })
})

describe('readText / textValue', () => {
  it('trims, treats absent or null as undefined and reports type and length errors', () => {
    const errors: FieldError[] = []
    expect(readText({ note: '  hi  ' }, 'note', 'note_too_long', errors)).toBe('hi')
    expect(readText({}, 'note', 'note_too_long', errors)).toBeUndefined()
    expect(readText({ note: null }, 'note', 'note_too_long', errors)).toBeUndefined()
    expect(errors).toEqual([])
    expect(readText({ note: 4 }, 'note', 'note_too_long', errors)).toBeUndefined()
    expect(readText({ note: 'x'.repeat(501) }, 'note', 'note_too_long', errors)).toBeUndefined()
    expect(readText({ note: ` ${'x'.repeat(500)} ` }, 'note', 'note_too_long', errors)).toBe(
      'x'.repeat(500),
    )
    expect(errors).toEqual([
      { field: 'note', code: 'type_invalid' },
      { field: 'note', code: 'note_too_long' },
    ])
    expect(textValue('')).toBe('')
  })
})

describe('readBoolean', () => {
  it('requires a real boolean', () => {
    const errors: FieldError[] = []
    expect(readBoolean({ disqualified: true }, 'disqualified', errors)).toBe(true)
    expect(readBoolean({ disqualified: 'true' }, 'disqualified', errors)).toBeUndefined()
    expect(readBoolean({}, 'disqualified', errors)).toBeUndefined()
    expect(errors).toEqual([
      { field: 'disqualified', code: 'type_invalid' },
      { field: 'disqualified', code: 'type_invalid' },
    ])
  })
})
