import { describe, expect, it } from 'vitest'
import {
  INPUT_LIMITS,
  isInt,
  parseCredentials,
  parseDob,
  parseIdentity,
  parseSlug,
  parseTabTime,
} from './candidate-input.js'

describe('parseSlug', () => {
  it('accepts a normal slug and rejects anything else as null', () => {
    expect(parseSlug('my-quiz')).toBe('my-quiz')
    for (const bad of [
      undefined,
      null,
      5,
      {},
      [],
      '',
      'a/b',
      'x'.repeat(101),
      '.',
      '..',
      '__x__',
    ]) {
      expect(parseSlug(bad)).toBeNull()
    }
  })
})

describe('parseCredentials', () => {
  it('needs two non-empty strings of at most 200 characters', () => {
    expect(parseCredentials({ attemptId: 'q.a', attemptToken: 't' })).toEqual({
      attemptId: 'q.a',
      token: 't',
    })
    for (const bad of [
      {},
      { attemptId: 'a' },
      { attemptId: 1, attemptToken: 't' },
      { attemptId: 'a', attemptToken: {} },
      { attemptId: '', attemptToken: 't' },
      { attemptId: 'a'.repeat(201), attemptToken: 't' },
      { attemptId: 'a', attemptToken: 't'.repeat(201) },
    ]) {
      expect(parseCredentials(bad)).toBeNull()
    }
  })
})

const good = {
  language: 'ur',
  name: ' Ali ',
  fatherName: 'Khan',
  phone: '0300 1234567',
}

describe('parseIdentity', () => {
  it('normalises a good identity', () => {
    const r = parseIdentity(good, '92')
    expect(r).toEqual({
      ok: true,
      value: {
        language: 'ur',
        name: 'Ali',
        fatherName: 'Khan',
        nameNorm: 'ali',
        fatherNorm: 'khan',
        phoneNorm: '923001234567',
        backupPhone: null,
        email: null,
      },
    })
  })

  it('normalises the optional fields; empty ones count as absent', () => {
    const r = parseIdentity({ ...good, backupPhone: '+92 321 7654321', email: ' a@b.co ' }, '92')
    expect(r).toMatchObject({
      ok: true,
      value: { backupPhone: '923217654321', email: 'a@b.co' },
    })
    expect(parseIdentity({ ...good, backupPhone: '', email: null }, '92')).toMatchObject({
      ok: true,
      value: { backupPhone: null, email: null },
    })
  })

  it('reports every problem with its field', () => {
    const r = parseIdentity(
      { language: 'ur', name: ' ', fatherName: '', phone: '12', backupPhone: 'x', email: 'nope' },
      '92',
    )
    expect(r).toEqual({
      ok: false,
      errors: [
        { field: 'name', code: 'name_required' },
        { field: 'fatherName', code: 'father_name_required' },
        { field: 'phone', code: 'phone_invalid' },
        { field: 'backupPhone', code: 'backup_phone_invalid' },
        { field: 'email', code: 'email_invalid' },
      ],
    })
  })

  it('treats names that normalise to nothing as missing', () => {
    expect(parseIdentity({ ...good, name: '- . -' }, '92')).toMatchObject({
      ok: false,
      errors: [{ field: 'name', code: 'name_required' }],
    })
  })

  it('applies the length limits', () => {
    const long = 'a'.repeat(INPUT_LIMITS.name + 1)
    expect(parseIdentity({ ...good, name: long, fatherName: long }, '92')).toEqual({
      ok: false,
      errors: [
        { field: 'name', code: 'name_too_long' },
        { field: 'fatherName', code: 'father_name_too_long' },
      ],
    })
    // 100 after trimming is fine
    expect(parseIdentity({ ...good, name: ` ${'a'.repeat(100)} ` }, '92').ok).toBe(true)
    expect(parseIdentity({ ...good, phone: '0'.repeat(31) }, '92')).toMatchObject({
      ok: false,
      errors: [{ field: 'phone', code: 'phone_invalid' }],
    })
    expect(parseIdentity({ ...good, backupPhone: '0'.repeat(31) }, '92')).toMatchObject({
      ok: false,
      errors: [{ field: 'backupPhone', code: 'backup_phone_invalid' }],
    })
    expect(parseIdentity({ ...good, email: `${'a'.repeat(250)}@b.co` }, '92')).toMatchObject({
      ok: false,
      errors: [{ field: 'email', code: 'email_invalid' }],
    })
  })

  it('reports a wrong JS type as type_invalid at that field and never throws', () => {
    const odd = [5, true, {}, [], ['a']]
    for (const field of ['language', 'name', 'fatherName', 'phone'] as const) {
      for (const v of odd) {
        expect(parseIdentity({ ...good, [field]: v }, '92')).toEqual({
          ok: false,
          errors: [{ field, code: 'type_invalid' }],
        })
      }
      expect(parseIdentity({ ...good, [field]: undefined }, '92')).toMatchObject({ ok: false })
    }
    for (const field of ['backupPhone', 'email'] as const) {
      for (const v of odd) {
        expect(parseIdentity({ ...good, [field]: v }, '92')).toEqual({
          ok: false,
          errors: [{ field, code: 'type_invalid' }],
        })
      }
    }
    expect(parseIdentity({}, '92')).toMatchObject({ ok: false })
  })

  it('does not throw on a bad stored country code', () => {
    expect(parseIdentity(good, 5 as unknown as string)).toMatchObject({ ok: false })
    expect(parseIdentity(good, '+')).toMatchObject({ ok: false })
  })
})

describe('isInt and parseTabTime', () => {
  it('isInt is true only for integers', () => {
    expect(isInt(0)).toBe(true)
    expect(isInt(-3)).toBe(true)
    for (const v of [1.5, NaN, Infinity, '1', null, undefined, {}, true]) {
      expect(isInt(v)).toBe(false)
    }
  })

  it('parseTabTime accepts finite numbers in [0, 1e13]', () => {
    expect(parseTabTime(0)).toBe(0)
    expect(parseTabTime(1.5)).toBe(1.5)
    expect(parseTabTime(1e13)).toBe(1e13)
    for (const v of [-1, 1e13 + 1, NaN, Infinity, '5', null, undefined, {}]) {
      expect(parseTabTime(v)).toBeNull()
    }
  })
})

describe('parseDob', () => {
  const today = '2026-12-20'
  it('accepts a good date, trimmed', () => {
    expect(parseDob({ dob: ' 2012-03-04 ' }, today)).toEqual({ ok: true, dob: '2012-03-04' })
  })
  it('reports field dob with the validateDob code', () => {
    const code = (data: Record<string, unknown>) => {
      const r = parseDob(data, today)
      return r.ok ? null : r.error
    }
    expect(code({})).toEqual({ field: 'dob', code: 'dob_required' })
    expect(code({ dob: '' })).toEqual({ field: 'dob', code: 'dob_required' })
    expect(code({ dob: 5 })).toEqual({ field: 'dob', code: 'type_invalid' })
    expect(code({ dob: '2012-02-30' })).toEqual({ field: 'dob', code: 'dob_invalid' })
    expect(code({ dob: '2027-01-01' })).toEqual({ field: 'dob', code: 'dob_in_future' })
  })
})
