// Quiz configuration validation (FR-1, FR-2, FR-3, FR-36).
import type { Category, Lang, QuizConfig } from './types.js'

export type ConfigError = { field: string; code: string }
export type ConfigValidation = { ok: true } | { ok: false; errors: ConfigError[] }

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const LANGS: readonly Lang[] = ['ur', 'en', 'ro']

const isInt = (v: unknown, min: number): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= min

export function validateQuizConfig(config: QuizConfig): ConfigValidation {
  const errors: ConfigError[] = []
  const add = (field: string, code: string) => errors.push({ field, code })

  if (typeof config.title !== 'string' || config.title.trim() === '') add('title', 'title_required')

  if (
    typeof config.slug !== 'string' ||
    config.slug.length < 3 ||
    config.slug.length > 64 ||
    !SLUG_RE.test(config.slug)
  ) {
    add('slug', 'slug_invalid')
  }

  if (!isInt(config.durationSec, 1)) add('durationSec', 'duration_invalid')
  if (!isInt(config.questionsPerAttempt, 1)) {
    add('questionsPerAttempt', 'questions_per_attempt_invalid')
  }

  const categories = config.categories ?? []
  if (categories.length === 0) {
    add('categories', 'no_categories')
  } else {
    let allCountsValid = true
    const seen = new Set<string>()
    const seenIds = new Set<string>()
    categories.forEach((cat, i) => {
      if (!isInt(cat.count, 1)) {
        allCountsValid = false
        add(`categories[${i}].count`, 'category_count_invalid')
      }
      if (typeof cat.id !== 'string' || !ID_RE.test(cat.id)) {
        add(`categories[${i}].id`, 'category_id_invalid')
      } else if (seenIds.has(cat.id)) {
        add(`categories[${i}].id`, 'duplicate_category_id')
      } else {
        seenIds.add(cat.id)
      }
      const name = typeof cat.name === 'string' ? cat.name.trim().toLowerCase() : ''
      if (name === '') {
        add(`categories[${i}].name`, 'category_name_required')
      } else if (seen.has(name)) {
        add(`categories[${i}].name`, 'duplicate_category')
      } else {
        seen.add(name)
      }
    })
    if (allCountsValid) {
      const sum = categories.reduce((s, c) => s + c.count, 0)
      if (sum !== config.questionsPerAttempt) add('categories', 'categories_sum_mismatch')
    }
  }

  const languages = config.languages ?? []
  if (languages.length === 0) {
    add('languages', 'no_languages')
  } else if (
    languages.some((l) => !LANGS.includes(l)) ||
    new Set(languages).size !== languages.length
  ) {
    add('languages', 'invalid_language')
  }

  if (!(typeof config.marksPerQuestion === 'number' && config.marksPerQuestion > 0)) {
    add('marksPerQuestion', 'marks_invalid')
  }
  const penalty = config.negativeMarking?.penalty
  if (!(typeof penalty === 'number' && penalty >= 0)) {
    add('negativeMarking.penalty', 'penalty_invalid')
  }
  if (!isInt(config.rules?.autoNamesPerPhone, 1)) {
    add('rules.autoNamesPerPhone', 'auto_names_invalid')
  }
  const code = config.rules?.defaultCountryCode
  if (typeof code !== 'string' || !/^[1-9]\d{0,3}$/.test(code)) {
    add('rules.defaultCountryCode', 'country_code_invalid')
  }
  if (!isInt(config.display?.autoSubmitAfterSwitches, 0)) {
    add('display.autoSubmitAfterSwitches', 'auto_submit_invalid')
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors }
}

/** Fields frozen once the first attempt starts. negativeMarking is deliberately absent. */
export const LOCKED_FIELDS = [
  'durationSec',
  'questionsPerAttempt',
  'categories',
  'marksPerQuestion',
] as const

function sameCategories(a: Category[], b: Category[]): boolean {
  return (
    a.length === b.length &&
    a.every((c, i) => c.id === b[i]!.id && c.name === b[i]!.name && c.count === b[i]!.count)
  )
}

/** Names from LOCKED_FIELDS whose values differ between the two configs. */
export function lockedFieldChanges(before: QuizConfig, after: QuizConfig): string[] {
  return LOCKED_FIELDS.filter((field) =>
    field === 'categories'
      ? !sameCategories(before.categories, after.categories)
      : before[field] !== after[field],
  )
}

/** FR-3: categories whose bank is too small for count x maxAttemptsPerPhone. */
export function bankWarnings(
  categories: Category[],
  bankSizes: Record<string, number>,
  maxAttemptsPerPhone: number,
): { categoryId: string; bankSize: number; needed: number }[] {
  return categories.flatMap((c) => {
    const bankSize = bankSizes[c.id] ?? 0
    const needed = c.count * maxAttemptsPerPhone
    return bankSize < needed ? [{ categoryId: c.id, bankSize, needed }] : []
  })
}
