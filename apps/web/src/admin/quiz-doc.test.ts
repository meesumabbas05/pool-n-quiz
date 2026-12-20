import { describe, expect, it } from 'vitest'
import { mergeQuizRows, toQuizRow } from './quiz-doc.js'
import { defaultConfig } from './quiz-form.js'

describe('toQuizRow', () => {
  it('extracts the config and derives locked/archived/createdAt', () => {
    const cfg = defaultConfig()
    const row = toQuizRow('q1', {
      ...cfg,
      ownerUid: 'u',
      archived: true,
      lockedAt: { toMillis: () => 5 },
      createdAt: { toMillis: () => 99 },
      extra: 1,
    })
    expect(row).toEqual({
      id: 'q1',
      config: cfg,
      archived: true,
      locked: true,
      createdAtMs: 99,
      ownerUid: 'u',
      ownerEmail: '',
      admins: [],
    })
  })

  it('treats a null lockedAt as unlocked', () => {
    const row = toQuizRow('q1', { ...defaultConfig(), archived: false, lockedAt: null })
    expect(row.locked).toBe(false)
    expect(row.archived).toBe(false)
  })
})

describe('toQuizRow age limit (Stage I)', () => {
  it('keeps a stored limit, a stored null, and leaves an old quiz without the field', () => {
    const limit = { minAge: 8, maxAge: 14, asOf: '2027-01-01' }
    expect(toQuizRow('q', { ...defaultConfig(), ageLimit: limit }).config.ageLimit).toEqual(limit)
    expect(toQuizRow('q', { ...defaultConfig(), ageLimit: null }).config.ageLimit).toBeNull()
    expect('ageLimit' in toQuizRow('q', { ...defaultConfig() }).config).toBe(false)
  })

  it('tolerates a damaged value', () => {
    const cfg = toQuizRow('q', { ...defaultConfig(), ageLimit: { minAge: '8', asOf: 5 } }).config
    expect(cfg.ageLimit).toEqual({ minAge: null, maxAge: null, asOf: null })
    expect(toQuizRow('q', { ...defaultConfig(), ageLimit: 'x' }).config.ageLimit).toBeNull()
  })
})

describe('toQuizRow co-admins', () => {
  it('reads owner email and the co-admins in order, tolerating missing fields', () => {
    const row = toQuizRow('q1', {
      ...defaultConfig(),
      ownerUid: 'o',
      ownerEmail: 'o@x.co',
      adminUids: ['a', 'b'],
      coAdmins: { a: { email: 'a@x.co' }, b: { email: 'b@x.co' } },
    })
    expect(row.ownerEmail).toBe('o@x.co')
    expect(row.admins).toEqual([
      { uid: 'a', email: 'a@x.co', verified: true },
      { uid: 'b', email: 'b@x.co', verified: true },
    ])
  })

  it('a quiz without adminUids or coAdmins has no co-admins', () => {
    expect(toQuizRow('q1', { ...defaultConfig(), ownerUid: 'o' }).admins).toEqual([])
    expect(toQuizRow('q1', { ...defaultConfig(), adminUids: ['a'] }).admins).toEqual([
      { uid: 'a', email: '', verified: true },
    ])
  })
})

describe('mergeQuizRows', () => {
  const r = (id: string, createdAtMs: number) => ({
    ...toQuizRow(id, defaultConfig()),
    createdAtMs,
  })
  it('drops duplicates by id and sorts newest first', () => {
    const merged = mergeQuizRows([r('a', 1), r('b', 5)], [r('b', 5), r('c', 3)])
    expect(merged.map((x) => x.id)).toEqual(['b', 'c', 'a'])
  })
})

describe('toQuizRow co-admin verified flag (H6)', () => {
  it('is false only when the entry says so', () => {
    const row = toQuizRow('q1', {
      ...defaultConfig(),
      adminUids: ['a', 'b'],
      coAdmins: { a: { email: 'a@x.co', verified: false }, b: { email: 'b@x.co', verified: true } },
    })
    expect(row.admins.map((x) => x.verified)).toEqual([false, true])
  })
})
