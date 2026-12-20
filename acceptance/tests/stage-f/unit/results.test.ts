import { describe, expect, it } from 'vitest';
import {
  buildResultRows,
  filterResults,
  groupByPhone,
  parseCsv,
  rankAttempts,
  RESULT_COLUMNS,
  resultsCsv,
  selectCountingAttempts,
} from '@quiz/shared';

type Lang = 'ur' | 'en' | 'ro';
const SETTINGS = { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 0.25 } };

type In = Parameters<typeof buildResultRows>[0];
type InAttempt = In['attempts'][number];

/** Build-input attempt with defaults; disqualification booleans are kept consistent with the reasons. */
function att(
  attemptId: string,
  candidateKey: string,
  over: Partial<InAttempt> = {},
): InAttempt {
  const a: any = {
    attemptId,
    candidateKey,
    status: 'submitted',
    finishedAt: 1000,
    correctCount: 0,
    wrongCount: 0,
    unansweredCount: 0,
    timeTakenSec: 100,
    attemptDisqualified: false,
    candidateDisqualified: false,
    language: 'en',
    windowId: null,
    tabSwitchCount: 0,
    tabAwayMs: 0,
    flags: [],
    isRedo: false,
    attemptDisqualifiedReason: null,
    dob: null, // Stage I §I5
    submissionId: null, // Stage I §I5
    ...over,
  };
  a.attemptDisqualified = a.attemptDisqualifiedReason !== null;
  return a;
}
const cand = (name: string, phoneNorm: string, disqualifiedReason: string | null = null) => ({
  name,
  fatherName: `${name} Sr`,
  phoneNorm,
  disqualifiedReason,
});

type Row = ReturnType<typeof buildResultRows>[number];
function row(id: string, over: Partial<Row> = {}): Row {
  return {
    attemptId: id,
    candidateKey: `k-${id}`,
    name: `Name ${id}`,
    fatherName: `Father ${id}`,
    phoneNorm: '923001111111',
    language: 'en' as Lang,
    windowId: null,
    status: 'submitted',
    correctCount: 5,
    wrongCount: 1,
    unansweredCount: 0,
    timeTakenSec: 100,
    tabSwitchCount: 0,
    tabAwayMs: 0,
    flags: [],
    isRedo: false,
    disqualifiedReason: null,
    score: 4.75,
    rank: 1,
    submissionId: null, // Stage I §I5
    dob: null,
    age: null,
    ageCheck: null,
    ...over,
  } as Row;
}
const ids = (rows: { attemptId: string }[]) => rows.map((r) => r.attemptId);

describe('F3.1 buildResultRows', () => {
  // Hand-computed (marks 1, penalty 0.25):
  //  kA: a1 (finishedAt 1000, 8/2 -> 7.5), a2 (finishedAt 2000, 5/0 -> 5) => latest a2 counts (score 5)
  //      a0 in_progress and a3 void (even with a later finishedAt) never count
  //  kB: b1 6/4 -> 5.0; same score as kA but more correct => rank 1, kA rank 2
  //  kC: candidate-disqualified ('cheating'), c1 9/0 -> 9 => rank null
  //  kD: attempt reason 'phone use' + candidate reason 'cand reason', d1 3/0 -> 3 => rank null, reason 'phone use'
  //  disqualified rows after ranked ones, by score desc: kC (9), kD (3)
  const input: In = {
    attempts: [
      att('a0', 'kA', { status: 'in_progress', finishedAt: null, correctCount: 0 }),
      att('a1', 'kA', { finishedAt: 1000, correctCount: 8, wrongCount: 2, timeTakenSec: 50 }),
      att('a2', 'kA', { finishedAt: 2000, correctCount: 5, wrongCount: 0, unansweredCount: 5, timeTakenSec: 90, isRedo: true, language: 'ur', windowId: 'w1', tabSwitchCount: 3, tabAwayMs: 4500, flags: ['bank_reused'] }),
      att('a3', 'kA', { status: 'void', finishedAt: 3000, correctCount: 10 }),
      att('b1', 'kB', { status: 'timed_out', finishedAt: 1500, correctCount: 6, wrongCount: 4, timeTakenSec: 120 }),
      att('c1', 'kC', { finishedAt: 1200, correctCount: 9, candidateDisqualified: true }),
      att('d1', 'kD', { finishedAt: 1300, correctCount: 3, candidateDisqualified: true, attemptDisqualifiedReason: 'phone use' }),
    ],
    candidates: {
      kA: cand('Ali', '923001111111'),
      kB: cand('Bilal', '923002222222'),
      kC: cand('Chand', '923003333333', 'cheating'),
      kD: cand('Dawood', '923004444444', 'cand reason'),
    },
    settings: SETTINGS,
  };

  it('F3.1 latest finished attempt counts; disqualified rows last with rank null; attempt reason wins', () => {
    const rows = buildResultRows(input);
    expect(ids(rows)).toEqual(['b1', 'a2', 'c1', 'd1']);
    expect(rows.map((r) => r.rank)).toEqual([1, 2, null, null]);
    expect(rows.map((r) => r.score)).toEqual([5, 5, 9, 3]);
    expect(rows.map((r) => r.disqualifiedReason)).toEqual([null, null, 'cheating', 'phone use']);
    expect(rows[1]).toEqual({
      attemptId: 'a2',
      candidateKey: 'kA',
      name: 'Ali',
      fatherName: 'Ali Sr',
      phoneNorm: '923001111111',
      language: 'ur',
      windowId: 'w1',
      status: 'submitted',
      correctCount: 5,
      wrongCount: 0,
      unansweredCount: 5,
      timeTakenSec: 90,
      tabSwitchCount: 3,
      tabAwayMs: 4500,
      flags: ['bank_reused'],
      isRedo: true,
      disqualifiedReason: null,
      score: 5,
      rank: 2,
      // Stage I §I5: no dob, no submission ID, no age limit
      submissionId: null,
      dob: null,
      age: null,
      ageCheck: null,
    });
    expect(rows[0]!.status).toBe('timed_out');
    expect(rows[0]!.name).toBe('Bilal');
  });

  it('F3.1b disqualified rows with equal score are ordered by candidateKey', () => {
    const rows = buildResultRows({
      attempts: [
        att('x1', 'kZ', { correctCount: 4, candidateDisqualified: true }),
        att('x2', 'kY', { correctCount: 4, attemptDisqualifiedReason: 'r' }),
        att('x3', 'kX', { correctCount: 1 }),
      ],
      candidates: { kZ: cand('Z', '923009999999', 'z'), kY: cand('Y', '923008888888'), kX: cand('X', '923007777777') },
      settings: SETTINGS,
    });
    expect(ids(rows)).toEqual(['x3', 'x2', 'x1']);
    expect(rows.map((r) => r.rank)).toEqual([1, null, null]);
    expect(rows.map((r) => r.disqualifiedReason)).toEqual([null, 'r', 'z']);
  });
});

describe('F3.2 ranking', () => {
  it('F3.2 matches rankAttempts: equal entries share a rank and the next rank skips', () => {
    // kA, kB fully equal (5/1, 100 s) -> rank 1, 1; kC 5/1 but slower -> 3; kD 4/0 -> 4; kE 4/0 same time -> 4
    const attempts = [
      att('a', 'kB', { correctCount: 5, wrongCount: 1, timeTakenSec: 100 }),
      att('b', 'kA', { correctCount: 5, wrongCount: 1, timeTakenSec: 100 }),
      att('c', 'kC', { correctCount: 5, wrongCount: 1, timeTakenSec: 101 }),
      att('d', 'kD', { correctCount: 4, wrongCount: 0, timeTakenSec: 50 }),
      att('e', 'kE', { correctCount: 4, wrongCount: 0, timeTakenSec: 50 }),
    ];
    const candidates = Object.fromEntries(['kA', 'kB', 'kC', 'kD', 'kE'].map((k, i) => [k, cand(k, `92300000000${i}`)]));
    const rows = buildResultRows({ attempts, candidates, settings: SETTINGS });
    expect(rows.map((r) => [r.candidateKey, r.rank, r.score])).toEqual([
      ['kA', 1, 4.75],
      ['kB', 1, 4.75],
      ['kC', 3, 4.75],
      ['kD', 4, 4],
      ['kE', 4, 4],
    ]);
    const ref = rankAttempts(selectCountingAttempts(attempts as any), SETTINGS);
    expect(rows.map((r) => [r.attemptId, r.rank, r.score])).toEqual(ref.map((r: any) => [r.attemptId, r.rank, r.score]));
  });

  it('F3.2b negative marking off changes scores and ranks accordingly', () => {
    const attempts = [
      att('a', 'kA', { correctCount: 5, wrongCount: 4 }), // on: 4, off: 5
      att('b', 'kB', { correctCount: 4, wrongCount: 0 }), // 4 either way
    ];
    const candidates = { kA: cand('A', '923000000001'), kB: cand('B', '923000000002') };
    const on = buildResultRows({ attempts, candidates, settings: SETTINGS });
    // tie on score 4: kA has more correct -> rank 1
    expect(on.map((r) => [r.candidateKey, r.score, r.rank])).toEqual([
      ['kA', 4, 1],
      ['kB', 4, 2],
    ]);
    const off = buildResultRows({
      attempts,
      candidates,
      settings: { marksPerQuestion: 2, negativeMarking: { enabled: false, penalty: 0.25 } },
    });
    expect(off.map((r) => [r.candidateKey, r.score, r.rank])).toEqual([
      ['kA', 10, 1],
      ['kB', 8, 2],
    ]);
  });
});

describe('F3.3 filterResults', () => {
  const rows: Row[] = [
    row('r1', { windowId: null, language: 'en' }),
    row('r2', { windowId: 'w1', language: 'ur', flags: ['bank_reused'], tabSwitchCount: 2, tabAwayMs: 30_000 }),
    row('r3', { windowId: 'w2', language: 'ur', isRedo: true, tabSwitchCount: 1, tabAwayMs: 29_999 }),
    row('r4', { windowId: 'w1', language: 'en', disqualifiedReason: 'x', rank: null, tabSwitchCount: 5, tabAwayMs: 60_000 }),
    row('r5', { windowId: null, language: 'ro', flags: ['auto_submitted_switches'], isRedo: true, tabSwitchCount: 3, tabAwayMs: 0 }),
  ];
  const f = (filters: Parameters<typeof filterResults>[1]) => ids(filterResults(rows, filters));

  it('F3.3 each filter alone', () => {
    expect(f({})).toEqual(['r1', 'r2', 'r3', 'r5']); // default excludes disqualified
    expect(f({ windowId: null })).toEqual(['r1', 'r5']);
    expect(f({ windowId: 'w1' })).toEqual(['r2']);
    expect(f({ language: 'ur' })).toEqual(['r2', 'r3']);
    expect(f({ flagged: true })).toEqual(['r2', 'r5']);
    expect(f({ flagged: false })).toEqual(['r1', 'r3']);
    expect(f({ redo: true })).toEqual(['r3', 'r5']);
    expect(f({ redo: false })).toEqual(['r1', 'r2']);
    expect(f({ disqualified: 'exclude' })).toEqual(['r1', 'r2', 'r3', 'r5']);
    expect(f({ disqualified: 'include' })).toEqual(['r1', 'r2', 'r3', 'r4', 'r5']);
    expect(f({ disqualified: 'only' })).toEqual(['r4']);
    expect(f({ minTabSwitches: 2 })).toEqual(['r2', 'r5']);
    expect(f({ minAwaySec: 30 })).toEqual(['r2']);
  });

  it('F3.3 combinations are ANDed; order and ranks preserved', () => {
    expect(f({ windowId: 'w1', disqualified: 'include' })).toEqual(['r2', 'r4']);
    expect(f({ windowId: 'w1', disqualified: 'include', minAwaySec: 30, minTabSwitches: 3 })).toEqual(['r4']);
    expect(f({ language: 'ur', flagged: false })).toEqual(['r3']);
    expect(f({ redo: true, windowId: null })).toEqual(['r5']);
    expect(f({ language: 'ro', redo: false })).toEqual([]);
    const out = filterResults(rows, { disqualified: 'include', minTabSwitches: 1 });
    expect(ids(out)).toEqual(['r2', 'r3', 'r4', 'r5']);
    expect(out[2]).toBe(rows[3]); // same row objects, rank untouched
    expect(out.map((r) => r.rank)).toEqual([1, 1, null, 1]);
  });
});

describe('F3.4 groupByPhone', () => {
  it('F3.4 only phones with 2+ rows, groups by phoneNorm, rows in input order', () => {
    const rows = [
      row('r1', { phoneNorm: '923000000002' }),
      row('r2', { phoneNorm: '923000000001' }),
      row('r3', { phoneNorm: '923000000002' }),
      row('r4', { phoneNorm: '923000000003' }),
      row('r5', { phoneNorm: '923000000001' }),
    ];
    const g = groupByPhone(rows);
    expect(g.map((x) => [x.phoneNorm, ids(x.rows)])).toEqual([
      ['923000000001', ['r2', 'r5']],
      ['923000000002', ['r1', 'r3']],
    ]);
    expect(groupByPhone([row('a', { phoneNorm: '1' }), row('b', { phoneNorm: '1' }), row('c', { phoneNorm: '2' })])).toEqual([
      { phoneNorm: '1', rows: [expect.objectContaining({ attemptId: 'a' }), expect.objectContaining({ attemptId: 'b' })] },
    ]);
    expect(groupByPhone([])).toEqual([]);
  });
});

describe('F3.5 RESULT_COLUMNS and resultsCsv', () => {
  const COLS = [
    'rank', 'name', 'father_name', 'phone', 'language', 'window', 'score', 'correct', 'wrong', 'unanswered',
    'time_taken_sec', 'tab_switches', 'tab_away_sec', 'flags', 'redo', 'disqualified_reason',
    // Stage I §I5: appended at the end
    'submission_id', 'dob', 'age', 'age_check',
  ];

  it('F3.5 RESULT_COLUMNS exact', () => {
    expect([...RESULT_COLUMNS]).toEqual(COLS);
  });

  it('F3.5 BOM, CRLF, header, quoting, Urdu round trip and every column format', () => {
    const urduName = 'محمد علی, "خان"';
    const rows: Row[] = [
      row('r1', {
        rank: 1, name: urduName, fatherName: 'عبد اللہ', phoneNorm: '923001234567', language: 'ur', windowId: 'w1',
        score: 7.5, correctCount: 8, wrongCount: 2, unansweredCount: 0, timeTakenSec: 95, tabSwitchCount: 2,
        tabAwayMs: 1499, flags: ['bank_reused', 'auto_submitted_switches'], isRedo: true,
      }),
      row('r2', {
        rank: 2, name: 'Bilal', fatherName: 'Khan', phoneNorm: '923007654321', language: 'en', windowId: 'w2',
        score: -0.25, correctCount: 0, wrongCount: 1, unansweredCount: 9, timeTakenSec: 600, tabSwitchCount: 0,
        tabAwayMs: 1500, flags: [], isRedo: false,
      }),
      row('r3', {
        rank: null, name: 'Chand', fatherName: 'Line\nBreak', phoneNorm: '923000000000', language: 'ro', windowId: null,
        score: 3, correctCount: 3, wrongCount: 0, unansweredCount: 7, timeTakenSec: 10, tabSwitchCount: 1,
        tabAwayMs: 0, flags: [], isRedo: false, disqualifiedReason: 'copied',
      }),
    ];
    const csv = resultsCsv(rows, { w1: 'Hall A' });
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const body = csv.slice(1);
    expect(body.startsWith(COLS.join(',') + '\r\n')).toBe(true);
    // every line break outside quoted fields is CRLF: no bare LF other than the one inside r3's quoted field
    expect(body.replace(/\r\n/g, '').split('\n')).toHaveLength(2);
    expect(body).toContain('"Line\nBreak"');
    const parsed = parseCsv(body);
    expect(parsed[0]).toEqual(COLS);
    expect(parsed).toHaveLength(4);
    const byCol = (r: string[]) => Object.fromEntries(COLS.map((c, i) => [c, r[i]]));
    const [p1, p2, p3] = parsed.slice(1).map(byCol);
    expect(parsed.slice(1).every((r) => r.length === COLS.length)).toBe(true);

    expect(p1).toMatchObject({
      rank: '1', name: urduName, father_name: 'عبد اللہ', phone: '923001234567', language: 'ur', window: 'Hall A',
      correct: '8', wrong: '2', unanswered: '0', time_taken_sec: '95', tab_switches: '2', tab_away_sec: '1',
      flags: 'bank_reused; auto_submitted_switches', redo: 'yes', disqualified_reason: '',
    });
    expect(Number(p1!.score)).toBe(7.5);
    expect(p2).toMatchObject({
      rank: '2', window: 'w2', tab_away_sec: '2', flags: '', redo: 'no', language: 'en', disqualified_reason: '',
    });
    expect(Number(p2!.score)).toBe(-0.25);
    expect(p3).toMatchObject({ rank: '', window: '', redo: 'no', disqualified_reason: 'copied', father_name: 'Line\nBreak' });
    expect(Number(p3!.score)).toBe(3);
  });

  it('F3.5 empty rows -> BOM + header only', () => {
    const csv = resultsCsv([], {});
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    expect(parseCsv(csv.slice(1))).toEqual([COLS]);
  });
});
