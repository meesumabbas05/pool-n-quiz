import type { Category, Lang, QuizConfig } from '@quiz/shared'

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

const LANG_KEYS: Lang[] = ['ur', 'en', 'ro']

export const CONFIG_KEYS = [
  'title',
  'slug',
  'durationSec',
  'questionsPerAttempt',
  'categories',
  'languages',
  'marksPerQuestion',
  'negativeMarking',
  'rules',
  'display',
] as const

/**
 * Copies only the known QuizConfig fields out of untrusted input (callable data or a
 * stored document). Types are not coerced: wrong types are kept as-is so that
 * validateQuizConfig reports them. Shapes that would make validation throw (non-array
 * categories, missing objects) are replaced by empty ones, which validation then rejects.
 */
export function pickConfig(raw: unknown): QuizConfig {
  const r = isObj(raw) ? raw : {}
  const categories = Array.isArray(r.categories)
    ? r.categories.map((c): Category => {
        const o = isObj(c) ? c : {}
        return { id: o.id, name: o.name, count: o.count } as Category
      })
    : []
  const nm = isObj(r.negativeMarking) ? r.negativeMarking : {}
  const rules = isObj(r.rules) ? r.rules : {}
  const display = isObj(r.display) ? r.display : {}
  const warn = isObj(display.tabWarningText) ? display.tabWarningText : {}
  const tabWarningText: Partial<Record<Lang, string>> = {}
  for (const l of LANG_KEYS) if (typeof warn[l] === 'string') tabWarningText[l] = warn[l]

  return {
    title: r.title,
    slug: r.slug,
    durationSec: r.durationSec,
    questionsPerAttempt: r.questionsPerAttempt,
    categories,
    languages: Array.isArray(r.languages) ? [...r.languages] : [],
    marksPerQuestion: r.marksPerQuestion,
    negativeMarking: { enabled: nm.enabled, penalty: nm.penalty },
    rules: {
      newNameOnSamePhone: rules.newNameOnSamePhone,
      autoNamesPerPhone: rules.autoNamesPerPhone,
      defaultCountryCode: rules.defaultCountryCode,
    },
    display: {
      shuffleOptions: display.shuffleOptions,
      autoSubmitAfterSwitches: display.autoSubmitAfterSwitches,
      tabWarningText,
    },
  } as QuizConfig
}

/** Top-level config fields whose values differ (deep compare), for audit entries. */
export function changedFields(
  before: QuizConfig,
  after: QuizConfig,
): { before: Record<string, unknown>; after: Record<string, unknown> } {
  const b: Record<string, unknown> = {}
  const a: Record<string, unknown> = {}
  for (const k of CONFIG_KEYS) {
    if (JSON.stringify(before[k]) !== JSON.stringify(after[k])) {
      b[k] = before[k]
      a[k] = after[k]
    }
  }
  return { before: b, after: a }
}
