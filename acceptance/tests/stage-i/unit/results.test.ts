/** Stage I §I5: results gain submissionId, dob, age and ageCheck; filters and CSV columns. */
import { describe, expect, it } from 'vitest';
import { buildResultRows, filterResults, parseCsv, RESULT_COLUMNS, resultsCsv, type AgeLimit } from '@quiz/shared';

const SETTINGS = { marksPerQuestion: 1, negativeMarking: { enabled: true, penalty: 0.25 } };

type In = Parameters<typeof buildResultRows>[0];
type InAttempt = In['attempts'][number];
type Row = ReturnType<typeof buildResultRows>[number];

function att(attemptId: string, candidateKey: string, over: Partial<InAttempt> = {}): InAttempt {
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
    dob: null,
    submissionId: null,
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

function row(id: string, over: Partial<Row> = {}): Row {
  return {
    attemptId: id,
    candidateKey: `k-${id}`,
    name: `Name ${id}`,
    fatherName: `Father ${id}`,
    phoneNorm: '923001111111',
    language: 'en',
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
    submissionId: null,
    dob: null,
    age: null,
    ageCheck: null,
    ...over,
  } as Row;
}
const ids = (rows: { attemptId: string }[]) => rows.map((r) => r.attemptId);

// Limit 8..14 as of 2027-01-01. Ages: y 7 (too young), m8 8, m14 14, o 15 (too old), n no dob.
const LIMIT: AgeLimit = { minAge: 8, maxAge: 14, asOf: '2027-01-01' };
function input(ageLimit?: AgeLimit | null, withDob = true): In {
  const d = (s: string) => (withDob ? s : null);
  return {
    attempts: [
      att('y', 'kY', { correctCount: 9, timeTakenSec: 50, dob: d('2019-01-02'), submissionId: 'YYYY-2345', flags: ['bank_reused'] }),
      att('m8', 'kM8', { correctCount: 7, dob: d('2019-01-01'), submissionId: 'MMMM-2345' }),
      att('m14', 'kM14', { correctCount: 7, timeTakenSec: 110, dob: d('2012-01-02'), submissionId: 'MMMM-3456' }),
      att('o', 'kO', { correctCount: 5, dob: d('2012-01-01'), submissionId: 'ZZZZ-2345', isRedo: true }),
      att('n', 'kN', { correctCount: 3, dob: null, submissionId: null }),
      att('dq', 'kDQ', { correctCount: 10, dob: d('2012-01-01'), submissionId: 'DDDD-2345', attemptDisqualifiedReason: 'cheat' }),
      att('old', 'kY', { finishedAt: 500, correctCount: 1, dob: d('2019-01-02'), submissionId: 'AAAA-2345' }),
    ],
    candidates: {
      kY: cand('Y', '923000000001'),
      kM8: cand('M8', '923000000002'),
      kM14: cand('M14', '923000000003'),
      kO: cand('O', '923000000004'),
      kN: cand('N', '923000000005'),
      kDQ: cand('DQ', '923000000006'),
    },
    settings: SETTINGS,
    ...(ageLimit !== undefined ? { ageLimit } : {}),
  } as In;
}
const pick = (rows: Row[], key: keyof Row) => Object.fromEntries(rows.map((r) => [r.attemptId, r[key]]));

describe('I5 buildResultRows', () => {
  it('I5.1 submissionId and dob come from the counting attempt', () => {
    const rows = buildResultRows(input(LIMIT));
    expect(pick(rows, 'submissionId')).toEqual({
      y: 'YYYY-2345',
      m8: 'MMMM-2345',
      m14: 'MMMM-3456',
      o: 'ZZZZ-2345',
      n: null,
      dq: 'DDDD-2345',
    });
    expect(pick(rows, 'dob')).toEqual({
      y: '2019-01-02',
      m8: '2019-01-01',
      m14: '2012-01-02',
      o: '2012-01-01',
      n: null,
      dq: '2012-01-01',
    });
  });

  it('I5.2 age = ageOn(dob, asOf) and ageCheck with inclusive bounds', () => {
    const rows = buildResultRows(input(LIMIT));
    expect(pick(rows, 'age')).toEqual({ y: 7, m8: 8, m14: 14, o: 15, n: null, dq: 15 });
    expect(pick(rows, 'ageCheck')).toEqual({ y: 'too_young', m8: 'ok', m14: 'ok', o: 'too_old', n: 'no_dob', dq: 'too_old' });
  });

  it('I5.3 no ageLimit (missing or null) -> age and ageCheck null; dob still shown', () => {
    for (const limit of [undefined, null]) {
      const rows = buildResultRows(input(limit));
      expect(rows.every((r) => r.age === null && r.ageCheck === null), String(limit)).toBe(true);
      expect(pick(rows, 'dob').m8).toBe('2019-01-01');
      expect(pick(rows, 'submissionId').m8).toBe('MMMM-2345');
    }
  });

  it('I5.3 asOf with both ages null -> age shown, ageCheck null', () => {
    const rows = buildResultRows(input({ minAge: null, maxAge: null, asOf: '2027-01-01' }));
    expect(pick(rows, 'age')).toEqual({ y: 7, m8: 8, m14: 14, o: 15, n: null, dq: 15 });
    expect(rows.every((r) => r.ageCheck === null)).toBe(true);
  });

  it('I5.3 ages set but asOf null -> age null, ageCheck null', () => {
    const rows = buildResultRows(input({ minAge: 8, maxAge: 14, asOf: null }));
    expect(rows.every((r) => r.age === null && r.ageCheck === null)).toBe(true);
  });

  it('I5.3 single-sided limits', () => {
    expect(pick(buildResultRows(input({ minAge: 8, maxAge: null, asOf: '2027-01-01' })), 'ageCheck')).toEqual({
      y: 'too_young', m8: 'ok', m14: 'ok', o: 'ok', n: 'no_dob', dq: 'ok',
    });
    expect(pick(buildResultRows(input({ minAge: null, maxAge: 14, asOf: '2027-01-01' })), 'ageCheck')).toEqual({
      y: 'ok', m8: 'ok', m14: 'ok', o: 'too_old', n: 'no_dob', dq: 'too_old',
    });
  });

  it('I5.4 age fields never change order, ranks, scores, flags or disqualification', () => {
    const plain = buildResultRows(input(undefined, false));
    const strip = (rows: Row[]) =>
      rows.map((r) => [r.attemptId, r.rank, r.score, r.flags, r.disqualifiedReason, r.isRedo, r.status]);
    expect(ids(plain)).toEqual(['y', 'm8', 'm14', 'o', 'n', 'dq']);
    for (const limit of [LIMIT, { minAge: 14, maxAge: 14, asOf: '2027-01-01' }, { minAge: null, maxAge: null, asOf: '2027-01-01' }, null]) {
      const rows = buildResultRows(input(limit));
      expect(strip(rows), JSON.stringify(limit)).toEqual(strip(plain));
    }
    const rows = buildResultRows(input(LIMIT));
    expect(rows.map((r) => r.rank)).toEqual([1, 2, 3, 4, 5, null]);
    expect(pick(rows, 'flags')).toEqual({ y: ['bank_reused'], m8: [], m14: [], o: [], n: [], dq: [] });
  });
});

describe('I5 filterResults', () => {
  const rows: Row[] = [
    row('ok', { ageCheck: 'ok', submissionId: 'ABCD-2345' }),
    row('young', { ageCheck: 'too_young', submissionId: 'ABCD-2346' }),
    row('old', { ageCheck: 'too_old', submissionId: 'ABCD-2345', rank: 2 }),
    row('nodob', { ageCheck: 'no_dob', submissionId: 'WXYZ-9876' }),
    row('nolimit', { ageCheck: null, submissionId: null }),
    row('dq', { ageCheck: 'too_old', submissionId: 'QQQQ-2345', disqualifiedReason: 'x', rank: null }),
  ];
  const f = (filters: Parameters<typeof filterResults>[1]) => ids(filterResults(rows, filters));

  it('I5.5 ageCheck filter: out_of_range = too_young + too_old; ok; no_dob; null rows never match', () => {
    expect(f({})).toEqual(['ok', 'young', 'old', 'nodob', 'nolimit']);
    expect(f({ ageCheck: 'out_of_range' })).toEqual(['young', 'old']);
    expect(f({ ageCheck: 'ok' })).toEqual(['ok']);
    expect(f({ ageCheck: 'no_dob' })).toEqual(['nodob']);
    expect(f({ ageCheck: 'out_of_range', disqualified: 'include' })).toEqual(['young', 'old', 'dq']);
    expect(f({ ageCheck: 'out_of_range', disqualified: 'only' })).toEqual(['dq']);
    expect(filterResults([row('a', { ageCheck: null })], { ageCheck: 'ok' })).toEqual([]);
    expect(filterResults([row('a', { ageCheck: null })], { ageCheck: 'out_of_range' })).toEqual([]);
    expect(filterResults([row('a', { ageCheck: null })], { ageCheck: 'no_dob' })).toEqual([]);
  });

  it('I5.6 submissionId filter is normalised and matches equal IDs (all of them)', () => {
    expect(f({ submissionId: 'ABCD-2345' })).toEqual(['ok', 'old']);
    expect(f({ submissionId: 'abcd2345' })).toEqual(['ok', 'old']);
    expect(f({ submissionId: '  ab cd-2345 ' })).toEqual(['ok', 'old']);
    expect(f({ submissionId: 'abcd-2346' })).toEqual(['young']);
    expect(f({ submissionId: 'qqqq2345' })).toEqual([]); // disqualified excluded by default
    expect(f({ submissionId: 'qqqq2345', disqualified: 'include' })).toEqual(['dq']);
    expect(f({ submissionId: 'ZZZZ-2345' })).toEqual([]);
  });

  it('I5.6 input that does not normalise matches nothing (not even rows without an ID)', () => {
    for (const s of ['', '   ', 'ABCD-234', 'ABCD-23450', 'ABCO-2345', 'ABCD_2345']) {
      expect(f({ submissionId: s }), JSON.stringify(s)).toEqual([]);
    }
  });

  it('I5.6 filters are ANDed; order and row objects preserved', () => {
    expect(f({ submissionId: 'abcd2345', ageCheck: 'out_of_range' })).toEqual(['old']);
    expect(f({ submissionId: 'abcd2345', ageCheck: 'no_dob' })).toEqual([]);
    const out = filterResults(rows, { ageCheck: 'out_of_range' });
    expect(out[1]).toBe(rows[2]);
    expect(out.map((r) => r.rank)).toEqual([1, 2]);
  });
});

describe('I5 RESULT_COLUMNS and CSV', () => {
  const OLD = [
    'rank', 'name', 'father_name', 'phone', 'language', 'window', 'score', 'correct', 'wrong', 'unanswered',
    'time_taken_sec', 'tab_switches', 'tab_away_sec', 'flags', 'redo', 'disqualified_reason',
  ];
  const COLS = [...OLD, 'submission_id', 'dob', 'age', 'age_check'];

  it('I5.7 RESULT_COLUMNS ends with submission_id, dob, age, age_check in that order', () => {
    expect([...RESULT_COLUMNS]).toEqual(COLS);
    expect([...RESULT_COLUMNS].slice(-4)).toEqual(['submission_id', 'dob', 'age', 'age_check']);
  });

  it('I5.8 CSV cells for the new columns; nulls are empty', () => {
    const rows: Row[] = [
      row('r1', { submissionId: 'ABCD-2345', dob: '2012-01-01', age: 15, ageCheck: 'too_old' }),
      row('r2', { submissionId: 'WXYZ-9876', dob: '2019-01-01', age: 8, ageCheck: 'ok', rank: 2 }),
      row('r3', { submissionId: 'MNPQ-2345', dob: '2019-01-02', age: 7, ageCheck: 'too_young', rank: 3 }),
      row('r4', { submissionId: 'HJKM-2345', dob: null, age: null, ageCheck: 'no_dob', rank: 4 }),
      row('r5', { submissionId: null, dob: null, age: null, ageCheck: null, rank: 5 }),
      row('r6', { submissionId: 'RSTU-2345', dob: '2010-05-15', age: 16, ageCheck: null, rank: 6 }),
    ];
    const csv = resultsCsv(rows, {});
    expect(csv.charCodeAt(0)).toBe(0xfeff);
    const parsed = parseCsv(csv.slice(1));
    expect(parsed[0]).toEqual(COLS);
    expect(parsed).toHaveLength(7);
    expect(parsed.slice(1).every((r) => r.length === COLS.length)).toBe(true);
    const tail = parsed.slice(1).map((r) => r.slice(-4));
    expect(tail).toEqual([
      ['ABCD-2345', '2012-01-01', '15', 'too_old'],
      ['WXYZ-9876', '2019-01-01', '8', 'ok'],
      ['MNPQ-2345', '2019-01-02', '7', 'too_young'],
      ['HJKM-2345', '', '', 'no_dob'],
      ['', '', '', ''],
      ['RSTU-2345', '2010-05-15', '16', ''],
    ]);
    // the earlier columns are unchanged in position
    expect(parsed[1]!.slice(0, OLD.length)[0]).toBe('1');
    expect(parsed[2]!.slice(0, OLD.length)[0]).toBe('2');
  });

  it('I5.8 empty rows -> BOM + the new header only', () => {
    const csv = resultsCsv([], {});
    expect(parseCsv(csv.slice(1))).toEqual([COLS]);
  });
});
