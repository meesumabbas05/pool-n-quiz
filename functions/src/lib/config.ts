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
  'ageLimit',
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

  // Stage I: missing stays missing and null stays null (create / update store both as null);
  // a plain object is cut to its three keys (a missing key is null, as Firestore refuses
  // undefined); anything else is left for validateQuizConfig to reject.
  const ageLimit =
    r.ageLimit === undefined || r.ageLimit === null
      ? r.ageLimit
      : isObj(r.ageLimit)
        ? {
            minAge: r.ageLimit.minAge ?? null,
            maxAge: r.ageLimit.maxAge ?? null,
            asOf: r.ageLimit.asOf ?? null,
          }
        : r.ageLimit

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
    ageLimit,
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
    // A quiz from before Stage I has no ageLimit: that is the same as null.
    const x = k === 'ageLimit' ? (before[k] ?? null) : before[k]
    const y = k === 'ageLimit' ? (after[k] ?? null) : after[k]
    if (JSON.stringify(x) !== JSON.stringify(y)) {
      b[k] = x
      a[k] = y
    }
  }
  return { before: b, after: a }
}
