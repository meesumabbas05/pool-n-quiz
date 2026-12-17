// Pure helpers behind the import wizard (Stage C, C3): no DOM, no Firebase.
import {
  QUESTION_LIMITS,
  cleanCell,
  type Category,
  type ColumnMapping,
  type FieldKey,
  type FieldSource,
  type Lang,
  type ParsedQuestion,
  type QuizConfig,
} from '@quiz/shared'

export const LANG_NAMES: Record<Lang, string> = { ur: 'Urdu', en: 'English', ro: 'Roman Urdu' }

/** Human label of a mappable field, e.g. "Option B (Urdu)". */
export function fieldLabel(field: FieldKey): string {
  switch (field) {
    case 'question_id':
      return 'Question ID'
    case 'category':
      return 'Category'
    case 'correct_option':
      return 'Correct answer'
    case 'image':
      return 'Image'
    case 'active':
      return 'Active'
  }
  const q = /^question_(ur|en|ro)$/.exec(field)
  if (q) return `Question text (${LANG_NAMES[q[1] as Lang]})`
  const o = /^option_([a-f])_(ur|en|ro)$/.exec(field)
  if (o) return `Option ${o[1]!.toUpperCase()} (${LANG_NAMES[o[2] as Lang]})`
  return field
}

/** Fields that must be mapped before the wizard can continue. */
export function requiredFields(languages: Lang[]): FieldKey[] {
  const out: FieldKey[] = ['category']
  for (const l of languages) out.push(`question_${l}`, `option_a_${l}`, `option_b_${l}`)
  out.push('correct_option')
  return out
}

/** Required fields with no usable source (no column picked, or an empty fixed value). */
export function missingRequired(mapping: ColumnMapping, languages: Lang[]): FieldKey[] {
  return requiredFields(languages).filter((f) => {
    const s = mapping[f]
    if (!s) return true
    return 'fixed' in s && cleanCell(s.fixed) === ''
  })
}

/** Encodes a mapping source for the field dropdown: '' (not mapped), 'col:3' or 'fixed'. */
export function sourceToSelect(src: FieldSource | undefined): string {
  if (!src) return ''
  return 'fixed' in src ? 'fixed' : `col:${src.column}`
}

/** Applies a dropdown choice to the mapping (immutably). */
export function applySelect(
  mapping: ColumnMapping,
  field: FieldKey,
  choice: string,
  columns: number,
): ColumnMapping {
  const next = { ...mapping }
  const m = /^col:(\d+)$/.exec(choice)
  if (m && Number(m[1]) < columns) next[field] = { column: Number(m[1]) }
  else if (choice === 'fixed') {
    const prev = mapping[field]
    next[field] = { fixed: prev && 'fixed' in prev ? prev.fixed : '' }
  } else delete next[field]
  return next
}

/** Keeps only fields of enabled languages, with sources the server accepts. */
export function cleanMapping(mapping: ColumnMapping, fields: FieldKey[]): ColumnMapping {
  const out: ColumnMapping = {}
  for (const f of fields) {
    const s = mapping[f]
    if (!s) continue
    if ('fixed' in s) {
      if (cleanCell(s.fixed) !== '')
        out[f] = { fixed: s.fixed.slice(0, QUESTION_LIMITS.fixedValue) }
    } else out[f] = { column: s.column }
  }
  return out
}

export type ValueCount = { value: string; count: number }

/** The raw values a field takes across the rows (cleaned, case-insensitively unique, first spelling kept). */
export function distinctValues(rows: string[][], source: FieldSource | undefined): ValueCount[] {
  if (!source) return []
  const seen = new Map<string, ValueCount>()
  for (const row of rows) {
    const v = cleanCell('fixed' in source ? source.fixed : row[source.column])
    if (v === '') continue
    const key = v.toLowerCase()
    const hit = seen.get(key)
    if (hit) hit.count++
    else seen.set(key, { value: v, count: 1 })
  }
  return [...seen.values()]
}

/** Existing quiz category with the same name (case-insensitive), else null. */
export function matchCategory(value: string, categories: Category[]): string | null {
  const want = cleanCell(value).toLowerCase()
  return categories.find((c) => cleanCell(c.name).toLowerCase() === want)?.id ?? null
}

/** A decision for one category value: an existing category id, or a new category. */
export type CategoryChoice =
  | { kind: 'existing'; categoryId: string }
  | { kind: 'new'; name: string; count: number }
  | { kind: 'none' }

export function initialChoices(
  values: ValueCount[],
  categories: Category[],
): Record<string, CategoryChoice> {
  const out: Record<string, CategoryChoice> = {}
  for (const { value } of values) {
    const id = matchCategory(value, categories)
    out[value.toLowerCase()] = id ? { kind: 'existing', categoryId: id } : { kind: 'none' }
  }
  return out
}

export type ChoiceProblem = { key: string; code: 'choose_category' | 'new_name' | 'new_count' }

/** Everything the admin still has to fill in on the "match values" step. */
export function choiceProblems(choices: Record<string, CategoryChoice>): ChoiceProblem[] {
  const out: ChoiceProblem[] = []
  for (const [key, c] of Object.entries(choices)) {
    if (c.kind === 'none') out.push({ key, code: 'choose_category' })
    else if (c.kind === 'new') {
      if (cleanCell(c.name) === '') out.push({ key, code: 'new_name' })
      if (!Number.isInteger(c.count) || c.count < 1) out.push({ key, code: 'new_count' })
    }
  }
  return out
}

/**
 * New categories to create, one per distinct name (several values may share a new name).
 * `makeId` supplies each new category's id.
 */
export function newCategoriesFrom(
  choices: Record<string, CategoryChoice>,
  makeId: () => string,
): { key: string; category: Category }[] {
  const byName = new Map<string, Category>()
  const out: { key: string; category: Category }[] = []
  for (const [key, c] of Object.entries(choices)) {
    if (c.kind !== 'new') continue
    const name = cleanCell(c.name)
    let cat = byName.get(name.toLowerCase())
    if (!cat) {
      cat = { id: makeId(), name, count: c.count }
      byName.set(name.toLowerCase(), cat)
    }
    out.push({ key, category: cat })
  }
  return out
}

/** The quiz config with the new categories appended and questionsPerAttempt raised to match. */
export function configWithNewCategories(config: QuizConfig, added: Category[]): QuizConfig {
  if (added.length === 0) return config
  return {
    ...config,
    categories: [...config.categories, ...added],
    questionsPerAttempt: config.questionsPerAttempt + added.reduce((s, c) => s + c.count, 0),
  }
}

/** value (lowercase) -> categoryId, for buildImport's `categoryMap`. */
export function categoryMapFrom(
  choices: Record<string, CategoryChoice>,
  created: { key: string; category: Category }[],
): Record<string, string> {
  const out: Record<string, string> = {}
  for (const [key, c] of Object.entries(choices)) {
    if (c.kind === 'existing') out[key] = c.categoryId
  }
  for (const { key, category } of created) out[key] = category.id
  return out
}

/** Splits questions into importQuestions calls of at most `size` (default 2000). */
export function chunkQuestions<T>(items: T[], size: number = QUESTION_LIMITS.maxPerImport): T[][] {
  const out: T[][] = []
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size))
  return out
}

export type ImportCall = {
  fileName: string
  mapping: ColumnMapping
  rowsTotal: number
  problemCount: number
  onExisting: 'update' | 'skip'
  questions: ParsedQuestion[]
}

/** The importQuestions payloads for a file; totals are on the first call only. */
export function importCalls(opts: {
  fileName: string
  mapping: ColumnMapping
  rowsTotal: number
  problemCount: number
  onExisting: 'update' | 'skip'
  questions: ParsedQuestion[]
}): ImportCall[] {
  return chunkQuestions(opts.questions).map((questions, i) => ({
    fileName: opts.fileName,
    mapping: opts.mapping,
    rowsTotal: i === 0 ? opts.rowsTotal : questions.length,
    problemCount: i === 0 ? opts.problemCount : 0,
    onExisting: opts.onExisting,
    questions,
  }))
}

/** How many of the questions carry an id that already exists in the bank. */
export function countExisting(questions: ParsedQuestion[], existingIds: Set<string>): number {
  return questions.filter((q) => q.externalId !== null && existingIds.has(q.externalId)).length
}
