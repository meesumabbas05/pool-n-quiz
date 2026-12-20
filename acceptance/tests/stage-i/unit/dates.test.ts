/**
 * Stage I §I1 (docs/contracts/stage-i-dob-age-submission-id.md): calendar dates, DoB validation, age.
 * Dates are plain 'YYYY-MM-DD' strings; no Date objects or time zones inside these functions.
 */
import { describe, expect, it } from 'vitest';
import { ageCheck, ageOn, isCalendarDate, validateDob, type AgeLimit } from '@quiz/shared';

describe('I1 isCalendarDate', () => {
  it('I1.1 real dates in range are valid, including Gregorian leap days', () => {
    for (const s of [
      '2024-02-29', // leap year
      '2000-02-29', // divisible by 400: leap
      '2196-02-29',
      '2023-02-28',
      '2023-01-31',
      '2023-03-31',
      '2023-04-30',
      '2023-12-31',
      '2010-05-15',
    ]) {
      expect(isCalendarDate(s), s).toBe(true);
    }
  });

  it('I1.1 non-leap 29 Feb is invalid, including 1900, 2100 and 2200 (divisible by 100, not 400)', () => {
    for (const s of ['2023-02-29', '1900-02-29', '2100-02-29', '2200-02-29', '2024-02-30', '2000-02-30']) {
      expect(isCalendarDate(s), s).toBe(false);
    }
  });

  it('I1.1 bounds: 1900-01-01 and 2200-12-31 inclusive, outside them invalid', () => {
    expect(isCalendarDate('1900-01-01')).toBe(true);
    expect(isCalendarDate('2200-12-31')).toBe(true);
    expect(isCalendarDate('1899-12-31')).toBe(false);
    expect(isCalendarDate('2201-01-01')).toBe(false);
    expect(isCalendarDate('0000-01-01')).toBe(false);
    expect(isCalendarDate('9999-12-31')).toBe(false);
  });

  it('I1.1 month 00/13, day 00 and days past the month end are invalid', () => {
    for (const s of ['2023-00-10', '2023-13-01', '2023-01-00', '2023-01-32', '2023-04-31', '2023-06-31', '2023-09-31', '2023-11-31']) {
      expect(isCalendarDate(s), s).toBe(false);
    }
  });

  it('I1.1 malformed strings are invalid (exactly 4-2-2 digits)', () => {
    for (const s of [
      '',
      'abc',
      '2023-1-01',
      '2023-01-1',
      '23-01-01',
      '02023-01-01',
      '2023/01/01',
      '2023.01.01',
      '20230101',
      '2023-01-01T00:00',
      '2023-01-01Z',
      '+2023-01-01',
      '-2023-01-01',
      '2023-0a-01',
      '2023--01-01',
      '01-01-2023',
    ]) {
      expect(isCalendarDate(s), JSON.stringify(s)).toBe(false);
    }
  });

  it('I1.1 surrounding or inner whitespace is invalid (no trimming here)', () => {
    for (const s of [' 2023-01-01', '2023-01-01 ', '2023-01-01\n', '\t2023-01-01', '2023 -01-01', '2023-01 -01']) {
      expect(isCalendarDate(s), JSON.stringify(s)).toBe(false);
    }
  });

  it('I1.1 non-strings are invalid', () => {
    for (const v of [undefined, null, 20230101, 0, true, {}, [], ['2023-01-01'], new Date('2023-01-01')]) {
      expect(isCalendarDate(v), String(v)).toBe(false);
    }
  });
});

describe('I1 validateDob', () => {
  const TODAY = '2026-12-20';

  it('I1.2 undefined, null, empty or blank -> dob_required', () => {
    for (const v of [undefined, null, '', ' ', '   \t\n ']) {
      expect(validateDob(v, TODAY), JSON.stringify(v)).toEqual({ ok: false, code: 'dob_required' });
    }
  });

  it('I1.2 a non-string -> type_invalid', () => {
    for (const v of [20100515, 0, true, false, {}, [], ['2010-05-15'], { dob: '2010-05-15' }]) {
      expect(validateDob(v, TODAY), JSON.stringify(v)).toEqual({ ok: false, code: 'type_invalid' });
    }
  });

  it('I1.2 the input is trimmed first; the trimmed date is returned', () => {
    expect(validateDob('2010-05-15', TODAY)).toEqual({ ok: true, dob: '2010-05-15' });
    expect(validateDob('  2010-05-15 ', TODAY)).toEqual({ ok: true, dob: '2010-05-15' });
    expect(validateDob('\t2010-05-15\n', TODAY)).toEqual({ ok: true, dob: '2010-05-15' });
  });

  it('I1.2 not a calendar date -> dob_invalid', () => {
    for (const v of ['2010-02-30', '2011-02-29', '1900-02-29', '2010-5-15', '15/05/2010', '15-05-2010', 'abc', '1899-12-31', '2010-13-01', '2010-05-15x']) {
      expect(validateDob(v, TODAY), v).toEqual({ ok: false, code: 'dob_invalid' });
    }
  });

  it('I1.2 a leap day is a valid DoB', () => {
    expect(validateDob('2012-02-29', TODAY)).toEqual({ ok: true, dob: '2012-02-29' });
  });

  it('I1.2 today is allowed; tomorrow and later -> dob_in_future', () => {
    expect(validateDob(TODAY, TODAY)).toEqual({ ok: true, dob: TODAY });
    expect(validateDob('2026-12-19', TODAY)).toEqual({ ok: true, dob: '2026-12-19' });
    expect(validateDob('2026-12-21', TODAY)).toEqual({ ok: false, code: 'dob_in_future' });
    expect(validateDob('2027-01-01', TODAY)).toEqual({ ok: false, code: 'dob_in_future' });
    expect(validateDob('2200-12-31', TODAY)).toEqual({ ok: false, code: 'dob_in_future' });
    expect(validateDob(' 2026-12-21 ', TODAY)).toEqual({ ok: false, code: 'dob_in_future' });
  });

  it('I1.2 the future check compares whole dates across month and year ends', () => {
    expect(validateDob('2027-01-01', '2026-12-31')).toEqual({ ok: false, code: 'dob_in_future' });
    expect(validateDob('2026-12-31', '2026-12-31')).toEqual({ ok: true, dob: '2026-12-31' });
    expect(validateDob('2024-03-01', '2024-02-29')).toEqual({ ok: false, code: 'dob_in_future' });
    expect(validateDob('2024-02-29', '2024-03-01')).toEqual({ ok: true, dob: '2024-02-29' });
    expect(validateDob('2026-02-01', '2026-01-31')).toEqual({ ok: false, code: 'dob_in_future' });
  });
});

describe('I1 ageOn', () => {
  it('I1.3 the day before, on and after a birthday', () => {
    expect(ageOn('2010-05-15', '2026-05-14')).toBe(15);
    expect(ageOn('2010-05-15', '2026-05-15')).toBe(16);
    expect(ageOn('2010-05-15', '2026-05-16')).toBe(16);
    expect(ageOn('2010-05-15', '2027-05-14')).toBe(16);
  });

  it('I1.3 month and year boundaries', () => {
    expect(ageOn('2010-12-31', '2026-12-30')).toBe(15);
    expect(ageOn('2010-12-31', '2026-12-31')).toBe(16);
    expect(ageOn('2010-12-31', '2027-01-01')).toBe(16);
    expect(ageOn('2011-01-01', '2026-12-31')).toBe(15);
    expect(ageOn('2011-01-01', '2027-01-01')).toBe(16);
    expect(ageOn('2010-06-01', '2026-05-31')).toBe(15);
  });

  it('I1.3 born on the day measured -> 0; a few months later -> 0', () => {
    expect(ageOn('2026-12-20', '2026-12-20')).toBe(0);
    expect(ageOn('2026-01-01', '2026-12-31')).toBe(0);
    expect(ageOn('2025-12-31', '2026-12-31')).toBe(1);
  });

  it('I1.3 a 29 Feb birthday is reached on 1 Mar in non-leap years', () => {
    expect(ageOn('2012-02-29', '2023-02-28')).toBe(10);
    expect(ageOn('2012-02-29', '2023-03-01')).toBe(11);
    expect(ageOn('2012-02-29', '2025-02-28')).toBe(12);
    expect(ageOn('2012-02-29', '2025-03-01')).toBe(13);
  });

  it('I1.3 a 29 Feb birthday is reached on 29 Feb in leap years', () => {
    expect(ageOn('2012-02-29', '2024-02-28')).toBe(11);
    expect(ageOn('2012-02-29', '2024-02-29')).toBe(12);
    expect(ageOn('2012-02-29', '2024-03-01')).toBe(12);
    expect(ageOn('2000-02-29', '2100-02-28')).toBe(99); // 2100 is not a leap year
    expect(ageOn('2000-02-29', '2100-03-01')).toBe(100);
  });

  it('I1.3 asOf before dob -> 0 or negative', () => {
    expect(ageOn('2020-05-15', '2010-05-15')).toBeLessThanOrEqual(0);
    expect(ageOn('2020-05-15', '2020-05-14')).toBeLessThanOrEqual(0);
  });
});

describe('I1 ageCheck', () => {
  const LIMIT: AgeLimit = { minAge: 8, maxAge: 14, asOf: '2027-01-01' };

  it('I1.4 no active limit -> null (missing, both ages null, or asOf null)', () => {
    for (const limit of [undefined, null, { minAge: null, maxAge: null, asOf: '2027-01-01' }, { minAge: 8, maxAge: 14, asOf: null }, { minAge: 8, maxAge: null, asOf: null }, { minAge: null, maxAge: null, asOf: null }] as (AgeLimit | null | undefined)[]) {
      expect(ageCheck('2010-05-15', limit), JSON.stringify(limit)).toBeNull();
      expect(ageCheck(null, limit), `no dob, ${JSON.stringify(limit)}`).toBeNull();
    }
  });

  it('I1.4 active limit and no dob -> no_dob', () => {
    expect(ageCheck(null, LIMIT)).toBe('no_dob');
    expect(ageCheck(null, { minAge: 8, maxAge: null, asOf: '2027-01-01' })).toBe('no_dob');
    expect(ageCheck(null, { minAge: null, maxAge: 14, asOf: '2027-01-01' })).toBe('no_dob');
  });

  it('I1.4 bounds are inclusive (8 to 14 as of 2027-01-01)', () => {
    expect(ageCheck('2019-01-02', LIMIT)).toBe('too_young'); // 7 (8 tomorrow)
    expect(ageCheck('2019-01-01', LIMIT)).toBe('ok'); // 8 on the day
    expect(ageCheck('2015-06-01', LIMIT)).toBe('ok'); // 11
    expect(ageCheck('2012-01-02', LIMIT)).toBe('ok'); // 14 (15 tomorrow)
    expect(ageCheck('2012-01-01', LIMIT)).toBe('too_old'); // 15 on the day
    expect(ageCheck('2026-12-31', LIMIT)).toBe('too_young'); // 0
    expect(ageCheck('1950-01-01', LIMIT)).toBe('too_old');
  });

  it('I1.4 min-only limit: no upper bound', () => {
    const minOnly: AgeLimit = { minAge: 8, maxAge: null, asOf: '2027-01-01' };
    expect(ageCheck('2019-01-02', minOnly)).toBe('too_young');
    expect(ageCheck('2019-01-01', minOnly)).toBe('ok');
    expect(ageCheck('1930-01-01', minOnly)).toBe('ok');
  });

  it('I1.4 max-only limit: no lower bound', () => {
    const maxOnly: AgeLimit = { minAge: null, maxAge: 14, asOf: '2027-01-01' };
    expect(ageCheck('2026-12-31', maxOnly)).toBe('ok');
    expect(ageCheck('2012-01-02', maxOnly)).toBe('ok');
    expect(ageCheck('2012-01-01', maxOnly)).toBe('too_old');
  });

  it('I1.4 equal min and max: only that age is ok', () => {
    const exact: AgeLimit = { minAge: 10, maxAge: 10, asOf: '2027-01-01' };
    expect(ageCheck('2017-01-02', exact)).toBe('too_young');
    expect(ageCheck('2017-01-01', exact)).toBe('ok');
    expect(ageCheck('2016-01-02', exact)).toBe('ok');
    expect(ageCheck('2016-01-01', exact)).toBe('too_old');
  });

  it('I1.4 uses ageOn on asOf (29 Feb birthday, non-leap asOf)', () => {
    const limit: AgeLimit = { minAge: 11, maxAge: null, asOf: '2023-02-28' };
    expect(ageCheck('2012-02-29', limit)).toBe('too_young'); // 10 on 2023-02-28
    expect(ageCheck('2012-02-29', { ...limit, asOf: '2023-03-01' })).toBe('ok'); // 11
  });
});
