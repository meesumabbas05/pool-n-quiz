import { describe, expect, it } from 'vitest'
import type { AgeLimit } from './dob.js'
import {
  RESULT_COLUMNS,
  buildResultRows,
  filterResults,
  groupByPhone,
  resultsCsv,
  type ResultRow,
} from './results.js'

type In = Parameters<typeof buildResultRows>[0]['attempts'][number]

const att = (o: Partial<In> & { attemptId: string; candidateKey: string }): In => ({
  status: 'submitted',
  finishedAt: 1000,
  correctCount: 0,
  wrongCount: 0,
  unansweredCount: 0,
  timeTakenSec: 100,
  attemptDisqualified: false,
  candidateDisqualified: false,
  language: 'ur',
  windowId: null,
  tabSwitchCount: 0,
  tabAwayMs: 0,
  flags: [],
  isRedo: false,
  attemptDisqualifiedReason: null,
  gradedAt: 5000,
  dob: null,
  submissionId: null,
  ...o,
})
const cand = (name: string, phoneNorm = '923001111111', dq: string | null = null) => ({
  name,
  fatherName: `${name} father`,
  phoneNorm,
  disqualifiedReason: dq,
})
const settings = { marksPerQuestion: 1, negativeMarking: { enabled: false, penalty: 0.25 } }

describe('buildResultRows', () => {
  it('ranks counting attempts, then lists disqualified ones with rank null', () => {
    const rows = buildResultRows({
      attempts: [
        att({ attemptId: 'a1', candidateKey: 'k1', correctCount: 5 }),
        att({ attemptId: 'a2', candidateKey: 'k2', correctCount: 9 }),
        att({
          attemptId: 'a3',
          candidateKey: 'k3',
          correctCount: 10,
          attemptDisqualifiedReason: 'cheat',
        }),
        att({ attemptId: 'a4', candidateKey: 'k4', correctCount: 10 }),
        att({ attemptId: 'a5', candidateKey: 'k5', correctCount: 2 }),
      ],
      candidates: {
        k1: cand('One'),
        k2: cand('Two'),
        k3: cand('Three'),
        k4: cand('Four', '923002222222', 'phone cheat'),
        k5: cand('Five', '923005555555', 'also'),
      },
      settings,
    })
    expect(rows.map((r) => [r.candidateKey, r.rank])).toEqual([
      ['k2', 1],
      ['k1', 2],
      ['k3', null],
      ['k4', null],
      ['k5', null],
    ])
    expect(rows.map((r) => r.disqualifiedReason)).toEqual([
      null,
      null,
      'cheat',
      'phone cheat',
      'also',
    ])
    expect(rows[2]!.score).toBe(10)
    expect(rows[0]).toMatchObject({
      name: 'Two',
      fatherName: 'Two father',
      phoneNorm: '923001111111',
    })
  })

  it('prefers the attempt reason over the candidate reason', () => {
    const [r] = buildResultRows({
      attempts: [att({ attemptId: 'a1', candidateKey: 'k1', attemptDisqualifiedReason: 'A' })],
      candidates: { k1: cand('One', '9230', 'C') },
      settings,
    })
    expect(r!.disqualifiedReason).toBe('A')
  })

  it('counts only the latest finished attempt per candidate and skips unfinished ones', () => {
    const rows = buildResultRows({
      attempts: [
        att({ attemptId: 'a1', candidateKey: 'k1', correctCount: 9, finishedAt: 100 }),
        att({
          attemptId: 'a2',
          candidateKey: 'k1',
          correctCount: 3,
          finishedAt: 200,
          isRedo: true,
        }),
        att({ attemptId: 'a3', candidateKey: 'k2', status: 'void' }),
      ],
      candidates: { k1: cand('One'), k2: cand('Two') },
      settings,
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ attemptId: 'a2', score: 3, isRedo: true })
  })

  it('applies negative marking and breaks ties like rankAttempts', () => {
    const rows = buildResultRows({
      attempts: [
        att({
          attemptId: 'a1',
          candidateKey: 'k1',
          correctCount: 4,
          wrongCount: 2,
          timeTakenSec: 50,
        }),
        att({
          attemptId: 'a2',
          candidateKey: 'k2',
          correctCount: 3,
          wrongCount: 0,
          timeTakenSec: 90,
        }),
        att({
          attemptId: 'a3',
          candidateKey: 'k3',
          correctCount: 3,
          wrongCount: 0,
          timeTakenSec: 60,
        }),
      ],
      candidates: { k1: cand('1'), k2: cand('2'), k3: cand('3') },
      settings: { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 0.5 } },
    })
    expect(rows.map((r) => [r.candidateKey, r.score, r.rank])).toEqual([
      ['k1', 3, 1],
      ['k3', 3, 2],
      ['k2', 3, 3],
    ])
  })

  it('puts ungraded counting attempts after the ranked rows, without shifting ranks', () => {
    const rows = buildResultRows({
      attempts: [
        att({ attemptId: 'a1', candidateKey: 'k1', correctCount: 5 }),
        att({
          attemptId: 'a2',
          candidateKey: 'k2',
          correctCount: 99,
          gradedAt: null,
          flags: ['bank_reused'],
        }),
        att({
          attemptId: 'a3',
          candidateKey: 'k3',
          correctCount: 9,
          attemptDisqualifiedReason: 'cheat',
        }),
        att({ attemptId: 'a4', candidateKey: 'k4', correctCount: 2 }),
      ],
      candidates: { k1: cand('1'), k2: cand('2'), k3: cand('3'), k4: cand('4') },
      settings,
    })
    expect(rows.map((r) => [r.candidateKey, r.rank])).toEqual([
      ['k1', 1],
      ['k4', 2],
      ['k2', null],
      ['k3', null],
    ])
    expect(rows[2]!.flags).toEqual(['bank_reused', 'not_graded'])
    expect(rows[0]!.flags).toEqual([])
    expect(rows[3]!.flags).toEqual([])
  })

  it('an ungraded redo is still the latest attempt and hides the older graded one', () => {
    const rows = buildResultRows({
      attempts: [
        att({ attemptId: 'a1', candidateKey: 'k1', correctCount: 9, finishedAt: 100 }),
        att({
          attemptId: 'a2',
          candidateKey: 'k1',
          correctCount: 1,
          finishedAt: 200,
          gradedAt: null,
          isRedo: true,
        }),
      ],
      candidates: { k1: cand('1') },
      settings,
    })
    expect(rows).toHaveLength(1)
    expect(rows[0]).toMatchObject({ attemptId: 'a2', rank: null, flags: ['not_graded'] })
  })

  it('orders ungraded rows by score (with negative marking) then key, and still computes the score', () => {
    const rows = buildResultRows({
      attempts: [
        att({
          attemptId: 'a1',
          candidateKey: 'k1',
          correctCount: 4,
          wrongCount: 4,
          gradedAt: null,
        }),
        att({ attemptId: 'a2', candidateKey: 'k2', correctCount: 3, gradedAt: null }),
        att({ attemptId: 'a3', candidateKey: 'k3', correctCount: 3, gradedAt: null }),
        att({ attemptId: 'a4', candidateKey: 'k4', correctCount: 1, wrongCount: 1 }),
      ],
      candidates: { k1: cand('1'), k2: cand('2'), k3: cand('3'), k4: cand('4') },
      settings: { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 0.5 } },
    })
    expect(rows.map((r) => [r.candidateKey, r.score, r.rank])).toEqual([
      ['k4', 0.5, 1],
      ['k2', 3, null],
      ['k3', 3, null],
      ['k1', 2, null],
    ])
  })

  it('an ungraded disqualified attempt stays among the disqualified rows', () => {
    const rows = buildResultRows({
      attempts: [
        att({
          attemptId: 'a1',
          candidateKey: 'k1',
          gradedAt: null,
          attemptDisqualifiedReason: 'x',
        }),
        att({ attemptId: 'a2', candidateKey: 'k2', gradedAt: null }),
      ],
      candidates: { k1: cand('1'), k2: cand('2') },
      settings,
    })
    expect(rows.map((r) => r.candidateKey)).toEqual(['k2', 'k1'])
    expect(rows[1]!.disqualifiedReason).toBe('x')
  })

  it('returns nothing for no attempts', () => {
    expect(buildResultRows({ attempts: [], candidates: {}, settings })).toEqual([])
  })
})

const row = (o: Partial<ResultRow> & { attemptId: string }): ResultRow => ({
  candidateKey: o.attemptId,
  name: 'N',
  fatherName: 'F',
  phoneNorm: '923001111111',
  language: 'ur',
  windowId: null,
  status: 'submitted',
  correctCount: 1,
  wrongCount: 0,
  unansweredCount: 0,
  timeTakenSec: 10,
  tabSwitchCount: 0,
  tabAwayMs: 0,
  flags: [],
  isRedo: false,
  disqualifiedReason: null,
  score: 1,
  rank: 1,
  submissionId: null,
  dob: null,
  age: null,
  ageCheck: null,
  ...o,
})

describe('filterResults', () => {
  const rows = [
    row({ attemptId: 'a', windowId: 'w1', language: 'ur', rank: 1 }),
    row({ attemptId: 'b', windowId: null, language: 'en', flags: ['bank_reused'], rank: 2 }),
    row({
      attemptId: 'c',
      windowId: 'w1',
      isRedo: true,
      tabSwitchCount: 3,
      tabAwayMs: 12_000,
      rank: 3,
    }),
    row({ attemptId: 'd', rank: null, disqualifiedReason: 'x' }),
  ]
  const ids = (f: Parameters<typeof filterResults>[1]) =>
    filterResults(rows, f).map((r) => r.attemptId)

  it('excludes disqualified rows by default and supports include / only', () => {
    expect(ids({})).toEqual(['a', 'b', 'c'])
    expect(ids({ disqualified: 'include' })).toEqual(['a', 'b', 'c', 'd'])
    expect(ids({ disqualified: 'only' })).toEqual(['d'])
  })
  it('filters by window, with null meaning no window', () => {
    expect(ids({ windowId: 'w1' })).toEqual(['a', 'c'])
    expect(ids({ windowId: null })).toEqual(['b'])
    expect(ids({ windowId: undefined })).toEqual(['a', 'b', 'c'])
  })
  it('filters by language, flagged, redo, tab switches and away seconds', () => {
    expect(ids({ language: 'en' })).toEqual(['b'])
    expect(ids({ flagged: true })).toEqual(['b'])
    expect(ids({ flagged: false })).toEqual(['a', 'c'])
    expect(ids({ redo: true })).toEqual(['c'])
    expect(ids({ redo: false })).toEqual(['a', 'b'])
    expect(ids({ minTabSwitches: 3 })).toEqual(['c'])
    expect(ids({ minAwaySec: 12 })).toEqual(['c'])
    expect(ids({ minAwaySec: 13 })).toEqual([])
  })
  it('requires every filter to hold and keeps ranks', () => {
    expect(ids({ windowId: 'w1', redo: true })).toEqual(['c'])
    expect(filterResults(rows, { language: 'en' })[0]!.rank).toBe(2)
  })
})

describe('filterResults with ungraded rows', () => {
  it('does not treat an ungraded row as disqualified', () => {
    const rows = [
      row({ attemptId: 'a', rank: null, flags: ['not_graded'] }),
      row({ attemptId: 'b', rank: null, disqualifiedReason: 'x' }),
    ]
    expect(filterResults(rows, {}).map((r) => r.attemptId)).toEqual(['a'])
    expect(filterResults(rows, { disqualified: 'only' }).map((r) => r.attemptId)).toEqual(['b'])
    expect(filterResults(rows, { flagged: true }).map((r) => r.attemptId)).toEqual(['a'])
  })
})

describe('groupByPhone', () => {
  it('ignores rows with an empty phone', () => {
    const rows = [row({ attemptId: 'a', phoneNorm: '' }), row({ attemptId: 'b', phoneNorm: '' })]
    expect(groupByPhone(rows)).toEqual([])
  })
  it('keeps phones with two or more rows, ordered by phone, rows in input order', () => {
    const rows = [
      row({ attemptId: 'a', phoneNorm: '92300222' }),
      row({ attemptId: 'b', phoneNorm: '92300111' }),
      row({ attemptId: 'c', phoneNorm: '92300222' }),
      row({ attemptId: 'd', phoneNorm: '92300333' }),
      row({ attemptId: 'e', phoneNorm: '92300111' }),
      row({ attemptId: 'f', phoneNorm: '92300222' }),
    ]
    expect(groupByPhone(rows).map((g) => [g.phoneNorm, g.rows.map((r) => r.attemptId)])).toEqual([
      ['92300111', ['b', 'e']],
      ['92300222', ['a', 'c', 'f']],
    ])
    expect(groupByPhone([])).toEqual([])
  })
})

describe('resultsCsv', () => {
  const BOM = '﻿'
  const header = RESULT_COLUMNS.join(',')

  it('has the contract columns', () => {
    expect([...RESULT_COLUMNS]).toEqual([
      'rank',
      'name',
      'father_name',
      'phone',
      'language',
      'window',
      'score',
      'correct',
      'wrong',
      'unanswered',
      'time_taken_sec',
      'tab_switches',
      'tab_away_sec',
      'flags',
      'redo',
      'disqualified_reason',
      'submission_id',
      'dob',
      'age',
      'age_check',
    ])
  })

  it('writes BOM, header, CRLF rows and the column formats', () => {
    const csv = resultsCsv(
      [
        row({
          attemptId: 'a',
          rank: 1,
          name: 'علی',
          fatherName: 'خان',
          windowId: 'w1',
          score: 7.5,
          correctCount: 8,
          wrongCount: 1,
          unansweredCount: 1,
          timeTakenSec: 300,
          tabSwitchCount: 2,
          tabAwayMs: 12_500,
          flags: ['bank_reused', 'auto_submitted_switches'],
          isRedo: true,
        }),
        row({
          attemptId: 'b',
          rank: null,
          windowId: null,
          disqualifiedReason: 'cheated',
          score: 3,
        }),
        row({ attemptId: 'c', rank: 2, windowId: 'w9' }),
      ],
      { w1: 'Hall A' },
    )
    expect(csv.startsWith(BOM + header + '\r\n')).toBe(true)
    const lines = csv.slice(1).split('\r\n')
    expect(lines[1]).toBe(
      '1,علی,خان,923001111111,ur,Hall A,7.5,8,1,1,300,2,13,bank_reused; auto_submitted_switches,yes,,,,,',
    )
    expect(lines[2]).toBe(',N,F,923001111111,ur,,3,1,0,0,10,0,0,,no,cheated,,,,')
    expect(lines[3]).toBe('2,N,F,923001111111,ur,w9,1,1,0,0,10,0,0,,no,,,,,')
    expect(lines).toHaveLength(4)
  })

  it('quotes commas, quotes and line breaks', () => {
    const csv = resultsCsv([row({ attemptId: 'a', name: 'A, "B"', fatherName: 'x\ny' })], {})
    expect(csv).toContain('1,"A, ""B""","x\ny",')
  })

  it('neutralises spreadsheet formulas in text cells but leaves numbers alone', () => {
    const csv = resultsCsv(
      [
        row({
          attemptId: 'a',
          name: '=SUM(A1)',
          fatherName: '+1',
          disqualifiedReason: '@x',
          score: -1.5,
        }),
        row({ attemptId: 'b', name: '-2', fatherName: 'ok' }),
      ],
      {},
    )
    const lines = csv.slice(1).split('\r\n')
    expect(lines[1]).toBe("1,'=SUM(A1),'+1,923001111111,ur,,-1.5,1,0,0,10,0,0,,no,'@x,,,,")
    expect(lines[2]!.split(',')[1]).toBe("'-2")
  })

  it('writes the not_graded flag with empty rank', () => {
    const csv = resultsCsv(
      [row({ attemptId: 'a', rank: null, flags: ['bank_reused', 'not_graded'] })],
      {},
    )
    expect(csv.slice(1).split('\r\n')[1]).toBe(
      ',N,F,923001111111,ur,,1,1,0,0,10,0,0,bank_reused; not_graded,no,,,,,',
    )
  })

  it('writes just the header for no rows', () => {
    expect(resultsCsv([], {})).toBe(BOM + header)
  })
})

describe('Stage I: dob, age and submission ID in results', () => {
  const limit = { minAge: 8, maxAge: 14, asOf: '2027-01-01' }
  const build = (ageLimit?: AgeLimit | null) =>
    buildResultRows({
      attempts: [
        att({
          attemptId: 'a1',
          candidateKey: 'k1',
          correctCount: 5,
          dob: '2019-01-01',
          submissionId: 'ABCD-2345',
        }),
        att({ attemptId: 'a2', candidateKey: 'k2', correctCount: 9, dob: '2019-01-02' }),
        att({ attemptId: 'a3', candidateKey: 'k3', correctCount: 3, dob: '2000-01-01' }),
        att({ attemptId: 'a4', candidateKey: 'k4', correctCount: 1, dob: null }),
        att({ attemptId: 'a5', candidateKey: 'k5', correctCount: 2, dob: '2015-06-06' }),
      ],
      candidates: {
        k1: cand('One'),
        k2: cand('Two'),
        k3: cand('Three'),
        k4: cand('Four'),
        k5: cand('Five'),
      },
      settings,
      ageLimit,
    })
  const by = (rows: ResultRow[], k: string) => rows.find((r) => r.candidateKey === k)!

  it('adds dob, age, ageCheck and submissionId without changing rank or flags', () => {
    const rows = build(limit)
    expect(by(rows, 'k1')).toMatchObject({
      dob: '2019-01-01',
      age: 8,
      ageCheck: 'ok',
      submissionId: 'ABCD-2345',
    })
    expect(by(rows, 'k2')).toMatchObject({ age: 7, ageCheck: 'too_young', submissionId: null })
    expect(by(rows, 'k3')).toMatchObject({ age: 27, ageCheck: 'too_old' })
    expect(by(rows, 'k4')).toMatchObject({ dob: null, age: null, ageCheck: 'no_dob' })
    expect(rows.map((r) => r.candidateKey)).toEqual(build(null).map((r) => r.candidateKey))
    expect(rows.map((r) => r.rank)).toEqual(build(null).map((r) => r.rank))
    expect(rows.every((r) => r.flags.length === 0)).toBe(true)
  })

  it('without a limit the age is null and the check is null', () => {
    for (const rows of [build(), build(null), build({ minAge: null, maxAge: null, asOf: null })]) {
      expect(rows.every((r) => r.age === null && r.ageCheck === null)).toBe(true)
    }
  })

  it('asOf with no ages still shows the age but checks nothing', () => {
    const rows = build({ minAge: null, maxAge: null, asOf: '2027-01-01' })
    expect(by(rows, 'k1')).toMatchObject({ age: 8, ageCheck: null })
  })

  it('filters by ageCheck', () => {
    const rows = build(limit)
    const ids = (f: Parameters<typeof filterResults>[1]) =>
      filterResults(rows, f)
        .map((r) => r.candidateKey)
        .sort()
    expect(ids({ ageCheck: 'out_of_range' })).toEqual(['k2', 'k3'])
    expect(ids({ ageCheck: 'ok' })).toEqual(['k1', 'k5'])
    expect(ids({ ageCheck: 'no_dob' })).toEqual(['k4'])
    expect(ids({})).toHaveLength(5)
    const none = build(null)
    expect(filterResults(none, { ageCheck: 'ok' })).toEqual([])
    expect(filterResults(none, { ageCheck: 'out_of_range' })).toEqual([])
    expect(filterResults(none, { ageCheck: 'no_dob' })).toEqual([])
  })

  it('filters by submissionId, normalising the input', () => {
    const rows = build(limit)
    for (const q of ['ABCD-2345', 'abcd2345', ' abcd 2345 ']) {
      expect(filterResults(rows, { submissionId: q }).map((r) => r.candidateKey)).toEqual(['k1'])
    }
    expect(filterResults(rows, { submissionId: 'ABCD' })).toEqual([])
    expect(filterResults(rows, { submissionId: '' })).toEqual([])
    expect(filterResults(rows, { submissionId: 'ZZZZ-ZZZZ' })).toEqual([])
  })

  it('writes the new CSV cells and protects text', () => {
    const csv = resultsCsv(
      [
        row({
          attemptId: 'a',
          submissionId: 'ABCD-2345',
          dob: '2019-01-01',
          age: 8,
          ageCheck: 'ok',
        }),
        row({ attemptId: 'b', submissionId: '=ABCD', dob: null, age: null, ageCheck: null }),
        row({ attemptId: 'c', ageCheck: 'too_young', age: 7, dob: '2019-01-02' }),
        row({ attemptId: 'd', ageCheck: 'no_dob' }),
      ],
      {},
    )
    const lines = csv.slice(1).split('\r\n')
    expect(lines[1]!.endsWith(',ABCD-2345,2019-01-01,8,ok')).toBe(true)
    expect(lines[2]!.endsWith(",'=ABCD,,,")).toBe(true)
    expect(lines[3]!.endsWith(',,2019-01-02,7,too_young')).toBe(true)
    expect(lines[4]!.endsWith(',,,,no_dob')).toBe(true)
  })
})
