import { describe, expect, it } from 'vitest';
import { buildImport, parseCsv, problemRowsCsv } from '@quiz/shared';

// Added after the Stage C review.
describe('C7 review fixes', () => {
  it('C7.1 problemRowsCsv pads short rows so the codes stay under the errors header (R-C1)', () => {
    const headers = ['question_id', 'category', 'question_en', 'option_a_en', 'option_b_en', 'correct_option', 'image', 'active'];
    const out = problemRowsCsv(headers, [['2', '', 'Q?', 'x', 'y', 'A']], [
      { row: 2, errors: [{ code: 'missing_category', field: 'category' }] },
    ]);
    const rows = parseCsv(out);
    expect(rows[0][rows[0].length - 1]).toBe('errors');
    expect(rows[1]).toHaveLength(rows[0].length);
    expect(rows[1][rows[0].length - 1]).toBe('missing_category');
    expect(rows[1][6]).toBe('');
  });

  it('C7.2 ids Firestore reserves are invalid_id (R-C2)', () => {
    const headers = ['question_id', 'category', 'question_en', 'option_a_en', 'option_b_en', 'correct_option'];
    const mapping = Object.fromEntries(headers.map((h, i) => [h, { column: i }])) as any;
    for (const id of ['.', '..', '__x__']) {
      const r = buildImport({
        headers, rows: [[id, 'gk', 'Q', 'a', 'b', 'A']], mapping, languages: ['en'],
        correctFormat: 'letter', categoryMap: { gk: 'gk' },
      });
      expect(r.questions).toHaveLength(0);
      expect(r.problems[0].errors.map((e) => e.code)).toContain('invalid_id');
    }
  });
});
