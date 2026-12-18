import { describe, expect, it } from 'vitest';
import { isEnglishName } from '@quiz/shared';
import { expectCallError, expectOk } from '../harness/emulators';
import { errorCodes, freshQuizQ, identity, start } from './helpers';

// Contract §D10 (PLAN Decision 9): names are typed in English only.
describe('D10 English-only names', () => {
  it('D10.1 isEnglishName accepts English names with space . \' -', () => {
    for (const ok of ['Ali', 'Muhammad Ali', 'M. Ali', "O'Brien", 'Abdul-Rahman', '  Fatima  ', 'a', 'ALI KHAN']) {
      expect(isEnglishName(ok), ok).toBe(true);
    }
  });

  it('D10.2 isEnglishName rejects other scripts, digits, accents and no letters', () => {
    for (const bad of [
      'علی', 'Ali علی', 'فاطمہ', 'José', 'Ali2', '123', '', '   ', '.-\'', 'Ali_Khan', 'Ali@x', 'Ali😀',
      'Ａli', // full-width A
      'Ali\tKhan',
    ]) {
      expect(isEnglishName(bad), JSON.stringify(bad)).toBe(false);
    }
  });

  it('D10.3 startAttempt rejects a non-English name or father name and writes nothing', async () => {
    const q = await freshQuizQ();
    const cases: [Record<string, string>, string][] = [
      [{ name: 'علی' }, 'name_not_english'],
      [{ fatherName: 'عبد اللہ' }, 'father_name_not_english'],
      [{ name: 'José' }, 'name_not_english'],
      [{ name: 'Ali2' }, 'name_not_english'],
    ];
    for (const [over, code] of cases) {
      const res = await start(q.slug, identity(over));
      expectCallError(res, 'INVALID_ARGUMENT', 'validation_failed');
      expect(errorCodes(res)).toContain(code);
    }
    const both = await start(q.slug, identity({ name: 'علی', fatherName: 'عبد' }));
    expect(errorCodes(both)).toEqual(expect.arrayContaining(['name_not_english', 'father_name_not_english']));
    // empty still reports required, not not_english
    expect(errorCodes(await start(q.slug, identity({ name: '   ' })))).toContain('name_required');
    // and an English name with punctuation is accepted
    expectOk(await start(q.slug, identity({ name: "Abdul-Rahman O'Neil", fatherName: 'M. Yusuf' })));
  });
});
