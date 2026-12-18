import { describe, expect, it } from 'vitest';
import { autoMapColumns, detectCorrectFormat, mappableFields, parseCsv } from '@quiz/shared';
import {
  EXAMPLE_HEADER_LINE,
  EXAMPLE_HEADERS,
  EXAMPLE_ROW1,
  EXAMPLE_ROW1_LINE,
  EXAMPLE_ROW2,
  EXAMPLE_ROW2_LINE,
} from './example-data';

describe('C1 parseCsv', () => {
  it('C1.1 simple 2x3', () => {
    expect(parseCsv('a,b,c\nd,e,f')).toEqual([
      ['a', 'b', 'c'],
      ['d', 'e', 'f'],
    ]);
  });

  it('C1.1 leading BOM is stripped from the first cell', () => {
    const rows = parseCsv('﻿question_id,category\nx,y');
    expect(rows).toEqual([
      ['question_id', 'category'],
      ['x', 'y'],
    ]);
    expect(rows[0][0]).toBe('question_id');
  });

  it('C1.2 quoted comma, escaped quotes and quoted CRLF stay in one cell', () => {
    const text = 'x,"a,b","say ""hi""","l1\r\nl2",z\r\n';
    expect(parseCsv(text)).toEqual([['x', 'a,b', 'say "hi"', 'l1\r\nl2', 'z']]);
  });

  it('C1.2 quoted LF and quoted empty string', () => {
    expect(parseCsv('"l1\nl2",""\nq,r')).toEqual([
      ['l1\nl2', ''],
      ['q', 'r'],
    ]);
  });

  it('C1.3 CRLF and LF row ends; trailing newline adds no row', () => {
    expect(parseCsv('a,b\r\nc,d\ne,f\r\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
      ['e', 'f'],
    ]);
    expect(parseCsv('a,b\nc,d\n')).toEqual([
      ['a', 'b'],
      ['c', 'd'],
    ]);
  });

  it('C1.3 fully empty rows are dropped (",,,", blank lines, whitespace-only cells)', () => {
    expect(parseCsv('a,b,c,d\n,,,\r\ne,f,g,h\n\n , ,\t, \nlast,,,\n')).toEqual([
      ['a', 'b', 'c', 'd'],
      ['e', 'f', 'g', 'h'],
      ['last', '', '', ''],
    ]);
  });

  it('C1.3 cells are not trimmed or otherwise modified', () => {
    expect(parseCsv(' a , b \n')).toEqual([[' a ', ' b ']]);
  });

  it('C1.4 requirements example (en+ur) parses into 13 cells per row with exact Urdu text', () => {
    const rows = parseCsv(`${EXAMPLE_HEADER_LINE}\n${EXAMPLE_ROW1_LINE}\n${EXAMPLE_ROW2_LINE}\n`);
    expect(rows).toHaveLength(3);
    for (const r of rows) expect(r).toHaveLength(13);
    expect(rows[0]).toEqual(EXAMPLE_HEADERS);
    expect(rows[1]).toEqual(EXAMPLE_ROW1);
    expect(rows[2]).toEqual(EXAMPLE_ROW2);
    expect(rows[1][3]).toBe('افریقہ کا سب سے چھوٹا ملک کون سا ہے؟');
    expect(rows[1][8]).toBe('سیشلز');
  });

  it('C1.4 example with CRLF row ends and a BOM gives the same rows', () => {
    const rows = parseCsv(`﻿${EXAMPLE_HEADER_LINE}\r\n${EXAMPLE_ROW1_LINE}\r\n${EXAMPLE_ROW2_LINE}\r\n`);
    expect(rows).toEqual([EXAMPLE_HEADERS, EXAMPLE_ROW1, EXAMPLE_ROW2]);
  });
});

const LETTERS = ['a', 'b', 'c', 'd', 'e', 'f'];

describe('C1 mappableFields', () => {
  it('C1.5 order for [en, ur] is exactly as the contract (19 fields)', () => {
    const expected = [
      'question_id',
      'category',
      'question_en',
      ...LETTERS.map((l) => `option_${l}_en`),
      'question_ur',
      ...LETTERS.map((l) => `option_${l}_ur`),
      'correct_option',
      'image',
      'active',
    ];
    expect(expected).toHaveLength(19);
    expect(mappableFields(['en', 'ur'])).toEqual(expected);
  });

  it('C1.5 follows the given language order', () => {
    const f = mappableFields(['ur', 'en']);
    expect(f.indexOf('question_ur')).toBeLessThan(f.indexOf('question_en'));
    expect(mappableFields(['ro'])).toEqual([
      'question_id',
      'category',
      'question_ro',
      ...LETTERS.map((l) => `option_${l}_ro`),
      'correct_option',
      'image',
      'active',
    ]);
  });
});

describe('C1 autoMapColumns', () => {
  it('C1.6 requirements example headers map exactly', () => {
    const { mapping, how } = autoMapColumns(EXAMPLE_HEADERS, ['en', 'ur']);
    const expected = Object.fromEntries(EXAMPLE_HEADERS.map((h, i) => [h, { column: i }]));
    expect(mapping).toEqual(expected);
    expect(how).toEqual(Object.fromEntries(EXAMPLE_HEADERS.map((h) => [h, 'exact'])));
  });

  const SHORT = ['Q', 'A', 'B', 'C', 'D', 'Answer', 'Topic'];

  it('C1.7 short headers with one language map by synonym', () => {
    const { mapping, how } = autoMapColumns(SHORT, ['ur']);
    expect(mapping).toEqual({
      question_ur: { column: 0 },
      option_a_ur: { column: 1 },
      option_b_ur: { column: 2 },
      option_c_ur: { column: 3 },
      option_d_ur: { column: 4 },
      correct_option: { column: 5 },
      category: { column: 6 },
    });
    expect(how).toEqual({
      question_ur: 'synonym',
      option_a_ur: 'synonym',
      option_b_ur: 'synonym',
      option_c_ur: 'synonym',
      option_d_ur: 'synonym',
      correct_option: 'synonym',
      category: 'synonym',
    });
  });

  it('C1.8 same headers with two languages: question/options unmapped, correct + category mapped', () => {
    const { mapping, how } = autoMapColumns(SHORT, ['en', 'ur']);
    expect(mapping).toEqual({ correct_option: { column: 5 }, category: { column: 6 } });
    expect(how).toEqual({ correct_option: 'synonym', category: 'synonym' });
  });

  it('C1.9 language words place columns in the right language', () => {
    const headers = [
      'Sawal (Urdu)',
      'Question - English',
      'Option 1 Urdu',
      'Option 2 Urdu',
      'Option 1 English',
      'Option 2 English',
      'Correct Answer',
    ];
    const { mapping, how } = autoMapColumns(headers, ['ur', 'en']);
    expect(mapping).toEqual({
      question_ur: { column: 0 },
      question_en: { column: 1 },
      option_a_ur: { column: 2 },
      option_b_ur: { column: 3 },
      option_a_en: { column: 4 },
      option_b_en: { column: 5 },
      correct_option: { column: 6 },
    });
    for (const k of Object.keys(mapping)) expect(how[k as keyof typeof how]).toBe('synonym');
  });

  it.each(['QUESTION_EN', ' question en ', 'Question.En', 'question-en', 'Question:EN'])(
    'C1.10 %j is an exact match for question_en',
    (header) => {
      const { mapping, how } = autoMapColumns([header], ['en']);
      expect(mapping).toEqual({ question_en: { column: 0 } });
      expect(how).toEqual({ question_en: 'exact' });
    },
  );

  it('C1.10 separator/case-insensitive exact match for other fields', () => {
    const { mapping, how } = autoMapColumns(['Option C UR', 'CORRECT-OPTION', 'Question:ID'], ['ur']);
    expect(mapping).toEqual({
      option_c_ur: { column: 0 },
      correct_option: { column: 1 },
      question_id: { column: 2 },
    });
    expect(how).toEqual({ option_c_ur: 'exact', correct_option: 'exact', question_id: 'exact' });
  });

  it('C1.11 exact beats synonym and a column is never used twice', () => {
    const { mapping, how } = autoMapColumns(['question_en', 'Question English'], ['en']);
    expect(mapping).toEqual({ question_en: { column: 0 } });
    expect(how).toEqual({ question_en: 'exact' });
    const used = Object.values(mapping).map((s) => (s as { column: number }).column);
    expect(used).not.toContain(1);
  });

  it('C1.11 exact wins even when the synonym column comes first', () => {
    const { mapping, how } = autoMapColumns(['Question English', 'question_en'], ['en']);
    expect(mapping).toEqual({ question_en: { column: 1 } });
    expect(how).toEqual({ question_en: 'exact' });
  });

  it('C1.11 no column is mapped to two fields', () => {
    const headers = ['A', 'Option 1', 'option_a_en', 'Answer', 'Key'];
    const { mapping } = autoMapColumns(headers, ['en']);
    const cols = Object.values(mapping).map((s) => (s as { column: number }).column);
    expect(new Set(cols).size).toBe(cols.length);
    expect(mapping.option_a_en).toEqual({ column: 2 });
    expect(mapping.correct_option).toEqual({ column: 3 });
  });

  it('C1.12 fields of disabled languages are never mapped', () => {
    expect(autoMapColumns(['question_ro'], ['en']).mapping).toEqual({});
    expect(autoMapColumns(['option_a_ur', 'Question Urdu'], ['en']).mapping).toEqual({});
  });
});

describe('C1 detectCorrectFormat', () => {
  it("C1.13 ['A','b','',' C'] -> letter", () => {
    expect(detectCorrectFormat(['A', 'b', '', ' C'])).toBe('letter');
  });
  it("C1.13 ['1','4','6'] -> number", () => {
    expect(detectCorrectFormat(['1', '4', '6'])).toBe('number');
  });
  it("C1.13 ['1','7'] -> text", () => {
    expect(detectCorrectFormat(['1', '7'])).toBe('text');
  });
  it("C1.13 ['A','1'] -> text", () => {
    expect(detectCorrectFormat(['A', '1'])).toBe('text');
  });
  it("C1.13 [] and ['',' '] -> letter", () => {
    expect(detectCorrectFormat([])).toBe('letter');
    expect(detectCorrectFormat(['', ' '])).toBe('letter');
  });
  it('C1.13 option text values -> text', () => {
    expect(detectCorrectFormat(['Seychelles', '366'])).toBe('text');
  });
});
