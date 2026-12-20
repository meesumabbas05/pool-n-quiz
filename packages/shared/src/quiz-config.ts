// Quiz configuration validation (FR-1, FR-2, FR-3, FR-36).
import { isCalendarDate } from './dob.js'
import type { Category, Lang, QuizConfig } from './types.js'

export type ConfigError = { field: string; code: string }
export type ConfigValidation = { ok: true } | { ok: false; errors: ConfigError[] }

const SLUG_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/
const ID_RE = /^[A-Za-z0-9_-]{1,64}$/
const LANGS: readonly Lang[] = ['ur', 'en', 'ro']

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v)

export const LIMITS = {
  title: 200,
  categoryName: 100,
  categories: 50,
  tabWarning: 1000,
  durationSec: 86_400,
  questionsPerAttempt: 500,
  categoryCount: 500,
  marksPerQuestion: 1000,
  penalty: 1000,
  autoNamesPerPhone: 50,
  autoSubmitAfterSwitches: 100,
} as const

/**
 * Validates a config that may come straight from a browser: every field is
 * type-checked, never trusted. Accepts `unknown`-shaped input and never throws.
 */
export function validateQuizConfig(input: QuizConfig): ConfigValidation {
  const errors: ConfigError[] = []
  const add = (field: string, code: string) => errors.push({ field, code })
  const config = (isObj(input) ? input : {}) as Record<string, unknown>
  if (!isObj(input)) add('config', 'type_invalid')

  /** Integer in [min, max] or push `code` (type_invalid for non-numbers). */
  const int = (field: string, v: unknown, min: number, max: number, code: string) => {
    if (!isNum(v)) return add(field, 'type_invalid')
    if (!Number.isInteger(v) || v < min || v > max) add(field, code)
  }

  if (typeof config.title !== 'string') add('title', 'type_invalid')
  else if (config.title.trim() === '') add('title', 'title_required')
  else if (config.title.length > LIMITS.title) add('title', 'title_too_long')

  const slug = config.slug
  if (typeof slug !== 'string') add('slug', 'type_invalid')
  else if (slug.length < 3 || slug.length > 64 || !SLUG_RE.test(slug)) add('slug', 'slug_invalid')

  int('durationSec', config.durationSec, 1, LIMITS.durationSec, 'duration_invalid')
  int(
    'questionsPerAttempt',
    config.questionsPerAttempt,
    1,
    LIMITS.questionsPerAttempt,
    'questions_per_attempt_invalid',
  )

  const categories = config.categories
  if (!Array.isArray(categories)) {
    add('categories', 'type_invalid')
  } else if (categories.length === 0) {
    add('categories', 'no_categories')
  } else {
    if (categories.length > LIMITS.categories) add('categories', 'too_many_categories')
    let allCountsValid = true
    const seen = new Set<string>()
    const seenIds = new Set<string>()
    categories.forEach((raw, i) => {
      const f = `categories[${i}]`
      if (!isObj(raw)) {
        allCountsValid = false
        return add(f, 'type_invalid')
      }
      if (!isNum(raw.count)) {
        allCountsValid = false
        add(`${f}.count`, 'type_invalid')
      } else if (
        !Number.isInteger(raw.count) ||
        raw.count < 1 ||
        raw.count > LIMITS.categoryCount
      ) {
        allCountsValid = false
        add(`${f}.count`, 'category_count_invalid')
      }
      if (typeof raw.id !== 'string') add(`${f}.id`, 'type_invalid')
      else if (!ID_RE.test(raw.id)) add(`${f}.id`, 'category_id_invalid')
      else if (seenIds.has(raw.id)) add(`${f}.id`, 'duplicate_category_id')
      else seenIds.add(raw.id)
      if (typeof raw.name !== 'string') {
        add(`${f}.name`, 'type_invalid')
      } else {
        const name = raw.name.trim().toLowerCase()
        if (name === '') add(`${f}.name`, 'category_name_required')
        else if (raw.name.length > LIMITS.categoryName) add(`${f}.name`, 'category_name_too_long')
        else if (seen.has(name)) add(`${f}.name`, 'duplicate_category')
        else seen.add(name)
      }
    })
    if (
      allCountsValid &&
      isNum(config.questionsPerAttempt) &&
      (categories as { count: number }[]).reduce((s, c) => s + c.count, 0) !==
        config.questionsPerAttempt
    ) {
      add('categories', 'categories_sum_mismatch')
    }
  }

  const languages = config.languages
  if (!Array.isArray(languages)) add('languages', 'type_invalid')
  else if (languages.length === 0) add('languages', 'no_languages')
  else if (
    languages.some((l) => !LANGS.includes(l as Lang)) ||
    new Set(languages).size !== languages.length
  ) {
    add('languages', 'invalid_language')
  }

  if (!isNum(config.marksPerQuestion)) add('marksPerQuestion', 'type_invalid')
  else if (config.marksPerQuestion <= 0 || config.marksPerQuestion > LIMITS.marksPerQuestion) {
    add('marksPerQuestion', 'marks_invalid')
  }

  const nm = config.negativeMarking
  if (!isObj(nm)) {
    add('negativeMarking', 'type_invalid')
  } else {
    if (typeof nm.enabled !== 'boolean') add('negativeMarking.enabled', 'type_invalid')
    if (!isNum(nm.penalty)) add('negativeMarking.penalty', 'type_invalid')
    else if (nm.penalty < 0 || nm.penalty > LIMITS.penalty) {
      add('negativeMarking.penalty', 'penalty_invalid')
    }
  }

  const rules = config.rules
  if (!isObj(rules)) {
    add('rules', 'type_invalid')
  } else {
    if (typeof rules.newNameOnSamePhone !== 'string')
      add('rules.newNameOnSamePhone', 'type_invalid')
    else if (rules.newNameOnSamePhone !== 'auto' && rules.newNameOnSamePhone !== 'approval') {
      add('rules.newNameOnSamePhone', 'new_name_rule_invalid')
    }
    int(
      'rules.autoNamesPerPhone',
      rules.autoNamesPerPhone,
      1,
      LIMITS.autoNamesPerPhone,
      'auto_names_invalid',
    )
    if (typeof rules.defaultCountryCode !== 'string')
      add('rules.defaultCountryCode', 'type_invalid')
    else if (!/^[1-9]\d{0,3}$/.test(rules.defaultCountryCode)) {
      add('rules.defaultCountryCode', 'country_code_invalid')
    }
  }

  const display = config.display
  if (!isObj(display)) {
    add('display', 'type_invalid')
  } else {
    if (typeof display.shuffleOptions !== 'boolean') add('display.shuffleOptions', 'type_invalid')
    int(
      'display.autoSubmitAfterSwitches',
      display.autoSubmitAfterSwitches,
      0,
      LIMITS.autoSubmitAfterSwitches,
      'auto_submit_invalid',
    )
    const warn = display.tabWarningText
    if (!isObj(warn)) {
      add('display.tabWarningText', 'type_invalid')
    } else {
      for (const [k, v] of Object.entries(warn)) {
        if (!LANGS.includes(k as Lang) || typeof v !== 'string') {
          add(`display.tabWarningText.${k}`, 'type_invalid')
        } else if (v.length > LIMITS.tabWarning) {
          add(`display.tabWarningText.${k}`, 'tab_warning_too_long')
        }
      }
    }
  }

  const ageLimit = config.ageLimit
  if (ageLimit !== undefined && ageLimit !== null) {
    if (!isObj(ageLimit)) {
      add('ageLimit', 'type_invalid')
    } else {
      const ages: Record<'minAge' | 'maxAge', number | null> = { minAge: null, maxAge: null }
      for (const k of ['minAge', 'maxAge'] as const) {
        const v = ageLimit[k]
        if (v === undefined || v === null) continue
        if (!isNum(v)) add(`ageLimit.${k}`, 'type_invalid')
        else if (!Number.isInteger(v) || v < 1 || v > 100) add(`ageLimit.${k}`, 'age_invalid')
        else ages[k] = v
      }
      if (ages.minAge !== null && ages.maxAge !== null && ages.minAge > ages.maxAge) {
        add('ageLimit', 'age_range_invalid')
      }
      const asOf = ageLimit.asOf
      const hasAsOf = asOf !== undefined && asOf !== null
      if (hasAsOf && !isCalendarDate(asOf)) add('ageLimit.asOf', 'age_as_of_invalid')
      else if (
        !hasAsOf &&
        ((ageLimit.minAge ?? null) !== null || (ageLimit.maxAge ?? null) !== null)
      ) {
        add('ageLimit.asOf', 'age_as_of_required')
      }
    }
  }

  return errors.length === 0 ? { ok: true } : { ok: false, errors }
}

/** Fields frozen once the first attempt starts. negativeMarking is deliberately absent. */
export const LOCKED_FIELDS = [
  'durationSec',
  'questionsPerAttempt',
  'categories',
  'marksPerQuestion',
  'rules.defaultCountryCode',
] as const

function sameCategories(a: Category[], b: Category[]): boolean {
  return (
    a.length === b.length &&
    a.every((c, i) => c.id === b[i]!.id && c.name === b[i]!.name && c.count === b[i]!.count)
  )
}

/** Names from LOCKED_FIELDS whose values differ between the two configs. */
export function lockedFieldChanges(before: QuizConfig, after: QuizConfig): string[] {
  return LOCKED_FIELDS.filter((field) => {
    if (field === 'categories') return !sameCategories(before.categories, after.categories)
    if (field === 'rules.defaultCountryCode') {
      return before.rules.defaultCountryCode !== after.rules.defaultCountryCode
    }
    return before[field] !== after[field]
  })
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
