import { describe, expect, it } from 'vitest'
import { bankPanel, toBatchRow, toQuestionRow } from './question-doc.js'

describe('toQuestionRow', () => {
  it('maps a stored question and tolerates missing fields', () => {
    expect(
      toQuestionRow('q1', {
        externalId: 'E1',
        categoryId: 'c',
        text: { en: 'T' },
        options: { en: ['a', 'b'] },
        correctIndex: 1,
        image: 'x.png',
        active: false,
        importBatchId: 'b1',
      }),
    ).toEqual({
      id: 'q1',
      externalId: 'E1',
      categoryId: 'c',
      text: { en: 'T' },
      options: { en: ['a', 'b'] },
      correctIndex: 1,
      image: 'x.png',
      active: false,
      importBatchId: 'b1',
    })
    const bare = toQuestionRow('q2', {})
    expect(bare).toMatchObject({ externalId: 'q2', active: true, image: null, importBatchId: null })
  })
})

describe('toBatchRow', () => {
  it('counts ids instead of loading them', () => {
    const row = toBatchRow('b1', {
      fileName: 'f.csv',
      rowsTotal: 5,
      rowsImported: 3,
      problemCount: 2,
      createdIds: ['a', 'b'],
      updatedIds: ['c'],
      undone: true,
      createdAt: { toMillis: () => 42 },
    })
    expect(row).toEqual({
      id: 'b1',
      fileName: 'f.csv',
      rowsTotal: 5,
      rowsImported: 3,
      problemCount: 2,
      created: 2,
      updated: 1,
      undone: true,
      createdAtMs: 42,
    })
    expect(toBatchRow('b2', {})).toMatchObject({ created: 0, updated: 0, undone: false })
  })
})

describe('bankPanel (FR-3)', () => {
  const config = {
    categories: [
      { id: 'a', name: 'Fiqh', count: 3 },
      { id: 'b', name: 'Seerah', count: 2 },
    ],
    rules: { newNameOnSamePhone: 'auto' as const, autoNamesPerPhone: 3, defaultCountryCode: '92' },
  }
  const qs = (cat: string, n: number, active = true) =>
    Array.from({ length: n }, () => ({ categoryId: cat, active }))

  it('compares the active bank with count x names per phone and flags short banks', () => {
    const rows = bankPanel(config, [...qs('a', 9), ...qs('a', 4, false), ...qs('b', 5)])
    expect(rows).toEqual([
      { category: config.categories[0], active: 9, inactive: 4, needed: 9, warning: false },
      { category: config.categories[1], active: 5, inactive: 0, needed: 6, warning: true },
    ])
  })

  it('an empty bank warns for every category', () => {
    expect(bankPanel(config, []).every((r) => r.warning && r.active === 0)).toBe(true)
  })

  it('ignores questions of unknown categories', () => {
    expect(bankPanel(config, qs('zzz', 50)).every((r) => r.active === 0)).toBe(true)
  })
})
