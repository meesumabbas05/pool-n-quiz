/** Stage I §I2: QuizConfig.ageLimit validation; ageLimit is not a locked field. */
import { describe, expect, it } from 'vitest';
import { LOCKED_FIELDS, lockedFieldChanges, validateQuizConfig, type QuizConfig } from '@quiz/shared';

function base(): QuizConfig {
  return {
    title: 'Test',
    slug: 'test-quiz',
    durationSec: 600,
    questionsPerAttempt: 10,
    categories: [
      { id: 'a', name: 'Fiqh', count: 6 },
      { id: 'b', name: 'Seerah', count: 4 },
    ],
    languages: ['en', 'ur'],
    marksPerQuestion: 1,
    negativeMarking: { enabled: true, penalty: 0.25 },
    rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
    display: { shuffleOptions: true, autoSubmitAfterSwitches: 0, tabWarningText: {} },
  } as QuizConfig;
}

type Err = { field: string; code: string };
const AS_OF = '2027-01-01';

function withLimit(ageLimit: unknown): QuizConfig {
  return { ...base(), ageLimit } as unknown as QuizConfig;
}
function errorsFor(ageLimit: unknown): Err[] {
  const res = validateQuizConfig(withLimit(ageLimit));
  return res.ok ? [] : res.errors;
}
function expectValid(ageLimit: unknown) {
  expect(validateQuizConfig(withLimit(ageLimit)), JSON.stringify(ageLimit)).toEqual({ ok: true });
}

describe('I2 validateQuizConfig ageLimit', () => {
  it('I2.1 missing, null or an all-null limit is valid', () => {
    expect(validateQuizConfig(base())).toEqual({ ok: true });
    expectValid(undefined);
    expectValid(null);
    expectValid({ minAge: null, maxAge: null, asOf: null });
  });

  it('I2.1 full, single-sided and asOf-only limits are valid', () => {
    expectValid({ minAge: 8, maxAge: 14, asOf: AS_OF });
    expectValid({ minAge: 8, maxAge: null, asOf: AS_OF });
    expectValid({ minAge: null, maxAge: 14, asOf: AS_OF });
    expectValid({ minAge: null, maxAge: null, asOf: AS_OF }); // age shown, nothing checked
    expectValid({ minAge: 10, maxAge: 10, asOf: AS_OF }); // min == max
    expectValid({ minAge: 1, maxAge: 100, asOf: AS_OF }); // range bounds
    expectValid({ minAge: 1, maxAge: 1, asOf: '2024-02-29' });
    expectValid({ minAge: 100, maxAge: 100, asOf: '1900-01-01' });
  });

  it('I2.2 ageLimit that is not null or an object -> {ageLimit, type_invalid}', () => {
    for (const v of ['8-14', 14, true, false, 0, '']) {
      expect(errorsFor(v), JSON.stringify(v)).toEqual([{ field: 'ageLimit', code: 'type_invalid' }]);
    }
  });

  it('I2.3 minAge / maxAge not a number -> type_invalid on that field', () => {
    expect(errorsFor({ minAge: '8', maxAge: null, asOf: AS_OF })).toEqual([{ field: 'ageLimit.minAge', code: 'type_invalid' }]);
    expect(errorsFor({ minAge: true, maxAge: null, asOf: AS_OF })).toEqual([{ field: 'ageLimit.minAge', code: 'type_invalid' }]);
    expect(errorsFor({ minAge: {}, maxAge: null, asOf: AS_OF })).toEqual([{ field: 'ageLimit.minAge', code: 'type_invalid' }]);
    expect(errorsFor({ minAge: null, maxAge: '14', asOf: AS_OF })).toEqual([{ field: 'ageLimit.maxAge', code: 'type_invalid' }]);
    expect(errorsFor({ minAge: null, maxAge: [14], asOf: AS_OF })).toEqual([{ field: 'ageLimit.maxAge', code: 'type_invalid' }]);
  });

  it('I2.3 minAge / maxAge out of 1..100 or not an integer -> age_invalid on that field', () => {
    for (const n of [0, -1, 101, 1000, 8.5, 0.5, 99.99]) {
      expect(errorsFor({ minAge: n, maxAge: null, asOf: AS_OF }), `minAge ${n}`).toEqual([
        { field: 'ageLimit.minAge', code: 'age_invalid' },
      ]);
      expect(errorsFor({ minAge: null, maxAge: n, asOf: AS_OF }), `maxAge ${n}`).toEqual([
        { field: 'ageLimit.maxAge', code: 'age_invalid' },
      ]);
    }
  });

  it('I2.3 both ages bad -> one error per field', () => {
    const errs = errorsFor({ minAge: 'x', maxAge: 0, asOf: AS_OF });
    expect(errs).toContainEqual({ field: 'ageLimit.minAge', code: 'type_invalid' });
    expect(errs).toContainEqual({ field: 'ageLimit.maxAge', code: 'age_invalid' });
  });

  it('I2.4 both set and minAge > maxAge -> {ageLimit, age_range_invalid}', () => {
    expect(errorsFor({ minAge: 15, maxAge: 14, asOf: AS_OF })).toEqual([{ field: 'ageLimit', code: 'age_range_invalid' }]);
    expect(errorsFor({ minAge: 100, maxAge: 1, asOf: AS_OF })).toEqual([{ field: 'ageLimit', code: 'age_range_invalid' }]);
  });

  it('I2.5 asOf not null and not a calendar date -> {ageLimit.asOf, age_as_of_invalid}', () => {
    for (const v of ['', '2027-02-30', '2027-1-01', '01/01/2027', ' 2027-01-01', '1899-12-31', '2201-01-01', 20270101, true]) {
      expect(errorsFor({ minAge: null, maxAge: null, asOf: v }), JSON.stringify(v)).toEqual([
        { field: 'ageLimit.asOf', code: 'age_as_of_invalid' },
      ]);
    }
    expect(errorsFor({ minAge: 8, maxAge: 14, asOf: '2027-13-01' })).toContainEqual({
      field: 'ageLimit.asOf',
      code: 'age_as_of_invalid',
    });
  });

  it('I2.6 an age set while asOf is null -> {ageLimit.asOf, age_as_of_required}', () => {
    expect(errorsFor({ minAge: 8, maxAge: null, asOf: null })).toEqual([{ field: 'ageLimit.asOf', code: 'age_as_of_required' }]);
    expect(errorsFor({ minAge: null, maxAge: 14, asOf: null })).toEqual([{ field: 'ageLimit.asOf', code: 'age_as_of_required' }]);
    expect(errorsFor({ minAge: 8, maxAge: 14, asOf: null })).toEqual([{ field: 'ageLimit.asOf', code: 'age_as_of_required' }]);
  });

  it('I2.7 ageLimit errors are reported together with other config errors', () => {
    const c = { ...base(), title: '', ageLimit: { minAge: 15, maxAge: 14, asOf: AS_OF } } as unknown as QuizConfig;
    const res = validateQuizConfig(c);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.errors).toContainEqual({ field: 'ageLimit', code: 'age_range_invalid' });
    expect(res.errors).toContainEqual({ field: 'title', code: 'title_required' });
  });
});

describe('I2 ageLimit is not locked', () => {
  it('I2.8 LOCKED_FIELDS does not include ageLimit; changing ageLimit gives no locked changes', () => {
    expect([...LOCKED_FIELDS]).not.toContain('ageLimit');
    const before = withLimit({ minAge: 8, maxAge: 14, asOf: AS_OF });
    expect(lockedFieldChanges(before, withLimit({ minAge: 9, maxAge: 15, asOf: '2027-06-01' }))).toEqual([]);
    expect(lockedFieldChanges(before, withLimit(null))).toEqual([]);
    expect(lockedFieldChanges(base(), before)).toEqual([]);
  });
});
