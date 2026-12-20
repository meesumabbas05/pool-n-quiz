import { describe, expect, it } from 'vitest'
import type { ResultRow } from '@quiz/shared'
import { filterResults } from '@quiz/shared'
import { toAttemptRecord, toCandidateRecord } from './results-data.js'
import {
  ageBadge,
  effectiveFilters,
  emptyFilterState,
  findBySubmissionId,
  hasActiveAgeLimit,
  pageRows,
  parsePenalty,
  parseShortlist,
  searchingById,
  shortlistRows,
  toFilters,
  windowChoices,
} from './results-view.js'

const row = (over: Partial<ResultRow>): ResultRow => ({
  attemptId: 'a',
  candidateKey: 'k',
  name: 'N',
  fatherName: 'F',
  phoneNorm: '+92',
  language: 'en',
  windowId: null,
  status: 'submitted',
  correctCount: 0,
  wrongCount: 0,
  unansweredCount: 0,
  timeTakenSec: 0,
  tabSwitchCount: 0,
  tabAwayMs: 0,
  flags: [],
  isRedo: false,
  disqualifiedReason: null,
  score: 0,
  rank: 1,
  submissionId: null,
  dob: null,
  age: null,
  ageCheck: null,
  ...over,
})

describe('toFilters', () => {
  it('maps the empty form to the default filters (disqualified excluded)', () => {
    expect(toFilters(emptyFilterState())).toEqual({ disqualified: 'exclude' })
  })
  it('maps every control', () => {
    expect(
      toFilters({
        window: '__none__',
        language: 'ur',
        flagged: 'yes',
        redo: 'no',
        disqualified: 'only',
        minTabSwitches: '3',
        minAwaySec: '10.5',
        age: 'out_of_range',
        submissionId: ' abcd 2345 ',
      }),
    ).toEqual({
      windowId: null,
      language: 'ur',
      flagged: true,
      redo: false,
      disqualified: 'only',
      minTabSwitches: 3,
      minAwaySec: 10.5,
      ageCheck: 'out_of_range',
      submissionId: ' abcd 2345 ',
    })
    expect(toFilters({ ...emptyFilterState(), window: 'w1' }).windowId).toBe('w1')
  })
  it('ignores unreadable numbers', () => {
    const f = toFilters({ ...emptyFilterState(), minTabSwitches: 'abc', minAwaySec: '-2' })
    expect(f.minTabSwitches).toBeUndefined()
    expect(f.minAwaySec).toBeUndefined()
  })
})

describe('parseShortlist', () => {
  it('is empty when both boxes are empty', () => {
    expect(parseShortlist('', '')).toEqual({ ok: true, opts: null })
  })
  it('reads top N and cut-off', () => {
    expect(parseShortlist('10', '7.5')).toEqual({ ok: true, opts: { topN: 10, cutoffScore: 7.5 } })
    expect(parseShortlist('', '-1')).toEqual({ ok: true, opts: { cutoffScore: -1 } })
    expect(parseShortlist('0', '')).toEqual({ ok: true, opts: { topN: 0 } })
  })
  it('rejects a bad top N or cut-off', () => {
    expect(parseShortlist('1.5', '')).toEqual({ ok: false, field: 'topN' })
    expect(parseShortlist('-1', '')).toEqual({ ok: false, field: 'topN' })
    expect(parseShortlist('', 'x')).toEqual({ ok: false, field: 'cutoff' })
  })
})

describe('shortlistRows', () => {
  const rows = [
    row({ candidateKey: 'a', rank: 1, score: 9 }),
    row({ candidateKey: 'b', rank: 2, score: 8 }),
    row({ candidateKey: 'c', rank: 2, score: 8 }),
    row({ candidateKey: 'd', rank: 4, score: 5 }),
    row({ candidateKey: 'u', rank: null, score: 9, flags: ['not_graded'] }),
    row({ candidateKey: 'x', rank: null, score: 10, disqualifiedReason: 'cheat' }),
  ]
  it('never includes unranked rows (ungraded or disqualified)', () => {
    expect(shortlistRows(rows, {}).map((r) => r.candidateKey)).toEqual(['a', 'b', 'c', 'd'])
  })
  it('keeps ties at the cut by rank', () => {
    expect(shortlistRows(rows, { topN: 2 }).map((r) => r.candidateKey)).toEqual(['a', 'b', 'c'])
  })
  it('applies the cut-off score', () => {
    expect(shortlistRows(rows, { cutoffScore: 8 }).map((r) => r.candidateKey)).toEqual([
      'a',
      'b',
      'c',
    ])
  })
})

describe('windowChoices', () => {
  it('lists known windows, then windows only seen in attempts, and the manual-open choice', () => {
    const rows = [row({ windowId: 'w2' }), row({ windowId: null }), row({ windowId: 'gone' })]
    expect(windowChoices({ w1: 'Hall A', w2: 'Hall B' }, rows)).toEqual([
      { value: 'w1', label: 'Hall A' },
      { value: 'w2', label: 'Hall B' },
      { value: 'gone', label: 'gone' },
      { value: '__none__', label: 'No window (opened by hand)' },
    ])
  })
})

describe('pageRows', () => {
  const rows = Array.from({ length: 5 }, (_, i) => row({ candidateKey: `k${i}` }))
  it('slices a page and reports the page count, clamping the page number', () => {
    expect(pageRows(rows, 0, 2)).toMatchObject({ page: 0, pages: 3, total: 5 })
    expect(pageRows(rows, 2, 2).rows.map((r) => r.candidateKey)).toEqual(['k4'])
    expect(pageRows(rows, 9, 2).page).toBe(2)
    expect(pageRows(rows, -1, 2).page).toBe(0)
    expect(pageRows([], 0, 2)).toEqual({ rows: [], page: 0, pages: 1, total: 0 })
  })
})

describe('parsePenalty', () => {
  it('accepts 0 to 1000, with a decimal point', () => {
    expect(parsePenalty('0.25')).toEqual({ ok: true, penalty: 0.25 })
    expect(parsePenalty(' 0 ')).toEqual({ ok: true, penalty: 0 })
    expect(parsePenalty('1000')).toEqual({ ok: true, penalty: 1000 })
  })
  it('rejects empty, negative, text and too large values', () => {
    for (const t of ['', '-1', 'abc', '1001', '1e3']) {
      expect(parsePenalty(t)).toEqual({ ok: false })
    }
  })
})

describe('age limit helpers (Stage I)', () => {
  it('an age limit is active with an age and a date', () => {
    expect(hasActiveAgeLimit(null)).toBe(false)
    expect(hasActiveAgeLimit(undefined)).toBe(false)
    expect(hasActiveAgeLimit({ minAge: null, maxAge: null, asOf: '2027-01-01' })).toBe(false)
    expect(hasActiveAgeLimit({ minAge: 8, maxAge: null, asOf: null })).toBe(false)
    expect(hasActiveAgeLimit({ minAge: 8, maxAge: null, asOf: '2027-01-01' })).toBe(true)
    expect(hasActiveAgeLimit({ minAge: null, maxAge: 14, asOf: '2027-01-01' })).toBe(true)
  })
  it('badge text: only the three flags', () => {
    expect(ageBadge('too_young')).toBe('Too young')
    expect(ageBadge('too_old')).toBe('Too old')
    expect(ageBadge('no_dob')).toBe('No DoB')
    expect(ageBadge('ok')).toBeNull()
    expect(ageBadge(null)).toBeNull()
  })
  it('the age and ID boxes are empty by default and map to the filters', () => {
    expect(emptyFilterState()).toMatchObject({ age: '', submissionId: '' })
    expect(toFilters({ ...emptyFilterState(), submissionId: '   ' }).submissionId).toBeUndefined()
    expect(toFilters({ ...emptyFilterState(), age: 'no_dob' }).ageCheck).toBe('no_dob')
  })
})

describe('searching by submission ID (MEDIUM 1)', () => {
  const ts = (ms: number) => ({ toMillis: () => ms })
  const rec = (id: string, over: Record<string, unknown> = {}) =>
    toAttemptRecord(id, {
      candidateKey: 'k1',
      phoneNorm: '+921',
      status: 'submitted',
      language: 'en',
      createdAt: ts(10),
      submissionId: 'ABCD-2345',
      ...over,
    })
  const candidates = {
    k1: toCandidateRecord('k1', { name: 'Ali', fatherName: 'F', phoneNorm: '+921' }),
    k2: toCandidateRecord('k2', {
      name: 'Bob',
      fatherName: 'G',
      phoneNorm: '+922',
      disqualified: { reason: 'cheating' },
    }),
  }

  it('searchingById is true only for text that normalises to an ID', () => {
    const f = (submissionId: string) => ({ ...emptyFilterState(), submissionId })
    expect(searchingById(f(' abcd 2345 '))).toBe(true)
    expect(searchingById(f('ABCD'))).toBe(false)
    expect(searchingById(f(''))).toBe(false)
    expect(searchingById(f('ABCD-2340'))).toBe(false) // 0 is not in the alphabet
  })

  it('effectiveFilters: a typed ID ignores every other control, including disqualified', () => {
    const busy = {
      ...emptyFilterState(),
      window: 'w1',
      language: 'ur' as const,
      flagged: 'yes' as const,
      redo: 'no' as const,
      minTabSwitches: '3',
      age: 'ok' as const,
      submissionId: 'abcd2345',
    }
    expect(effectiveFilters(busy)).toEqual({ disqualified: 'include', submissionId: 'abcd2345' })
    // without an ID (or with text that is not one) the normal filters apply
    expect(effectiveFilters({ ...busy, submissionId: '' })).toEqual(
      toFilters({ ...busy, submissionId: '' }),
    )
    expect(effectiveFilters({ ...busy, submissionId: 'AB' })).toEqual(
      toFilters({ ...busy, submissionId: 'AB' }),
    )
  })

  it('effectiveFilters finds a disqualified ranked row that the default view hides', () => {
    const dq = row({
      attemptId: 'x',
      submissionId: 'ABCD-2345',
      rank: null,
      disqualifiedReason: 'cheating',
    })
    const s = { ...emptyFilterState(), language: 'ur' as const, submissionId: 'abcd-2345' }
    expect(filterResults([dq], toFilters(s))).toEqual([])
    expect(filterResults([dq], effectiveFilters(s))).toEqual([dq])
  })

  it('finds attempts in every state, with status words', () => {
    const records = [
      rec('a1', { status: 'submitted' }),
      rec('a2', { status: 'timed_out', createdAt: ts(20) }),
      rec('a3', { status: 'void', createdAt: ts(30) }),
      rec('a4', { status: 'void', rejectedPending: true, createdAt: ts(40) }),
      rec('a5', { status: 'pending', createdAt: ts(50) }),
      rec('a6', { status: 'approved', createdAt: ts(60) }),
      rec('a7', { status: 'in_progress', createdAt: ts(70) }),
      rec('other', { submissionId: 'WXYZ-6789' }),
      rec('old', { submissionId: undefined }),
    ]
    const found = findBySubmissionId(records, candidates, ' abcd 2345 ')!
    expect(found.map((m) => [m.attemptId, m.status])).toEqual([
      ['a1', 'Submitted'],
      ['a2', 'Timed out'],
      ['a3', 'Void'],
      ['a4', 'Void (pending name rejected)'],
      ['a5', 'Pending approval'],
      ['a6', 'Approved'],
      ['a7', 'In progress'],
    ])
    expect(found.every((m) => m.submissionId === 'ABCD-2345')).toBe(true)
  })

  it('marks disqualified attempts (attempt-level or candidate-level)', () => {
    const records = [
      rec('a1'),
      rec('a2', { disqualified: { reason: 'x' }, createdAt: ts(11) }),
      rec('a3', { candidateKey: 'k2', createdAt: ts(12) }),
    ]
    const found = findBySubmissionId(records, candidates, 'ABCD-2345')!
    expect(found.map((m) => m.disqualified)).toEqual([false, true, true])
  })

  it('returns an empty list when nothing matches, and null when the text is no ID', () => {
    expect(findBySubmissionId([rec('a1')], candidates, 'WXYZ-6789')).toEqual([])
    expect(findBySubmissionId([rec('a1')], candidates, 'ABCD')).toBeNull()
    expect(findBySubmissionId([rec('a1')], candidates, '')).toBeNull()
  })
})
