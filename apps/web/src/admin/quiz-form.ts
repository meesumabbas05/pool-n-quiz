// Pure helpers behind the quiz setup form (no Firebase, no DOM).
import type { AgeLimit, Category, QuizConfig } from '@quiz/shared'

export type FieldError = { field: string; code: string }

/** Defaults for a new quiz (Stage B contract B4). */
export function defaultConfig(): QuizConfig {
  return {
    title: '',
    slug: '',
    durationSec: 1200,
    questionsPerAttempt: 10,
    categories: [{ id: newCategoryId(), name: '', count: 10 }],
    languages: ['ur'],
    marksPerQuestion: 1,
    negativeMarking: { enabled: false, penalty: 0.25 },
    rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
    display: { shuffleOptions: true, autoSubmitAfterSwitches: 0, tabWarningText: {} },
  }
}

export function newCategoryId(): string {
  return `cat-${Math.random().toString(36).slice(2, 8)}`
}

/** Sum of category counts; NaN if any count is not a number. */
export function categorySum(categories: Category[]): number {
  return categories.reduce((s, c) => s + c.count, 0)
}

export function sumMatches(config: Pick<QuizConfig, 'categories' | 'questionsPerAttempt'>) {
  return categorySum(config.categories) === config.questionsPerAttempt
}

const MESSAGES: Record<string, string> = {
  title_required: 'Enter a title.',
  slug_invalid: 'Use 3-64 lowercase letters, digits and single hyphens.',
  slug_taken: 'This link name is already used. Pick another.',
  duration_invalid: 'Duration must be a whole number of at least 1.',
  questions_per_attempt_invalid: 'Questions per candidate must be a whole number of at least 1.',
  no_categories: 'Add at least one category.',
  category_count_invalid: 'Count must be a whole number of at least 1.',
  category_name_required: 'Enter a category name.',
  duplicate_category: 'Category names must be different.',
  categories_sum_mismatch: 'Category counts must add up to the questions per candidate.',
  no_languages: 'Pick at least one language.',
  invalid_language: 'Languages are invalid or repeated.',
  marks_invalid: 'Marks per question must be greater than 0.',
  penalty_invalid: 'Penalty must be 0 or more.',
  auto_names_invalid: 'Must be a whole number of at least 1.',
  country_code_invalid: 'Digits only, no +, not starting with 0 (e.g. 92).',
  category_id_invalid: 'Category id is invalid.',
  duplicate_category_id: 'Category ids must be different.',
  auto_submit_invalid: 'Must be a whole number, 0 or more.',
  name_required: 'Enter your name.',
  required: 'This field is required.',
  type_invalid: 'This value is not valid. Check the field and try again.',
  title_too_long: 'Title is too long (200 characters at most).',
  category_name_too_long: 'Category name is too long (100 characters at most).',
  too_many_categories: 'Too many categories (50 at most).',
  tab_warning_too_long: 'Tab warning text is too long (1000 characters at most).',
  new_name_rule_invalid: 'Pick one of the listed options.',
  email_invalid: 'Enter a valid email address.',
  already_owner: 'That is the quiz creator, who already has full access.',
  already_admin: 'That person is already an admin of this quiz.',
  too_many_admins: 'A quiz can have at most 20 co-admins.',
  owner_only: 'Only the quiz creator can do this.',
  admin_not_found: 'That person is no longer an admin of this quiz.',
  not_owner: 'You do not have access to this quiz.',
  quiz_not_found: 'Quiz not found.',
  age_invalid: 'Age must be a whole number from 1 to 100.',
  age_range_invalid: 'The minimum age cannot be more than the maximum age.',
  age_as_of_invalid: 'Enter a real date.',
  age_as_of_required: 'Choose the date the age is measured on.',
}

export function messageFor(code: string): string {
  return MESSAGES[code] ?? `Error: ${code}`
}

/** The three age-limit fields as the form holds them: a missing limit is all empty. */
export const emptyAgeLimit = (): AgeLimit => ({ minAge: null, maxAge: null, asOf: null })

/**
 * The limit to save: `null` when all three fields are empty (no limits), else the three values.
 * An age box left empty (or not a number) is `null`; checking the values is left to the server.
 */
export function ageLimitToSave(limit: AgeLimit | null | undefined): AgeLimit | null {
  if (!limit) return null
  const age = (n: number | null) => (n === null || Number.isNaN(n) ? null : n)
  const out: AgeLimit = {
    minAge: age(limit.minAge),
    maxAge: age(limit.maxAge),
    asOf: limit.asOf === null || limit.asOf === '' ? null : limit.asOf,
  }
  return out.minAge === null && out.maxAge === null && out.asOf === null ? null : out
}

export const FIELD_LABELS: Record<string, string> = {
  durationSec: 'Duration',
  questionsPerAttempt: 'Questions per candidate',
  categories: 'Categories',
  marksPerQuestion: 'Marks per question',
  'rules.defaultCountryCode': 'Default country code',
}

/** Numeric fields the user left empty (NaN) as client-side "required" errors. */
export function emptyNumberErrors(c: QuizConfig): FieldError[] {
  const out: FieldError[] = []
  const check = (field: string, v: number) => {
    if (Number.isNaN(v)) out.push({ field, code: 'required' })
  }
  check('durationSec', c.durationSec)
  check('questionsPerAttempt', c.questionsPerAttempt)
  c.categories.forEach((cat, i) => check(`categories[${i}].count`, cat.count))
  check('marksPerQuestion', c.marksPerQuestion)
  check('negativeMarking.penalty', c.negativeMarking.penalty)
  check('rules.autoNamesPerPhone', c.rules.autoNamesPerPhone)
  check('display.autoSubmitAfterSwitches', c.display.autoSubmitAfterSwitches)
  return out
}
