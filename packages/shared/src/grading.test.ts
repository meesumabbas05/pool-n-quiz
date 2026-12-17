import { describe, expect, it } from 'vitest'
import {
  computeScore,
  gradeAttempt,
  rankAttempts,
  selectCountingAttempts,
  shortlist,
  type AttemptSummary,
} from './grading.js'

describe('gradeAttempt', () => {
  const correct = { q1: 0, q2: 2, q3: 1, q4: 3 }
  it('grades correct, wrong and unanswered', () => {
    const r = gradeAttempt(
      ['q1', 'q2', 'q3', 'q4'],
      { q1: { selectedIndex: 0 }, q2: { selectedIndex: 1 }, q3: { selectedIndex: null } },
      correct,
    )
    expect(r).toEqual({
      results: { q1: 'correct', q2: 'wrong', q3: 'unanswered', q4: 'unanswered' },
      correctCount: 1,
      wrongCount: 1,
      unansweredCount: 2,
    })
  })
  it('treats undefined answer entries as unanswered', () => {
    const r = gradeAttempt(['q1'], { q1: undefined }, correct)
    expect(r.results).toEqual({ q1: 'unanswered' })
  })
  it('index 0 is a real answer, not unanswered', () => {
    const r = gradeAttempt(['q1'], { q1: { selectedIndex: 0 } }, { q1: 0 })
    expect(r.results.q1).toBe('correct')
  })
  it('grades only ids in questionIds', () => {
    const r = gradeAttempt(['q1'], { q1: { selectedIndex: 0 }, q2: { selectedIndex: 2 } }, correct)
    expect(Object.keys(r.results)).toEqual(['q1'])
    expect(r.correctCount).toBe(1)
    expect(r.wrongCount + r.unansweredCount).toBe(0)
  })
  it('counts add up to the number of questions', () => {
    const r = gradeAttempt(['q1', 'q2', 'q3', 'q4'], {}, correct)
    expect(r.correctCount + r.wrongCount + r.unansweredCount).toBe(4)
    expect(r.unansweredCount).toBe(4)
  })
  it('handles an empty attempt', () => {
    expect(gradeAttempt([], {}, {})).toEqual({
      results: {},
      correctCount: 0,
      wrongCount: 0,
      unansweredCount: 0,
    })
  })
  it('counts an answer to a question with no known key as wrong', () => {
    const r = gradeAttempt(['qx'], { qx: { selectedIndex: 1 } }, {})
    expect(r.results.qx).toBe('wrong')
  })
})

describe('computeScore', () => {
  const off = { marksPerQuestion: 1, negativeMarking: { enabled: false, penalty: 0.25 } }
  const on = { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 0.25 } }
  it('is correct x marks when negative marking is off', () => {
    expect(computeScore({ correctCount: 7, wrongCount: 3 }, off)).toBe(7)
    expect(computeScore({ correctCount: 7, wrongCount: 3 }, { ...off, marksPerQuestion: 2 })).toBe(
      14,
    )
  })
  it('subtracts wrong x penalty when enabled', () => {
    expect(computeScore({ correctCount: 7, wrongCount: 3 }, on)).toBe(6.25)
  })
  it('can be negative', () => {
    expect(computeScore({ correctCount: 0, wrongCount: 4 }, on)).toBe(-1)
  })
  it('never returns -0', () => {
    expect(Object.is(computeScore({ correctCount: 0, wrongCount: 0 }, on), 0)).toBe(true)
    expect(Object.is(computeScore({ correctCount: 1, wrongCount: 4 }, on), 0)).toBe(true)
  })
  it('rounds to 2 decimals (half away from zero)', () => {
    const s = (marks: number, penalty: number) => ({
      marksPerQuestion: marks,
      negativeMarking: { enabled: true, penalty },
    })
    expect(computeScore({ correctCount: 1, wrongCount: 1 }, s(1, 0.125))).toBe(0.88)
    expect(computeScore({ correctCount: 0, wrongCount: 1 }, s(1, 0.125))).toBe(-0.13)
    expect(computeScore({ correctCount: 1, wrongCount: 0 }, s(1.005, 0))).toBe(1.01)
    expect(computeScore({ correctCount: 3, wrongCount: 0 }, s(0.1, 0))).toBe(0.3)
    expect(computeScore({ correctCount: 0, wrongCount: 3 }, s(1, 0.1))).toBe(-0.3)
  })
  it('ignores penalty when disabled even with a large penalty', () => {
    expect(
      computeScore(
        { correctCount: 2, wrongCount: 5 },
        { marksPerQuestion: 1, negativeMarking: { enabled: false, penalty: 10 } },
      ),
    ).toBe(2)
  })
})

const att = (
  o: Partial<AttemptSummary> & { attemptId: string; candidateKey: string },
): AttemptSummary => ({
  status: 'submitted',
  finishedAt: 1000,
  correctCount: 0,
  wrongCount: 0,
  unansweredCount: 0,
  timeTakenSec: 100,
  attemptDisqualified: false,
  candidateDisqualified: false,
  ...o,
})

describe('selectCountingAttempts', () => {
  it('picks the latest finished attempt per candidate', () => {
    const r = selectCountingAttempts([
      att({ attemptId: 'a1', candidateKey: 'k1', finishedAt: 100 }),
      att({ attemptId: 'a2', candidateKey: 'k1', finishedAt: 300, status: 'timed_out' }),
      att({ attemptId: 'a3', candidateKey: 'k1', finishedAt: 200 }),
      att({ attemptId: 'b1', candidateKey: 'k2', finishedAt: 50 }),
    ])
    expect(r.map((a) => a.attemptId)).toEqual(['a2', 'b1'])
  })
  it('breaks finishedAt ties with the greater attemptId', () => {
    const r = selectCountingAttempts([
      att({ attemptId: 'a9', candidateKey: 'k1', finishedAt: 100 }),
      att({ attemptId: 'b1', candidateKey: 'k1', finishedAt: 100 }),
      att({ attemptId: 'a1', candidateKey: 'k1', finishedAt: 100 }),
    ])
    expect(r.map((a) => a.attemptId)).toEqual(['b1'])
  })
  it('ignores void, pending and in_progress attempts, even if newer', () => {
    const r = selectCountingAttempts([
      att({ attemptId: 'a1', candidateKey: 'k1', finishedAt: 100 }),
      att({ attemptId: 'a2', candidateKey: 'k1', finishedAt: 900, status: 'void' }),
      att({ attemptId: 'a3', candidateKey: 'k1', finishedAt: null, status: 'in_progress' }),
      att({ attemptId: 'a4', candidateKey: 'k1', finishedAt: null, status: 'pending' }),
    ])
    expect(r.map((a) => a.attemptId)).toEqual(['a1'])
  })
  it('omits candidates with no finished attempt', () => {
    const r = selectCountingAttempts([
      att({ attemptId: 'a1', candidateKey: 'k1', status: 'void' }),
      att({ attemptId: 'a2', candidateKey: 'k2', status: 'in_progress', finishedAt: null }),
    ])
    expect(r).toEqual([])
  })
  it('does not let disqualification change the choice', () => {
    const r = selectCountingAttempts([
      att({ attemptId: 'a1', candidateKey: 'k1', finishedAt: 100 }),
      att({ attemptId: 'a2', candidateKey: 'k1', finishedAt: 200, attemptDisqualified: true }),
    ])
    expect(r.map((a) => a.attemptId)).toEqual(['a2'])
    const r2 = selectCountingAttempts([
      att({ attemptId: 'a1', candidateKey: 'k1', finishedAt: 100, candidateDisqualified: true }),
      att({ attemptId: 'a2', candidateKey: 'k1', finishedAt: 200, candidateDisqualified: true }),
    ])
    expect(r2.map((a) => a.attemptId)).toEqual(['a2'])
  })
  it('does not mutate the input', () => {
    const input = [att({ attemptId: 'a1', candidateKey: 'k1' })]
    const copy = JSON.stringify(input)
    selectCountingAttempts(input)
    expect(JSON.stringify(input)).toBe(copy)
  })
})

describe('rankAttempts', () => {
  const settings = { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 0.25 } }
  it('sorts by score desc, then correct desc, then time asc', () => {
    const r = rankAttempts(
      [
        att({
          attemptId: 'a',
          candidateKey: 'ka',
          correctCount: 5,
          wrongCount: 0,
          timeTakenSec: 50,
        }),
        att({
          attemptId: 'b',
          candidateKey: 'kb',
          correctCount: 6,
          wrongCount: 4,
          timeTakenSec: 10,
        }), // 5.0 score, more correct
        att({
          attemptId: 'c',
          candidateKey: 'kc',
          correctCount: 5,
          wrongCount: 0,
          timeTakenSec: 30,
        }),
        att({
          attemptId: 'd',
          candidateKey: 'kd',
          correctCount: 9,
          wrongCount: 0,
          timeTakenSec: 99,
        }),
      ],
      settings,
    )
    expect(r.map((x) => [x.attemptId, x.rank, x.score])).toEqual([
      ['d', 1, 9],
      ['b', 2, 5],
      ['c', 3, 5],
      ['a', 4, 5],
    ])
  })
  it('gives fully equal entries the same rank and skips the next (1,2,2,4)', () => {
    const r = rankAttempts(
      [
        att({ attemptId: 'a', candidateKey: 'kz', correctCount: 5, timeTakenSec: 10 }),
        att({ attemptId: 'b', candidateKey: 'kb', correctCount: 8, timeTakenSec: 10 }),
        att({ attemptId: 'c', candidateKey: 'ka', correctCount: 5, timeTakenSec: 10 }),
        att({ attemptId: 'd', candidateKey: 'kd', correctCount: 3, timeTakenSec: 10 }),
      ],
      settings,
    )
    expect(r.map((x) => [x.candidateKey, x.rank])).toEqual([
      ['kb', 1],
      ['ka', 2],
      ['kz', 2],
      ['kd', 4],
    ])
  })
  it('orders same-rank entries by candidateKey ascending', () => {
    const r = rankAttempts(
      ['c', 'a', 'b'].map((k) =>
        att({ attemptId: `x${k}`, candidateKey: k, correctCount: 1, timeTakenSec: 5 }),
      ),
      settings,
    )
    expect(r.map((x) => x.candidateKey)).toEqual(['a', 'b', 'c'])
    expect(r.every((x) => x.rank === 1)).toBe(true)
  })
  it('drops attempt- or candidate-disqualified entries and re-ranks', () => {
    const r = rankAttempts(
      [
        att({ attemptId: 'a', candidateKey: 'ka', correctCount: 9, attemptDisqualified: true }),
        att({ attemptId: 'b', candidateKey: 'kb', correctCount: 8, candidateDisqualified: true }),
        att({ attemptId: 'c', candidateKey: 'kc', correctCount: 7 }),
      ],
      settings,
    )
    expect(r.map((x) => [x.attemptId, x.rank])).toEqual([['c', 1]])
  })
  it('uses settings: turning negative marking off changes ranks', () => {
    const entries = [
      att({ attemptId: 'a', candidateKey: 'ka', correctCount: 5, wrongCount: 5 }), // 3.75 vs 5
      att({ attemptId: 'b', candidateKey: 'kb', correctCount: 4, wrongCount: 0 }),
    ]
    expect(rankAttempts(entries, settings).map((x) => x.attemptId)).toEqual(['b', 'a'])
    const off = { ...settings, negativeMarking: { enabled: false, penalty: 0.25 } }
    expect(rankAttempts(entries, off).map((x) => x.attemptId)).toEqual(['a', 'b'])
  })
  it('keeps negative scores and ranks them last', () => {
    const r = rankAttempts(
      [
        att({ attemptId: 'a', candidateKey: 'ka', correctCount: 0, wrongCount: 4 }),
        att({ attemptId: 'b', candidateKey: 'kb', correctCount: 0, wrongCount: 0 }),
      ],
      settings,
    )
    expect(r.map((x) => [x.attemptId, x.score])).toEqual([
      ['b', 0],
      ['a', -1],
    ])
  })
  it('treats scores equal after rounding as equal', () => {
    const r = rankAttempts(
      [
        att({ attemptId: 'a', candidateKey: 'ka', correctCount: 3 }),
        att({ attemptId: 'b', candidateKey: 'kb', correctCount: 3 }),
      ],
      { marksPerQuestion: 0.1, negativeMarking: { enabled: false, penalty: 0 } },
    )
    expect(r.map((x) => x.rank)).toEqual([1, 1])
    expect(r[0]!.score).toBe(0.3)
  })
  it('returns [] for empty input', () => {
    expect(rankAttempts([], settings)).toEqual([])
  })
})

describe('shortlist', () => {
  const ranked = [
    { id: 'a', score: 10, rank: 1 },
    { id: 'b', score: 8, rank: 2 },
    { id: 'c', score: 8, rank: 2 },
    { id: 'd', score: 5, rank: 4 },
    { id: 'e', score: 1, rank: 5 },
  ]
  it('returns everything when no option is given', () => {
    expect(shortlist(ranked, {})).toEqual(ranked)
  })
  it('topN keeps rank <= topN (ties included)', () => {
    expect(shortlist(ranked, { topN: 2 }).map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(shortlist(ranked, { topN: 3 }).map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(shortlist(ranked, { topN: 4 }).map((x) => x.id)).toEqual(['a', 'b', 'c', 'd'])
    expect(shortlist(ranked, { topN: 0 })).toEqual([])
  })
  it('cutoffScore keeps score >= cutoff (inclusive)', () => {
    expect(shortlist(ranked, { cutoffScore: 8 }).map((x) => x.id)).toEqual(['a', 'b', 'c'])
    expect(shortlist(ranked, { cutoffScore: 8.01 }).map((x) => x.id)).toEqual(['a'])
  })
  it('applies both conditions together', () => {
    expect(shortlist(ranked, { topN: 4, cutoffScore: 6 }).map((x) => x.id)).toEqual(['a', 'b', 'c'])
  })
  it('allows a cutoff of 0 or negative', () => {
    expect(shortlist(ranked, { cutoffScore: 0 })).toHaveLength(5)
    expect(shortlist(ranked, { cutoffScore: -3 })).toHaveLength(5)
  })
  it('keeps extra fields on entries', () => {
    expect(shortlist([{ score: 1, rank: 1, name: 'x' }], {})[0]!.name).toBe('x')
  })
})
