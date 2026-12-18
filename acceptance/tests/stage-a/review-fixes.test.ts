import { describe, expect, it } from 'vitest';
import { normalizeName, normalizePhone, validateQuizConfig, assignQuestions, type QuizConfig } from '@quiz/shared';

// Cases added after the Stage A review (contract revision R-A1..R-A5).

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

const codes = (c: QuizConfig) => {
  const r = validateQuizConfig(c);
  return r.ok ? [] : r.errors.map((e) => `${e.code}@${e.field}`);
};

describe('A7 review fixes', () => {
  it('A7.1 defaultCountryCode with + or 00 is tolerated and output is digits only', () => {
    expect(normalizePhone('0300 1234567', '+92')).toBe('923001234567');
    expect(normalizePhone('0300 1234567', '0092')).toBe('923001234567');
    expect(normalizePhone('+92 300 1234567', '+92')).toBe('923001234567');
  });

  it('A7.2 invalid defaultCountryCode returns null', () => {
    expect(normalizePhone('03001234567', '')).toBeNull();
    expect(normalizePhone('03001234567', 'pk')).toBeNull();
    expect(normalizePhone('03001234567', '0')).toBeNull();
    expect(normalizePhone('03001234567', '12345')).toBeNull();
  });

  it('A7.3 normalizeName folds Arabic-keyboard variants to Urdu forms', () => {
    expect(normalizeName('علي')).toBe(normalizeName('علی'));
    expect(normalizeName('علی')).toBe('علی');
    expect(normalizeName('كامران')).toBe(normalizeName('کامران'));
    expect(normalizeName('فاطمة')).toBe(normalizeName('فاطمۃ'));
    expect(normalizeName('عائشه')).toBe(normalizeName('عائشہ'));
    expect(normalizeName('مصطفى')).toBe(normalizeName('مصطفی'));
    expect(normalizeName('أحمد')).toBe(normalizeName('احمد'));
    expect(normalizeName('إبراهيم')).toBe(normalizeName('ابراہیم'));
  });

  it('A7.4 normalizeName removes tatweel and diacritics', () => {
    expect(normalizeName('محـــمد')).toBe('محمد');
    expect(normalizeName('مُحَمَّد')).toBe('محمد');
    expect(normalizeName('İbrahim')).toBe(normalizeName('ibrahim'));
  });

  it('A7.5 validateQuizConfig rejects bad country codes', () => {
    for (const cc of ['+92', '', '092', 'pk', '12345']) {
      const c = base();
      c.rules.defaultCountryCode = cc;
      expect(codes(c)).toContain('country_code_invalid@rules.defaultCountryCode');
    }
    const ok = base();
    ok.rules.defaultCountryCode = '1';
    expect(validateQuizConfig(ok).ok).toBe(true);
  });

  it('A7.6 validateQuizConfig rejects bad and duplicate category ids', () => {
    const dup = base();
    dup.categories[1].id = 'a';
    expect(codes(dup)).toContain('duplicate_category_id@categories[1].id');
    const bad = base();
    bad.categories[0].id = 'a/b';
    expect(codes(bad)).toContain('category_id_invalid@categories[0].id');
    const empty = base();
    empty.categories[0].id = '';
    expect(codes(empty)).toContain('category_id_invalid@categories[0].id');
  });

  it('A7.7 assignQuestions never returns a duplicate id', () => {
    const bank = Array.from({ length: 6 }, (_, i) => ({ id: `q${i}`, categoryId: 'a', active: true }));
    let seed = 1;
    const rng = () => ((seed = (seed * 16807) % 2147483647) - 1) / 2147483646;
    for (let i = 0; i < 20; i++) {
      const { questionIds } = assignQuestions({
        categories: [{ id: 'a', name: 'A', count: 5 }],
        bank,
        seenCounts: {},
        rng,
      });
      expect(new Set(questionIds).size).toBe(questionIds.length);
    }
  });
});
