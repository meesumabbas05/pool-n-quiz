import { describe, expect, it } from 'vitest'
import { RESULT_COLUMNS, resultsCsv, type ResultRow } from '@quiz/shared'
import { exportFileName, resultsSheet, resultsXlsx } from './results-export.js'

const row = (over: Partial<ResultRow> = {}): ResultRow => ({
  attemptId: 'a',
  candidateKey: 'k',
  name: 'Ali',
  fatherName: 'Bilal',
  phoneNorm: '+923001234567',
  language: 'ur',
  windowId: 'w1',
  status: 'submitted',
  correctCount: 7,
  wrongCount: 2,
  unansweredCount: 1,
  timeTakenSec: 301,
  tabSwitchCount: 3,
  tabAwayMs: 12_400,
  flags: ['bank_reused', 'not_graded'],
  isRedo: true,
  disqualifiedReason: null,
  score: 6.5,
  rank: 4,
  submissionId: 'ABCD-2345',
  dob: '2015-03-04',
  age: 11,
  ageCheck: 'ok',
  ...over,
})

describe('resultsSheet', () => {
  it('has the contract header and one array per row, numbers as numbers', () => {
    const s = resultsSheet([row()], { w1: 'Hall A' })
    expect(s[0]).toEqual([...RESULT_COLUMNS])
    expect(s[1]).toEqual([
      4,
      'Ali',
      'Bilal',
      '+923001234567',
      'ur',
      'Hall A',
      6.5,
      7,
      2,
      1,
      301,
      3,
      12,
      'bank_reused; not_graded',
      'yes',
      '',
      'ABCD-2345',
      '2015-03-04',
      11,
      'ok',
    ])
  })
  it('leaves rank and window empty when null and falls back to the window id', () => {
    const s = resultsSheet(
      [row({ rank: null, windowId: null, isRedo: false, disqualifiedReason: 'cheat' })],
      {},
    )
    expect(s[1]![0]).toBe('')
    expect(s[1]![5]).toBe('')
    expect(s[1]![14]).toBe('no')
    expect(s[1]![15]).toBe('cheat')
    const none = resultsSheet(
      [row({ submissionId: null, dob: null, age: null, ageCheck: null })],
      {},
    )
    expect(none[1]!.slice(16)).toEqual(['', '', '', ''])
    expect(resultsSheet([row({ windowId: 'zz' })], {})[1]![5]).toBe('zz')
  })
  it('does not put a formula-guard apostrophe on text', () => {
    const s = resultsSheet(
      [row({ name: '=SUM(A1)', fatherName: '-x', disqualifiedReason: '@y' })],
      {},
    )
    expect(s[1]![1]).toBe('=SUM(A1)')
    expect(s[1]![2]).toBe('-x')
    expect(s[1]![15]).toBe('@y')
    // whereas the CSV protects the same values
    expect(resultsCsv([row({ name: '=SUM(A1)' })], {})).toContain("'=SUM(A1)")
  })
})

describe('resultsXlsx', () => {
  it('writes the phone and names as real text cells and numbers as numbers', async () => {
    const XLSX = await import('xlsx')
    const bytes = await resultsXlsx([row({ name: '=SUM(A1)', phoneNorm: '923001234567' })], {
      w1: 'Hall A',
    })
    const book = XLSX.read(bytes, { type: 'array' })
    const sheet = book.Sheets[book.SheetNames[0]!]!
    const at = (c: string) => sheet[c] as { t: string; v: unknown; f?: string }
    expect(at('A1')).toMatchObject({ t: 's', v: 'rank' })
    expect(at('A2')).toMatchObject({ t: 'n', v: 4 })
    expect(at('B2')).toMatchObject({ t: 's', v: '=SUM(A1)' })
    expect(at('B2').f).toBeUndefined()
    expect(at('D2')).toMatchObject({ t: 's', v: '923001234567' })
    expect(at('G2')).toMatchObject({ t: 'n', v: 6.5 })
    expect(at('F2')).toMatchObject({ t: 's', v: 'Hall A' })
  })
  it('keeps Urdu text intact', async () => {
    const XLSX = await import('xlsx')
    const bytes = await resultsXlsx([row({ name: 'علی' })], {})
    const book = XLSX.read(bytes, { type: 'array' })
    expect((book.Sheets[book.SheetNames[0]!]!['B2'] as { v: string }).v).toBe('علی')
  })
})

describe('exportFileName', () => {
  it('names files by slug and scope', () => {
    expect(exportFileName('ramzan-1', 'view', 'csv')).toBe('results-ramzan-1.csv')
    expect(exportFileName('ramzan-1', 'shortlist', 'xlsx')).toBe('results-ramzan-1-shortlist.xlsx')
  })
})
