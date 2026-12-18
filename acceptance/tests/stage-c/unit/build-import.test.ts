import { describe, expect, it } from 'vitest';
import { buildImport, parseCsv, problemRowsCsv } from '@quiz/shared';
import { EXAMPLE_HEADERS, EXAMPLE_ROW1, EXAMPLE_ROW2 } from './example-data';

type Lang = 'ur' | 'en' | 'ro';
type Src = { column: number } | { fixed: string };
type Problem = { row: number; errors: { code: string; field?: string }[] };

const CATMAP = { 'general knowledge': 'gk' };
const mappingFor = (headers: string[]): Record<string, Src> =>
  Object.fromEntries(headers.map((h, i) => [h, { column: i }]));

// Extended fixture: the requirements example plus e/f options, image and active columns.
const EXT_HEADERS = [...EXAMPLE_HEADERS, 'option_e_en', 'option_f_en', 'option_e_ur', 'option_f_ur', 'image', 'active'];
const EXT_MAPPING = mappingFor(EXT_HEADERS);
const BASE: Record<string, string> = Object.fromEntries(
  EXT_HEADERS.map((h, i) => [h, i < EXAMPLE_ROW1.length ? EXAMPLE_ROW1[i] : '']),
);

let idSeq = 0;
/** A row in EXT_HEADERS order: GK-001's content with overrides (and a unique id unless given). */
function row(over: Record<string, string> = {}): string[] {
  idSeq += 1;
  const values: Record<string, string> = { ...BASE, question_id: `R-${idSeq}`, ...over };
  return EXT_HEADERS.map((h) => values[h]);
}

function run(rows: string[][], opts: Partial<Parameters<typeof buildImport>[0]> = {}) {
  return buildImport({
    headers: EXT_HEADERS,
    rows,
    mapping: EXT_MAPPING as any,
    languages: ['en', 'ur'],
    correctFormat: 'letter',
    categoryMap: CATMAP,
    ...opts,
  } as Parameters<typeof buildImport>[0]);
}

// Urdu values from the requirements example (escaped to make the expected text explicit).
const UR_Q1 = 'افریقہ کا سب سے چھوٹا ملک کون سا ہے؟';
const UR_OPTS1 = [
  'سیشلز',
  'گیمبیا',
  'روانڈا',
  'ملاوی',
];
const UR_Q2 = 'لیپ سال میں کتنے دن ہوتے ہیں؟';

describe('C1 buildImport', () => {
  it('C1.14 requirements example -> 2 questions with exact content', () => {
    const out = buildImport({
      headers: EXAMPLE_HEADERS,
      rows: [EXAMPLE_ROW1, EXAMPLE_ROW2],
      mapping: mappingFor(EXAMPLE_HEADERS) as any,
      languages: ['en', 'ur'],
      correctFormat: 'letter',
      categoryMap: CATMAP,
    });
    expect(out.problems).toEqual([]);
    expect(out.questions).toEqual([
      {
        externalId: 'GK-001',
        categoryId: 'gk',
        text: { en: 'Which is the smallest country in Africa?', ur: UR_Q1 },
        options: { en: ['Seychelles', 'Gambia', 'Rwanda', 'Malawi'], ur: UR_OPTS1 },
        correctIndex: 0,
        image: null,
        active: true,
        sourceRow: 2,
      },
      {
        externalId: 'GK-002',
        categoryId: 'gk',
        text: { en: 'How many days are in a leap year?', ur: UR_Q2 },
        options: { en: ['365', '366', '364', '360'], ur: ['365', '366', '364', '360'] },
        correctIndex: 1,
        image: null,
        active: true,
        sourceRow: 3,
      },
    ]);
  });

  it('C1.14 image value is kept as given; empty image -> null', () => {
    const out = run([row({ image: 'https://example.test/pic one.png' }), row({ image: '' })]);
    expect(out.problems).toEqual([]);
    expect(out.questions.map((q) => q.image)).toEqual(['https://example.test/pic one.png', null]);
  });

  it('C1.15 cells are cleaned (invisible chars, line-break runs, trim)', () => {
    const out = run([
      row({
        option_a_en: ' Seychelles​ ',
        question_en: 'line1\r\n\r\nline2',
        option_b_en: 'Gam \n bia',
        question_ur: `‏${UR_Q1}‎`,
        option_c_ur: `﻿${UR_OPTS1[2]}⁠`,
        option_d_en: '‌Malawi‍',
      }),
    ]);
    expect(out.problems).toEqual([]);
    expect(out.questions).toHaveLength(1);
    const q = out.questions[0];
    expect(q.options.en![0]).toBe('Seychelles');
    expect(q.text.en).toBe('line1 line2');
    expect(q.options.en![1]).toBe('Gam bia');
    expect(q.text.ur).toBe(UR_Q1);
    expect(q.options.ur![2]).toBe(UR_OPTS1[2]);
    expect(q.options.en![3]).toBe('Malawi');
  });

  type Case = {
    name: string;
    over: Record<string, string>;
    code: string;
    /** field the error must carry; null = no field; for 'natural' cases the field may be omitted or equal this */
    field: string | null;
    fieldOptional?: boolean;
    alsoAllowed?: string[]; // "code@field" or "code"
    opts?: Partial<Parameters<typeof buildImport>[0]>;
  };

  const cases: Case[] = [
    { name: 'empty category', over: { category: '' }, code: 'missing_category', field: 'category' },
    { name: 'unknown category', over: { category: 'History' }, code: 'unknown_category', field: 'category' },
    { name: 'empty question_ur', over: { question_ur: '' }, code: 'missing_question_text', field: 'question_ur' },
    {
      name: 'option c empty, d filled',
      over: { option_c_en: '' },
      code: 'option_gap',
      field: 'option_c_en',
      alsoAllowed: ['option_count_mismatch'],
    },
    {
      name: 'only option a',
      over: { option_b_en: '', option_c_en: '', option_d_en: '', option_b_ur: '', option_c_ur: '', option_d_ur: '' },
      code: 'too_few_options',
      field: 'option_a_en',
      alsoAllowed: ['too_few_options@option_a_ur'],
    },
    { name: 'en 4 options, ur 3', over: { option_d_ur: '' }, code: 'option_count_mismatch', field: null },
    { name: 'duplicate option', over: { option_b_en: 'Seychelles' }, code: 'duplicate_option', field: 'option_b_en' },
    { name: 'empty correct', over: { correct_option: '' }, code: 'missing_correct', field: 'correct_option', fieldOptional: true },
    { name: "'E' with 4 options", over: { correct_option: 'E' }, code: 'correct_out_of_range', field: 'correct_option', fieldOptional: true },
    {
      name: "number '5' with 4 options",
      over: { correct_option: '5' },
      code: 'correct_out_of_range',
      field: 'correct_option',
      fieldOptional: true,
      opts: { correctFormat: 'number' },
    },
    { name: "letter 'G'", over: { correct_option: 'G' }, code: 'correct_invalid', field: 'correct_option', fieldOptional: true },
    { name: "letter 'x'", over: { correct_option: 'x' }, code: 'correct_invalid', field: 'correct_option', fieldOptional: true },
    {
      name: "number '7'",
      over: { correct_option: '7' },
      code: 'correct_invalid',
      field: 'correct_option',
      fieldOptional: true,
      opts: { correctFormat: 'number' },
    },
    {
      name: 'text not among en options',
      over: { correct_option: 'Mars' },
      code: 'correct_text_not_found',
      field: 'correct_option',
      fieldOptional: true,
      opts: { correctFormat: 'text', correctTextLang: 'en' },
    },
    { name: "id 'a/b'", over: { question_id: 'a/b' }, code: 'invalid_id', field: 'question_id', fieldOptional: true },
    { name: "active 'maybe'", over: { active: 'maybe' }, code: 'invalid_active', field: 'active', fieldOptional: true },
  ];

  it.each(cases)('C1.16 $code ($name)', ({ over, code, field, fieldOptional, alsoAllowed, opts }) => {
    const out = run([row(over)], opts);
    expect(out.questions).toEqual([]);
    expect(out.problems).toHaveLength(1);
    const p = out.problems[0] as Problem;
    expect(p.row).toBe(2);
    const hit = p.errors.filter((e) => e.code === code);
    expect(hit.length, `errors: ${JSON.stringify(p.errors)}`).toBeGreaterThanOrEqual(1);
    if (field === null) {
      expect(hit[0].field).toBeUndefined();
    } else if (fieldOptional) {
      expect([undefined, field]).toContain(hit[0].field);
    } else {
      expect(hit.map((e) => e.field)).toContain(field);
    }
    // no other error codes, except ones the contract allows to accompany this fault
    const allowed = new Set([code, ...(alsoAllowed ?? [])]);
    const unexpected = p.errors.filter((e) => !allowed.has(e.code) && !allowed.has(`${e.code}@${e.field}`));
    expect(unexpected).toEqual([]);
  });

  it('C1.16 duplicate_id on the later row only', () => {
    const out = run([row({ question_id: 'DUP-1' }), row({ question_id: 'DUP-1' })]);
    expect(out.questions.map((q) => q.externalId)).toEqual(['DUP-1']);
    expect(out.questions[0].sourceRow).toBe(2);
    expect(out.problems).toHaveLength(1);
    expect(out.problems[0].row).toBe(3);
    expect(out.problems[0].errors.map((e) => e.code)).toEqual(['duplicate_id']);
    expect([undefined, 'question_id']).toContain(out.problems[0].errors[0].field);
  });

  it('C1.16 options differing only in case are not duplicates', () => {
    const out = run([row({ option_b_en: 'seychelles' })]);
    expect(out.problems).toEqual([]);
    expect(out.questions[0].options.en).toEqual(['Seychelles', 'seychelles', 'Rwanda', 'Malawi']);
  });

  it('C1.17 a row with 3 faults reports all 3, yields no question, row = spreadsheet row', () => {
    const out = run([row(), row(), row({ category: '', question_ur: '', correct_option: 'G' })]);
    expect(out.questions).toHaveLength(2);
    expect(out.questions.map((q) => q.sourceRow)).toEqual([2, 3]);
    expect(out.problems).toHaveLength(1);
    const p = out.problems[0] as Problem;
    expect(p.row).toBe(4);
    expect(p.errors).toHaveLength(3);
    expect(p.errors).toContainEqual({ code: 'missing_category', field: 'category' });
    expect(p.errors).toContainEqual({ code: 'missing_question_text', field: 'question_ur' });
    const ci = p.errors.find((e) => e.code === 'correct_invalid');
    expect(ci).toBeDefined();
  });

  it('C1.17 rows with problems keep their own row numbers among good rows', () => {
    const out = run([row({ category: '' }), row(), row({ correct_option: '' }), row()]);
    expect(out.problems.map((p) => p.row)).toEqual([2, 4]);
    expect(out.questions.map((q) => q.sourceRow)).toEqual([3, 5]);
  });

  it('C1.18 trailing empty options (e, f) are ignored', () => {
    const out = run([row({ option_e_en: '', option_f_en: '', option_e_ur: '  ', option_f_ur: '​' })]);
    expect(out.problems).toEqual([]);
    expect(out.questions[0].options.en).toHaveLength(4);
    expect(out.questions[0].options.ur).toHaveLength(4);
  });

  it('C1.18 filled e/f options are included (6 options)', () => {
    const out = run([
      row({ option_e_en: 'Comoros', option_f_en: 'Togo', option_e_ur: 'E-ur', option_f_ur: 'F-ur', correct_option: 'F' }),
    ]);
    expect(out.problems).toEqual([]);
    expect(out.questions[0].options.en).toEqual(['Seychelles', 'Gambia', 'Rwanda', 'Malawi', 'Comoros', 'Togo']);
    expect(out.questions[0].correctIndex).toBe(5);
  });

  it("C1.19 number format: '2' -> index 1", () => {
    const out = run([row({ correct_option: '2' })], { correctFormat: 'number' });
    expect(out.problems).toEqual([]);
    expect(out.questions[0].correctIndex).toBe(1);
  });

  it("C1.19 letter format is case-insensitive: 'c' -> index 2", () => {
    const out = run([row({ correct_option: ' c ' })]);
    expect(out.problems).toEqual([]);
    expect(out.questions[0].correctIndex).toBe(2);
  });

  it("C1.19 text format (en): ' seychelles ' -> index 0", () => {
    const out = run([row({ correct_option: ' seychelles ' })], { correctFormat: 'text', correctTextLang: 'en' });
    expect(out.problems).toEqual([]);
    expect(out.questions[0].correctIndex).toBe(0);
  });

  it('C1.19 text format (ur): Urdu option text -> its index', () => {
    const out = run([row({ correct_option: UR_OPTS1[1] })], { correctFormat: 'text', correctTextLang: 'ur' });
    expect(out.problems).toEqual([]);
    expect(out.questions[0].correctIndex).toBe(1);
  });

  it('C1.20 fixed category applies to every row', () => {
    const mapping = { ...EXT_MAPPING, category: { fixed: 'General Knowledge' } };
    const out = run([row({ category: 'History' }), row({ category: '' })], { mapping: mapping as any });
    expect(out.problems).toEqual([]);
    expect(out.questions.map((q) => q.categoryId)).toEqual(['gk', 'gk']);
  });

  it('C1.20 category value is matched trimmed and case-insensitively', () => {
    const out = run([row({ category: '  GENERAL knowledge ' })]);
    expect(out.problems).toEqual([]);
    expect(out.questions[0].categoryId).toBe('gk');
  });

  it('C1.21 active values', () => {
    const truthy = ['yes', 'Y', '1', 'TRUE', 'True', ''];
    const falsy = ['no', 'N', '0', 'false', 'FALSE'];
    const out = run([...truthy, ...falsy].map((v) => row({ active: v })));
    expect(out.problems).toEqual([]);
    expect(out.questions.map((q) => q.active)).toEqual([...truthy.map(() => true), ...falsy.map(() => false)]);
  });

  it('C1.22 no question_id mapping -> externalId null', () => {
    const { question_id: _omit, ...mapping } = EXT_MAPPING;
    const out = run([row(), row()], { mapping: mapping as any });
    expect(out.problems).toEqual([]);
    expect(out.questions.map((q) => q.externalId)).toEqual([null, null]);
  });

  it('C1.22 empty question_id cell -> externalId null (and no duplicate_id between empty ids)', () => {
    const out = run([row({ question_id: '' }), row({ question_id: '  ' })]);
    expect(out.problems).toEqual([]);
    expect(out.questions.map((q) => q.externalId)).toEqual([null, null]);
  });
});

describe('C1 problemRowsCsv', () => {
  const headers = ['id', 'category', 'text'];
  const rows = [
    ['1', 'GK', 'plain'],
    ['2', 'Fiqh, Basic', 'He said "hi"'],
    ['3', 'x', 'line1\nline2'],
  ];
  const problems: Problem[] = [
    { row: 3, errors: [{ code: 'unknown_category', field: 'category' }, { code: 'missing_correct' }] },
    { row: 4, errors: [{ code: 'missing_category', field: 'category' }] },
  ];

  it('C1.23 header + errors column, problem rows with codes joined by "; "', () => {
    const csv = problemRowsCsv(headers, rows, problems as any);
    expect(csv.charCodeAt(0)).not.toBe(0xfeff);
    expect(parseCsv(csv)).toEqual([
      ['id', 'category', 'text', 'errors'],
      ['2', 'Fiqh, Basic', 'He said "hi"', 'unknown_category; missing_correct'],
      ['3', 'x', 'line1\nline2', 'missing_category'],
    ]);
  });

  it('C1.23 exact text: CRLF row ends and RFC 4180 quoting', () => {
    const csv = problemRowsCsv(headers, rows, problems as any);
    const expected =
      'id,category,text,errors\r\n' +
      '2,"Fiqh, Basic","He said ""hi""",unknown_category; missing_correct\r\n' +
      '3,x,"line1\nline2",missing_category';
    // a single trailing CRLF is optional
    expect(csv.replace(/\r\n$/, '')).toBe(expected);
  });

  it('C1.23 problems given out of order are written in row order', () => {
    const csv = problemRowsCsv(headers, rows, [...problems].reverse() as any);
    expect(parseCsv(csv).map((r) => r[0])).toEqual(['id', '2', '3']);
  });

  it('C1.23 round-trips Urdu and quoted cells through parseCsv', () => {
    const h = ['question_id', 'question_ur', 'option_a_ur'];
    const r = [['Q,1', UR_Q1, '"' + UR_OPTS1[0] + '"\r\nnext']];
    const csv = problemRowsCsv(h, r, [{ row: 2, errors: [{ code: 'invalid_id', field: 'question_id' }] }] as any);
    expect(parseCsv(csv)).toEqual([
      [...h, 'errors'],
      [...r[0], 'invalid_id'],
    ]);
  });
});

// Contract §C4 (owner, 2026-12-18): keep U+200C / U+200D inside question and option text.
describe('C4 Urdu joiners', () => {
  const Z = '\u200C';
  const J = '\u200D';
  it('C4.1 joiners between letters survive in question and option text; edge joiners and other invisibles go', () => {
    const out = run([
      row({
        question_ur: `${Z}خوش${Z}قسمت کون ہے؟\u200B`,
        option_a_ur: `پی${Z}ٹی${Z}آئی`,
        option_b_ur: `نیک${J}نام${Z}`,
        question_en: `Who${Z}is lucky?`,
      }),
    ]);
    expect(out.problems).toEqual([]);
    const q = out.questions[0];
    expect(q.text.ur).toBe(`خوش${Z}قسمت کون ہے؟`);
    expect(q.options.ur![0]).toBe(`پی${Z}ٹی${Z}آئی`);
    expect(q.options.ur![1]).toBe(`نیک${J}نام`);
    expect(q.text.en).toBe(`Who${Z}is lucky?`);
  });

  it('C4.2 non-text columns still drop joiners; a text cell of only joiners is empty', () => {
    const ok = run([row({ question_id: `GK${Z}-9`, correct_option: `${Z}b${J}` })]);
    expect(ok.problems).toEqual([]);
    expect(ok.questions[0].externalId).toBe('GK-9');
    const empty = run([row({ question_ur: ` ${Z}${J} ` })]);
    expect(empty.questions).toHaveLength(0);
    expect(JSON.stringify(empty.problems)).toContain('missing_question_text');
  });
});

