// Question import: column auto-mapping and row validation (Stage C, C1). Pure.
import type { Lang } from './types.js'

export type OptionLetter = 'a' | 'b' | 'c' | 'd' | 'e' | 'f'
export type FieldKey =
  | 'question_id'
  | 'category'
  | `question_${Lang}`
  | `option_${OptionLetter}_${Lang}`
  | 'correct_option'
  | 'image'
  | 'active'
export type FieldSource = { column: number } | { fixed: string }
export type ColumnMapping = Partial<Record<FieldKey, FieldSource>>

export const OPTION_LETTERS: readonly OptionLetter[] = ['a', 'b', 'c', 'd', 'e', 'f']
export const ALL_LANGS: readonly Lang[] = ['ur', 'en', 'ro']

/** Server-side limits for question content (also used by the admin forms). */
export const QUESTION_LIMITS = {
  text: 2000,
  option: 500,
  image: 1000,
  fileName: 200,
  fixedValue: 200,
  maxPerImport: 2000,
  maxRows: 1_000_000,
  minOptions: 2,
  maxOptions: 6,
} as const

/**
 * Timeout, in seconds, of the long-running import callables (importQuestions and
 * undoImportBatch). The functions and the web client both use it so the client never
 * gives up on a call the server is still running.
 */
export const IMPORT_TIMEOUT_SECONDS = 300

/** Pattern for question ids (`question_id` column, `externalId`, `questionId`). */
export const QUESTION_ID_RE = /^[A-Za-z0-9_.-]{1,100}$/

/**
 * True when `id` is usable as a question id: matches QUESTION_ID_RE and is not one of
 * the names Firestore reserves for documents (`.`, `..`, or `__…__`).
 */
export function isValidQuestionId(id: string): boolean {
  if (!QUESTION_ID_RE.test(id)) return false
  if (id === '.' || id === '..') return false
  return !/^__.*__$/.test(id)
}

export function optionField(letter: OptionLetter, lang: Lang): FieldKey {
  return `option_${letter}_${lang}`
}

/** Every key a mapping may hold, whatever the enabled languages. */
export function allFieldKeys(): FieldKey[] {
  return mappableFields([...ALL_LANGS])
}

/** question_id, category, per language question + option a-f, then correct_option, image, active. */
export function mappableFields(languages: Lang[]): FieldKey[] {
  const out: FieldKey[] = ['question_id', 'category']
  for (const lang of languages) {
    out.push(`question_${lang}`)
    for (const l of OPTION_LETTERS) out.push(optionField(l, lang))
  }
  out.push('correct_option', 'image', 'active')
  return out
}

// ---------------------------------------------------------------- auto-mapping

/** Lowercase, trim, and fold space _ - . ( ) : into single spaces. */
function normHeader(h: string): string {
  return h
    .toLowerCase()
    .replace(/[\s_\-.():]+/g, ' ')
    .trim()
}

const LANG_WORDS: Record<string, Lang> = {
  urdu: 'ur',
  ur: 'ur',
  اردو: 'ur',
  english: 'en',
  eng: 'en',
  en: 'en',
  roman: 'ro',
  ro: 'ro',
}

/** Splits a normalised header into its language (if any) and the remaining words. */
function splitLanguage(norm: string): { lang: Lang | null; base: string } {
  const tokens = norm.split(' ').filter(Boolean)
  let lang: Lang | null = null
  const rest: string[] = []
  for (let i = 0; i < tokens.length; i++) {
    const t = tokens[i]!
    if (t === 'roman') {
      lang = lang ?? 'ro'
      if (tokens[i + 1] === 'urdu') i++ // "roman urdu" is one language word
      continue
    }
    const l = LANG_WORDS[t]
    if (l) {
      lang = lang ?? l
      continue
    }
    rest.push(t)
  }
  return { lang, base: rest.join(' ') }
}

const QUESTION_SYNONYMS = new Set(['question', 'q', 'sawal', 'swal', 'question text'])
const LETTER_INDEX: Record<string, number> = { a: 0, b: 1, c: 2, d: 3, e: 4, f: 5 }

function optionIndexOf(base: string): number | null {
  const bare = /^([a-f])$/.exec(base)
  if (bare) return LETTER_INDEX[bare[1]!]!
  const m = /^(?:option|opt|choice) ([a-f]|[1-6])$/.exec(base)
  if (!m) return null
  const v = m[1]!
  return /\d/.test(v) ? Number(v) - 1 : LETTER_INDEX[v]!
}

const PLAIN_SYNONYMS: Record<
  'question_id' | 'category' | 'correct_option' | 'image' | 'active',
  string[]
> = {
  question_id: ['id', 'question id', 'qid'],
  category: ['category', 'topic', 'subject'],
  correct_option: ['answer', 'key', 'correct', 'correct answer', 'answer key'],
  image: ['image', 'picture', 'img'],
  active: ['active', 'enabled'],
}

const QUESTION_RE = /^question_(ur|en|ro)$/
const OPTION_RE = /^option_([a-f])_(ur|en|ro)$/

/**
 * Matches file headers to app fields: first by exact default header, then by common
 * names (with an optional language word). A column is never used twice and only fields
 * of the enabled languages are mapped.
 */
export function autoMapColumns(
  headers: string[],
  languages: Lang[],
): { mapping: ColumnMapping; how: Partial<Record<FieldKey, 'exact' | 'synonym'>> } {
  const mapping: ColumnMapping = {}
  const how: Partial<Record<FieldKey, 'exact' | 'synonym'>> = {}
  const used = new Set<number>()
  const norms = headers.map((h) => normHeader(String(h ?? '')))
  const fields = mappableFields(languages)

  const assign = (field: FieldKey, column: number, kind: 'exact' | 'synonym') => {
    mapping[field] = { column }
    how[field] = kind
    used.add(column)
  }

  // Pass 1: exact default header.
  for (const field of fields) {
    const want = normHeader(field)
    const col = norms.findIndex((n, i) => !used.has(i) && n === want)
    if (col >= 0) assign(field, col, 'exact')
  }

  // Pass 2: synonyms.
  const onlyLang = languages.length === 1 ? languages[0]! : null
  const parsed = norms.map(splitLanguage)
  const matches = (field: FieldKey, col: number): boolean => {
    const { lang, base } = parsed[col]!
    const langOk = (target: Lang) => (lang ? lang === target : onlyLang === target)
    const q = QUESTION_RE.exec(field)
    if (q) return langOk(q[1] as Lang) && QUESTION_SYNONYMS.has(base)
    const o = OPTION_RE.exec(field)
    if (o) return langOk(o[2] as Lang) && optionIndexOf(base) === LETTER_INDEX[o[1]!]
    const plain = PLAIN_SYNONYMS[field as keyof typeof PLAIN_SYNONYMS]
    return plain.includes(norms[col]!) || plain.includes(base)
  }
  for (const field of fields) {
    if (mapping[field]) continue
    const col = norms.findIndex((n, i) => n !== '' && !used.has(i) && matches(field, i))
    if (col >= 0) assign(field, col, 'synonym')
  }
  return { mapping, how }
}

// ------------------------------------------------------------ correct format

/** Suggests how the correct answer is written, from the values in the file. */
export function detectCorrectFormat(values: string[]): 'letter' | 'number' | 'text' {
  const v = values.map((x) => x.trim()).filter((x) => x !== '')
  if (v.length === 0) return 'letter'
  if (v.every((x) => /^[A-Fa-f]$/.test(x))) return 'letter'
  if (v.every((x) => /^[1-6]$/.test(x))) return 'number'
  return 'text'
}

// ---------------------------------------------------------------- build

export type ParsedQuestion = {
  externalId: string | null
  categoryId: string
  text: Partial<Record<Lang, string>>
  options: Partial<Record<Lang, string[]>>
  correctIndex: number
  image: string | null
  active: boolean
  /** Spreadsheet row number: the header is row 1, the first data row is 2. */
  sourceRow: number
}

export type RowProblem = { row: number; errors: { code: string; field?: FieldKey }[] }

/** Removes invisible characters, folds line breaks into single spaces, trims. */
export function cleanCell(raw: unknown): string {
  return String(raw ?? '')
    .replace(/[\u200B-\u200D\uFEFF\u2060\u200E\u200F]/g, '')
    .replace(/\s*[\r\n\u2028\u2029]\s*/g, ' ')
    .trim()
}

/**
 * Cleans question or option text (C4): like `cleanCell`, but keeps U+200C and U+200D between
 * characters, because they decide how Urdu letters join. Joiners at the start or end are
 * removed (they join nothing), so text of only joiners and spaces is empty. Hand edits pass
 * `foldLines = false` to keep their line breaks.
 */
export function cleanTextCell(raw: unknown, foldLines = true): string {
  const s = String(raw ?? '').replace(/[\u200B\uFEFF\u2060\u200E\u200F]/g, '')
  return (foldLines ? s.replace(/\s*[\r\n\u2028\u2029]\s*/g, ' ') : s).replace(
    /^[\s\u200C\u200D]+|[\s\u200C\u200D]+$/g,
    '',
  )
}

const TRUE_VALUES = new Set(['yes', 'true', '1', 'y'])
const FALSE_VALUES = new Set(['no', 'false', '0', 'n'])

export function buildImport(input: {
  headers: string[]
  rows: string[][]
  mapping: ColumnMapping
  languages: Lang[]
  correctFormat: 'letter' | 'number' | 'text'
  correctTextLang?: Lang
  categoryMap: Record<string, string>
}): { questions: ParsedQuestion[]; problems: RowProblem[] } {
  const { rows, mapping, languages, correctFormat } = input
  const textLang =
    input.correctTextLang && languages.includes(input.correctTextLang)
      ? input.correctTextLang
      : languages[0]
  const categories = new Map<string, string>()
  for (const [name, id] of Object.entries(input.categoryMap)) {
    categories.set(cleanCell(name).toLowerCase(), id)
  }

  const questions: ParsedQuestion[] = []
  const problems: RowProblem[] = []
  const seenIds = new Set<string>()

  rows.forEach((row, index) => {
    const sourceRow = index + 2
    const errors: RowProblem['errors'] = []
    const err = (code: string, field?: FieldKey) => errors.push(field ? { code, field } : { code })
    const cell = (field: FieldKey): string => {
      const src = mapping[field]
      if (!src) return ''
      const clean = QUESTION_RE.test(field) || OPTION_RE.test(field) ? cleanTextCell : cleanCell
      if ('fixed' in src) return clean(src.fixed)
      return clean(row[src.column])
    }

    // category
    const categoryRaw = cell('category')
    let categoryId = ''
    if (categoryRaw === '') err('missing_category', 'category')
    else if (!categories.has(categoryRaw.toLowerCase())) err('unknown_category', 'category')
    else categoryId = categories.get(categoryRaw.toLowerCase())!

    // question text and options per language
    const text: Partial<Record<Lang, string>> = {}
    const options: Partial<Record<Lang, string[]>> = {}
    for (const lang of languages) {
      const t = cell(`question_${lang}`)
      if (t === '') err('missing_question_text', `question_${lang}`)
      else if (t.length > QUESTION_LIMITS.text) err('text_too_long', `question_${lang}`)
      else text[lang] = t

      const raw = OPTION_LETTERS.map((l) => cell(optionField(l, lang)))
      let last = -1
      raw.forEach((v, i) => {
        if (v !== '') last = i
      })
      const opts = raw.slice(0, last + 1)
      opts.forEach((v, i) => {
        if (v === '') err('option_gap', optionField(OPTION_LETTERS[i]!, lang))
        else if (v.length > QUESTION_LIMITS.option) {
          err('option_too_long', optionField(OPTION_LETTERS[i]!, lang))
        }
      })
      if (opts.length < 2) err('too_few_options', optionField('a', lang))
      options[lang] = opts
    }
    const lengths = languages.map((l) => options[l]!.length)
    if (new Set(lengths).size > 1) err('option_count_mismatch')
    for (const lang of languages) {
      const seen = new Set<string>()
      options[lang]!.forEach((v, i) => {
        if (v === '') return
        if (seen.has(v)) err('duplicate_option', optionField(OPTION_LETTERS[i]!, lang))
        seen.add(v)
      })
    }

    // correct answer
    const correctRaw = cell('correct_option')
    const optionCount = lengths.length > 0 ? Math.min(...lengths) : 0
    let correctIndex = -1
    if (correctRaw === '') {
      err('missing_correct', 'correct_option')
    } else if (correctFormat === 'letter' || correctFormat === 'number') {
      const re = correctFormat === 'letter' ? /^[A-Fa-f]$/ : /^[1-6]$/
      if (!re.test(correctRaw)) err('correct_invalid', 'correct_option')
      else {
        correctIndex =
          correctFormat === 'letter'
            ? correctRaw.toLowerCase().charCodeAt(0) - 97
            : Number(correctRaw) - 1
        if (correctIndex >= optionCount) {
          err('correct_out_of_range', 'correct_option')
          correctIndex = -1
        }
      }
    } else {
      // C4: joiners (U+200C/U+200D) do not matter here; the stored options keep them
      const plain = (v: string) => v.replace(/[\u200C\u200D]/g, '').toLowerCase()
      const want = plain(correctRaw)
      const found = textLang ? (options[textLang] ?? []).findIndex((o) => plain(o) === want) : -1
      if (found < 0) err('correct_text_not_found', 'correct_option')
      else correctIndex = found
    }

    // id
    const idRaw = cell('question_id')
    if (idRaw !== '') {
      if (!isValidQuestionId(idRaw)) err('invalid_id', 'question_id')
      else if (seenIds.has(idRaw)) err('duplicate_id', 'question_id')
      seenIds.add(idRaw)
    }

    // active
    const activeRaw = cell('active').toLowerCase()
    let active = true
    if (activeRaw === '') active = true
    else if (TRUE_VALUES.has(activeRaw)) active = true
    else if (FALSE_VALUES.has(activeRaw)) active = false
    else err('invalid_active', 'active')

    const image = cell('image')
    if (image.length > QUESTION_LIMITS.image) err('image_too_long', 'image')

    if (errors.length > 0) {
      problems.push({ row: sourceRow, errors })
      return
    }
    questions.push({
      externalId: idRaw === '' ? null : idRaw,
      categoryId,
      text,
      options,
      correctIndex,
      image: image === '' ? null : image,
      active,
      sourceRow,
    })
  })

  return { questions, problems }
}
