import { describe, expect, it } from 'vitest';
import {
  computeScore,
  gradeAttempt,
  rankAttempts,
  selectCountingAttempts,
  shortlist,
  type AttemptSummary,
} from '@quiz/shared';

function att(p: Partial<AttemptSummary> & { attemptId: string; candidateKey: string }): AttemptSummary {
  return {
    status: 'submitted',
    finishedAt: 1000,
    correctCount: 0,
    wrongCount: 0,
    unansweredCount: 0,
    timeTakenSec: 100,
    attemptDisqualified: false,
    candidateDisqualified: false,
    ...p,
  };
}

const byCandidate = (xs: AttemptSummary[]) => [...xs].sort((a, b) => (a.candidateKey < b.candidateKey ? -1 : 1));

describe('A6 gradeAttempt', () => {
  it('A6.1 correct / wrong / null / missing', () => {
    const out = gradeAttempt(
      ['q1', 'q2', 'q3', 'q4'],
      { q1: { selectedIndex: 0 }, q2: { selectedIndex: 1 }, q3: { selectedIndex: null } },
      { q1: 0, q2: 2, q3: 1, q4: 3 },
    );
    expect(out.results).toEqual({ q1: 'correct', q2: 'wrong', q3: 'unanswered', q4: 'unanswered' });
    expect(out.correctCount).toBe(1);
    expect(out.wrongCount).toBe(1);
    expect(out.unansweredCount).toBe(2);
  });

  it('A6.1 explicit undefined answer is unanswered', () => {
    const out = gradeAttempt(['q1'], { q1: undefined }, { q1: 0 });
    expect(out.results).toEqual({ q1: 'unanswered' });
    expect(out.unansweredCount).toBe(1);
  });

  it('A6.2 answers for ids not in questionIds are ignored', () => {
    const out = gradeAttempt(
      ['q1', 'q2'],
      { q1: { selectedIndex: 2 }, qx: { selectedIndex: 0 }, qy: { selectedIndex: 1 } },
      { q1: 2, q2: 0, qx: 0, qy: 3 },
    );
    expect(out.results).toEqual({ q1: 'correct', q2: 'unanswered' });
    expect(out.correctCount).toBe(1);
    expect(out.wrongCount).toBe(0);
    expect(out.unansweredCount).toBe(1);
  });
});

describe('A6 computeScore', () => {
  it('A6.3 7 correct, 3 wrong, marks 1, penalty 0.25 enabled -> 6.25', () => {
    expect(computeScore({ correctCount: 7, wrongCount: 3 }, { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 0.25 } })).toBeCloseTo(6.25, 9);
  });

  it('A6.3 negative marking disabled -> 7', () => {
    expect(computeScore({ correctCount: 7, wrongCount: 3 }, { marksPerQuestion: 1, negativeMarking: { enabled: false, penalty: 0.25 } })).toBeCloseTo(7, 9);
  });

  it('A6.3 marks 2, penalty 0.5 -> 12.5', () => {
    expect(computeScore({ correctCount: 7, wrongCount: 3 }, { marksPerQuestion: 2, negativeMarking: { enabled: true, penalty: 0.5 } })).toBeCloseTo(12.5, 9);
  });

  it('A6.3 can be negative: 0 correct, 5 wrong, penalty 0.25 -> -1.25', () => {
    expect(computeScore({ correctCount: 0, wrongCount: 5 }, { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 0.25 } })).toBeCloseTo(-1.25, 9);
  });

  it('A6.3 rounded to 2 decimals: 1 correct, 1 wrong, penalty 1/3 -> 0.67', () => {
    expect(computeScore({ correctCount: 1, wrongCount: 1 }, { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 1 / 3 } })).toBeCloseTo(0.67, 9);
  });
});

describe('A6 selectCountingAttempts', () => {
  it('A6.4 latest finished attempt per candidate; void/pending/in_progress never count', () => {
    const attempts = [
      att({ attemptId: 'c1-a', candidateKey: 'c1', status: 'submitted', finishedAt: 100 }),
      att({ attemptId: 'c1-b', candidateKey: 'c1', status: 'timed_out', finishedAt: 200 }),
      att({ attemptId: 'c1-c', candidateKey: 'c1', status: 'in_progress', finishedAt: null }),
      att({ attemptId: 'c1-d', candidateKey: 'c1', status: 'void', finishedAt: 300 }),
      att({ attemptId: 'c2-a', candidateKey: 'c2', status: 'pending', finishedAt: null }),
      att({ attemptId: 'c2-b', candidateKey: 'c2', status: 'in_progress', finishedAt: null }),
    ];
    const out = selectCountingAttempts(attempts);
    expect(out.map((a) => a.attemptId)).toEqual(['c1-b']);
    expect(out[0]).toEqual(attempts[1]);
  });

  it('A6.4 candidate with only pending/in_progress attempts is omitted', () => {
    const out = selectCountingAttempts([
      att({ attemptId: 'x1', candidateKey: 'cx', status: 'pending', finishedAt: null }),
      att({ attemptId: 'x2', candidateKey: 'cx', status: 'in_progress', finishedAt: null }),
    ]);
    expect(out).toEqual([]);
  });

  it('A6.4 tie on finishedAt -> greater attemptId', () => {
    const out = selectCountingAttempts([
      att({ attemptId: 'att-2', candidateKey: 'c3', status: 'submitted', finishedAt: 500 }),
      att({ attemptId: 'att-9', candidateKey: 'c3', status: 'timed_out', finishedAt: 500 }),
      att({ attemptId: 'att-5', candidateKey: 'c3', status: 'submitted', finishedAt: 500 }),
    ]);
    expect(out.map((a) => a.attemptId)).toEqual(['att-9']);
  });

  it('A6.4 one entry per candidate across several candidates', () => {
    const out = selectCountingAttempts([
      att({ attemptId: 'p1', candidateKey: 'k2', finishedAt: 10 }),
      att({ attemptId: 'p2', candidateKey: 'k1', finishedAt: 20 }),
      att({ attemptId: 'p3', candidateKey: 'k2', finishedAt: 30 }),
      att({ attemptId: 'p4', candidateKey: 'k1', status: 'void', finishedAt: 40 }),
    ]);
    expect(byCandidate(out).map((a) => a.attemptId)).toEqual(['p2', 'p3']);
  });

  it('A6.5 latest attempt counts even if its score is lower', () => {
    const out = selectCountingAttempts([
      att({ attemptId: 'early', candidateKey: 'c', finishedAt: 100, correctCount: 10, wrongCount: 0 }),
      att({ attemptId: 'late', candidateKey: 'c', finishedAt: 200, correctCount: 2, wrongCount: 8 }),
    ]);
    expect(out.map((a) => a.attemptId)).toEqual(['late']);
  });

  it('A6.6 disqualified latest attempt is still selected, then dropped by rankAttempts', () => {
    const attempts = [
      att({ attemptId: 'good', candidateKey: 'c', finishedAt: 100, correctCount: 10 }),
      att({ attemptId: 'dq', candidateKey: 'c', finishedAt: 200, correctCount: 9, attemptDisqualified: true }),
      att({ attemptId: 'other', candidateKey: 'd', finishedAt: 150, correctCount: 5 }),
    ];
    const counting = selectCountingAttempts(attempts);
    expect(byCandidate(counting).map((a) => a.attemptId)).toEqual(['dq', 'other']);
    const ranked = rankAttempts(counting, { marksPerQuestion: 1, negativeMarking: { enabled: false, penalty: 0 } });
    expect(ranked.map((r) => r.attemptId)).toEqual(['other']);
    expect(ranked[0].rank).toBe(1);
  });
});

describe('A6 rankAttempts', () => {
  // marks 1, penalty 1 (enabled): score = correct - wrong
  const PEN1 = { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 1 } };

  it('A6.7 constructed leaderboard: order, scores and ranks 1,2,3,4,5,5,7; disqualified absent', () => {
    const counting = [
      att({ attemptId: 'tE', candidateKey: 'k3', correctCount: 7, wrongCount: 1, timeTakenSec: 150 }), // 6
      att({ attemptId: 'tC', candidateKey: 'k5', correctCount: 8, wrongCount: 0, timeTakenSec: 100 }), // 8
      att({ attemptId: 'tH', candidateKey: 'k8', correctCount: 20, wrongCount: 0, timeTakenSec: 10, attemptDisqualified: true }),
      att({ attemptId: 'tG', candidateKey: 'k1', correctCount: 5, wrongCount: 0, timeTakenSec: 50 }), // 5
      att({ attemptId: 'tA', candidateKey: 'k7', correctCount: 10, wrongCount: 0, timeTakenSec: 100 }), // 10
      att({ attemptId: 'tF', candidateKey: 'k2', correctCount: 7, wrongCount: 1, timeTakenSec: 150 }), // 6
      att({ attemptId: 'tI', candidateKey: 'k9', correctCount: 19, wrongCount: 0, timeTakenSec: 10, candidateDisqualified: true }),
      att({ attemptId: 'tD', candidateKey: 'k4', correctCount: 8, wrongCount: 0, timeTakenSec: 200 }), // 8
      att({ attemptId: 'tB', candidateKey: 'k6', correctCount: 9, wrongCount: 1, timeTakenSec: 300 }), // 8
    ];
    const ranked = rankAttempts(counting, PEN1);
    expect(ranked.map((r) => [r.attemptId, r.rank])).toEqual([
      ['tA', 1], // 10
      ['tB', 2], // 8, correct 9
      ['tC', 3], // 8, correct 8, 100s
      ['tD', 4], // 8, correct 8, 200s
      ['tF', 5], // 6, fully equal with tE; candidateKey k2 < k3
      ['tE', 5],
      ['tG', 7], // 5
    ]);
    expect(ranked.map((r) => r.score)).toEqual([10, 8, 8, 8, 6, 6, 5]);
    // entries keep their summary fields
    expect(ranked[0]).toMatchObject({ attemptId: 'tA', candidateKey: 'k7', correctCount: 10, timeTakenSec: 100 });
  });

  it('A6.8 ties broken by correct count before time, then time ascending', () => {
    const ranked = rankAttempts(
      [
        att({ attemptId: 'fastFewer', candidateKey: 'a', correctCount: 8, wrongCount: 0, timeTakenSec: 10 }), // 8
        att({ attemptId: 'slowMore', candidateKey: 'b', correctCount: 9, wrongCount: 1, timeTakenSec: 500 }), // 8
        att({ attemptId: 'slower', candidateKey: 'c', correctCount: 8, wrongCount: 0, timeTakenSec: 20 }), // 8
      ],
      PEN1,
    );
    expect(ranked.map((r) => [r.attemptId, r.rank])).toEqual([
      ['slowMore', 1],
      ['fastFewer', 2],
      ['slower', 3],
    ]);
  });

  it('A6.9 toggling negative marking recalculates scores from counts and changes order', () => {
    const counting = [
      att({ attemptId: 'P', candidateKey: 'kp', correctCount: 8, wrongCount: 2, timeTakenSec: 100 }),
      att({ attemptId: 'Q', candidateKey: 'kq', correctCount: 7, wrongCount: 0, timeTakenSec: 100 }),
    ];
    const on = rankAttempts(counting, PEN1);
    expect(on.map((r) => [r.attemptId, r.score, r.rank])).toEqual([
      ['Q', 7, 1],
      ['P', 6, 2],
    ]);
    const off = rankAttempts(counting, { marksPerQuestion: 1, negativeMarking: { enabled: false, penalty: 1 } });
    expect(off.map((r) => [r.attemptId, r.score, r.rank])).toEqual([
      ['P', 8, 1],
      ['Q', 7, 2],
    ]);
  });
});

describe('A6 shortlist', () => {
  const ranked = [
    { id: 'r1', score: 10, rank: 1 },
    { id: 'r2', score: 8, rank: 2 },
    { id: 'r3', score: 6, rank: 3 },
    { id: 'r4', score: 6, rank: 3 },
    { id: 'r5', score: 4, rank: 5 },
  ];
  const ids = (xs: { id: string }[]) => xs.map((x) => x.id);

  it('A6.10 topN 3 with ranks [1,2,3,3,5] -> 4 entries', () => {
    expect(ids(shortlist(ranked, { topN: 3 }))).toEqual(['r1', 'r2', 'r3', 'r4']);
  });

  it('A6.10 cutoffScore keeps score >= cutoff', () => {
    expect(ids(shortlist(ranked, { cutoffScore: 5 }))).toEqual(['r1', 'r2', 'r3', 'r4']);
    expect(ids(shortlist(ranked, { cutoffScore: 8 }))).toEqual(['r1', 'r2']);
  });

  it('A6.10 both given -> intersection', () => {
    expect(ids(shortlist(ranked, { topN: 3, cutoffScore: 7 }))).toEqual(['r1', 'r2']);
    expect(ids(shortlist(ranked, { topN: 1, cutoffScore: 4 }))).toEqual(['r1']);
  });

  it('A6.10 neither given -> everything', () => {
    expect(ids(shortlist(ranked, {}))).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
  });
});
