import type { QuizConfig } from '@quiz/shared'

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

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
 * stored document). Values are NOT coerced: wrong types are passed through untouched so
 * validateQuizConfig reports them (type_invalid). Never throws, whatever the JSON shape.
 * Unknown keys inside plain-object sections are dropped; tabWarningText is passed whole
 * because validation rejects any key other than ur/en/ro.
 */
export function pickConfig(raw: unknown): QuizConfig {
  const r = isObj(raw) ? raw : {}
  const section = <T extends string>(v: unknown, keys: readonly T[]): unknown => {
    if (!isObj(v)) return v
    const out: Record<string, unknown> = {}
    for (const k of keys) out[k] = v[k]
    return out
  }
  const categories = Array.isArray(r.categories)
    ? r.categories.map((c) => section(c, ['id', 'name', 'count'] as const))
    : r.categories
  const display = isObj(r.display)
    ? {
        shuffleOptions: r.display.shuffleOptions,
        autoSubmitAfterSwitches: r.display.autoSubmitAfterSwitches,
        tabWarningText: r.display.tabWarningText,
      }
    : r.display

  return {
    title: r.title,
    slug: r.slug,
    durationSec: r.durationSec,
    questionsPerAttempt: r.questionsPerAttempt,
    categories,
    languages: r.languages,
    marksPerQuestion: r.marksPerQuestion,
    negativeMarking: section(r.negativeMarking, ['enabled', 'penalty'] as const),
    rules: section(r.rules, [
      'newNameOnSamePhone',
      'autoNamesPerPhone',
      'defaultCountryCode',
    ] as const),
    display,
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
