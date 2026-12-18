import { describe, expect, it } from 'vitest';
import {
  LOCKED_FIELDS,
  bankWarnings,
  lockedFieldChanges,
  validateQuizConfig,
  type QuizConfig,
} from '@quiz/shared';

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

function errorsOf(config: QuizConfig): Err[] {
  const res = validateQuizConfig(config);
  expect(res.ok).toBe(false);
  if (res.ok) return [];
  return res.errors;
}

const key = (e: Err) => `${e.code}@${e.field}`;

describe('A3 validateQuizConfig', () => {
  it('A3.1 base config is valid', () => {
    expect(validateQuizConfig(base())).toEqual({ ok: true });
  });

  type Case = {
    name: string;
    mutate: (c: any) => void;
    expected: Err;
    // codes that may legitimately accompany the fault per the contract
    alsoAllowed?: Err[];
  };
  const sumMismatch: Err = { field: 'categories', code: 'categories_sum_mismatch' };
  const cases: Case[] = [
    { name: 'empty title', mutate: (c) => (c.title = ''), expected: { field: 'title', code: 'title_required' } },
    { name: 'whitespace title', mutate: (c) => (c.title = '   '), expected: { field: 'title', code: 'title_required' } },
    { name: 'slug "Bad Slug"', mutate: (c) => (c.slug = 'Bad Slug'), expected: { field: 'slug', code: 'slug_invalid' } },
    { name: 'slug "ab"', mutate: (c) => (c.slug = 'ab'), expected: { field: 'slug', code: 'slug_invalid' } },
    { name: 'slug "-x-y"', mutate: (c) => (c.slug = '-x-y'), expected: { field: 'slug', code: 'slug_invalid' } },
    { name: 'durationSec 0', mutate: (c) => (c.durationSec = 0), expected: { field: 'durationSec', code: 'duration_invalid' } },
    { name: 'durationSec 1.5', mutate: (c) => (c.durationSec = 1.5), expected: { field: 'durationSec', code: 'duration_invalid' } },
    {
      name: 'questionsPerAttempt 0',
      mutate: (c) => (c.questionsPerAttempt = 0),
      expected: { field: 'questionsPerAttempt', code: 'questions_per_attempt_invalid' },
      alsoAllowed: [sumMismatch],
    },
    {
      name: 'categories []',
      mutate: (c) => (c.categories = []),
      expected: { field: 'categories', code: 'no_categories' },
      alsoAllowed: [sumMismatch],
    },
    {
      name: 'category count 0',
      mutate: (c) => (c.categories[0].count = 0),
      expected: { field: 'categories[0].count', code: 'category_count_invalid' },
    },
    {
      name: 'category count 2.5',
      mutate: (c) => (c.categories[0].count = 2.5),
      expected: { field: 'categories[0].count', code: 'category_count_invalid' },
    },
    {
      name: 'empty category name',
      mutate: (c) => (c.categories[0].name = ''),
      expected: { field: 'categories[0].name', code: 'category_name_required' },
    },
    {
      name: "duplicate category name 'fiqh ' vs 'Fiqh'",
      mutate: (c) => (c.categories[1].name = 'fiqh '),
      expected: { field: 'categories[1].name', code: 'duplicate_category' },
    },
    { name: 'languages []', mutate: (c) => (c.languages = []), expected: { field: 'languages', code: 'no_languages' } },
    { name: "languages ['fr']", mutate: (c) => (c.languages = ['fr']), expected: { field: 'languages', code: 'invalid_language' } },
    {
      name: "languages ['en','en']",
      mutate: (c) => (c.languages = ['en', 'en']),
      expected: { field: 'languages', code: 'invalid_language' },
    },
    { name: 'marks 0', mutate: (c) => (c.marksPerQuestion = 0), expected: { field: 'marksPerQuestion', code: 'marks_invalid' } },
    {
      name: 'penalty -1',
      mutate: (c) => (c.negativeMarking.penalty = -1),
      expected: { field: 'negativeMarking.penalty', code: 'penalty_invalid' },
    },
    {
      name: 'autoNamesPerPhone 0',
      mutate: (c) => (c.rules.autoNamesPerPhone = 0),
      expected: { field: 'rules.autoNamesPerPhone', code: 'auto_names_invalid' },
    },
    {
      name: 'autoSubmitAfterSwitches -1',
      mutate: (c) => (c.display.autoSubmitAfterSwitches = -1),
      expected: { field: 'display.autoSubmitAfterSwitches', code: 'auto_submit_invalid' },
    },
  ];

  it.each(cases)('A3.2 single fault: $name', ({ mutate, expected, alsoAllowed }) => {
    const c = base();
    mutate(c);
    const errors = errorsOf(c);
    expect(errors).toContainEqual(expected);
    const allowed = new Set([expected, ...(alsoAllowed ?? [])].map(key));
    const unexpected = errors.filter((e) => !allowed.has(key(e)));
    expect(unexpected).toEqual([]);
  });

  it('A3.3 counts 6+3 with total 10 -> categories_sum_mismatch on categories', () => {
    const c = base();
    c.categories[1].count = 3;
    expect(errorsOf(c)).toEqual([{ field: 'categories', code: 'categories_sum_mismatch' }]);
  });

  it('A3.4 an invalid count suppresses categories_sum_mismatch', () => {
    const c = base();
    c.categories[0].count = 2.5;
    const errors = errorsOf(c);
    expect(errors).toEqual([{ field: 'categories[0].count', code: 'category_count_invalid' }]);
    expect(errors.map((e) => e.code)).not.toContain('categories_sum_mismatch');
  });

  it('A3.5 multiple faults are all reported', () => {
    const c = base();
    c.title = '';
    c.languages = [];
    c.negativeMarking.penalty = -1;
    const errors = errorsOf(c);
    expect(errors).toHaveLength(3);
    expect(errors).toEqual(
      expect.arrayContaining([
        { field: 'title', code: 'title_required' },
        { field: 'languages', code: 'no_languages' },
        { field: 'negativeMarking.penalty', code: 'penalty_invalid' },
      ]),
    );
  });

  it('A3.6 penalty 0 is valid', () => {
    const c = base();
    c.negativeMarking = { enabled: true, penalty: 0 };
    expect(validateQuizConfig(c)).toEqual({ ok: true });
  });

  it('A3.6 negative marking disabled is valid', () => {
    const c = base();
    c.negativeMarking = { enabled: false, penalty: 0.25 };
    expect(validateQuizConfig(c)).toEqual({ ok: true });
    c.negativeMarking = { enabled: false, penalty: 0 };
    expect(validateQuizConfig(c)).toEqual({ ok: true });
  });

  it('A3.7 category_count_invalid field carries the index (categories[1].count)', () => {
    const c = base();
    c.categories[1].count = 0;
    expect(errorsOf(c)).toContainEqual({ field: 'categories[1].count', code: 'category_count_invalid' });
  });
});

describe('A3 lockedFieldChanges', () => {
  it('A3.8 LOCKED_FIELDS is exactly the contract names', () => {
    expect([...LOCKED_FIELDS]).toEqual(['durationSec', 'questionsPerAttempt', 'categories', 'marksPerQuestion', 'rules.defaultCountryCode']);
  });

  it('A3.9 changing only negativeMarking is never locked', () => {
    const b = base();
    const a1 = base();
    a1.negativeMarking.enabled = false;
    expect(lockedFieldChanges(b, a1)).toEqual([]);
    const a2 = base();
    a2.negativeMarking.penalty = 0.5;
    expect(lockedFieldChanges(b, a2)).toEqual([]);
  });

  it('A3.10 changing durationSec -> [durationSec]', () => {
    const a = base();
    a.durationSec = 900;
    expect(lockedFieldChanges(base(), a)).toEqual(['durationSec']);
  });

  it('A3.10 renaming a category -> [categories]', () => {
    const a = base();
    a.categories[0].name = 'Fiqh 2';
    expect(lockedFieldChanges(base(), a)).toEqual(['categories']);
  });

  it('A3.10 reordering categories -> [categories]', () => {
    const a = base();
    a.categories = [a.categories[1], a.categories[0]];
    expect(lockedFieldChanges(base(), a)).toEqual(['categories']);
  });

  it('A3.10 changing title, display or languages -> []', () => {
    const a = base();
    a.title = 'Other title';
    a.display = { shuffleOptions: false, autoSubmitAfterSwitches: 2, tabWarningText: { en: 'Stay here' } };
    a.languages = ['ur'];
    expect(lockedFieldChanges(base(), a)).toEqual([]);
  });

  it('A3.10 identical configs (fresh copies) -> []', () => {
    expect(lockedFieldChanges(base(), base())).toEqual([]);
  });

  it('A3.11 changing marks and questionsPerAttempt together lists both', () => {
    const a = base();
    a.marksPerQuestion = 2;
    a.questionsPerAttempt = 12;
    const changes = lockedFieldChanges(base(), a);
    expect([...changes].sort()).toEqual(['marksPerQuestion', 'questionsPerAttempt']);
  });
});

describe('A3 bankWarnings', () => {
  const cats = [
    { id: 'a', name: 'A', count: 5 },
    { id: 'b', name: 'B', count: 3 },
  ];

  it('A3.12 warns for the category whose bank is below count x maxAttempts', () => {
    expect(bankWarnings(cats, { a: 20, b: 8 }, 3)).toEqual([{ categoryId: 'b', bankSize: 8, needed: 9 }]);
  });

  it('A3.12 bank exactly equal to needed -> no warning', () => {
    expect(bankWarnings(cats, { a: 15, b: 9 }, 3)).toEqual([]);
  });

  it('A3.12 missing bank size counts as 0', () => {
    expect(bankWarnings(cats, { a: 20 }, 3)).toEqual([{ categoryId: 'b', bankSize: 0, needed: 9 }]);
  });

  it('A3.12 warnings follow category order', () => {
    const ordered = [
      { id: 'b', name: 'B', count: 3 },
      { id: 'a', name: 'A', count: 5 },
    ];
    expect(bankWarnings(ordered, { a: 1, b: 2 }, 3)).toEqual([
      { categoryId: 'b', bankSize: 2, needed: 9 },
      { categoryId: 'a', bankSize: 1, needed: 15 },
    ]);
  });
});
