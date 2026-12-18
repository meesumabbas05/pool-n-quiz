// Untrusted-input parsing for the question callables (Stage C, C2). Every field's JS type
// and size is checked; nothing here throws on odd JSON.
import {
  ALL_LANGS,
  isValidQuestionId,
  QUESTION_LIMITS,
  cleanTextCell,
  allFieldKeys,
  type ColumnMapping,
  type FieldKey,
  type Lang,
} from '@quiz/shared'
import type { FieldError } from './errors.js'

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** What the question validators need to know about the quiz. */
export type QuizShape = { languages: Lang[]; categoryIds: Set<string> }

/** Reads the shape from a stored quiz document (defensively). */
export function quizShape(stored: Record<string, unknown>): QuizShape {
  const languages = Array.isArray(stored.languages)
    ? ALL_LANGS.filter((l) => (stored.languages as unknown[]).includes(l))
    : []
  const categoryIds = new Set<string>()
  if (Array.isArray(stored.categories)) {
    for (const c of stored.categories) {
      if (isObj(c) && typeof c.id === 'string') categoryIds.add(c.id)
    }
  }
  return { languages: [...languages], categoryIds }
}

/** A question as stored, minus timestamps and the batch link. */
export type CleanQuestion = {
  externalId: string | null
  categoryId: string
  text: Partial<Record<Lang, string>>
  options: Partial<Record<Lang, string[]>>
  correctIndex: number
  image: string | null
  active: boolean
}

/**
 * Validates one question from the client. All problems are collected under `field`
 * (e.g. `questions[3]`). On success `question` holds only the known fields, for the
 * quiz's enabled languages.
 */
export function parseQuestion(
  raw: unknown,
  field: string,
  shape: QuizShape,
): { question: CleanQuestion | null; errors: FieldError[] } {
  const errors: FieldError[] = []
  const add = (code: string) => {
    if (!errors.some((e) => e.code === code)) errors.push({ field, code })
  }
  if (!isObj(raw)) return { question: null, errors: [{ field, code: 'type_invalid' }] }

  // externalId
  let externalId: string | null = null
  if (raw.externalId !== null && raw.externalId !== undefined) {
    if (typeof raw.externalId !== 'string') add('type_invalid')
    else if (!isValidQuestionId(raw.externalId)) add('invalid_id')
    else externalId = raw.externalId
  }

  // categoryId
  let categoryId = ''
  if (typeof raw.categoryId !== 'string') add('type_invalid')
  else if (!shape.categoryIds.has(raw.categoryId)) add('unknown_category')
  else categoryId = raw.categoryId

  // text
  const text: Partial<Record<Lang, string>> = {}
  if (!isObj(raw.text)) add('type_invalid')
  else {
    for (const lang of shape.languages) {
      const t = raw.text[lang]
      if (typeof t !== 'string') add(t === undefined ? 'missing_question_text' : 'type_invalid')
      else {
        // C4: keep the joiners inside the text, drop edge joiners and the other invisibles.
        const clean = cleanTextCell(t, false)
        if (clean === '') add('missing_question_text')
        else if (clean.length > QUESTION_LIMITS.text) add('text_too_long')
        else text[lang] = clean
      }
    }
  }

  // options
  const options: Partial<Record<Lang, string[]>> = {}
  if (!isObj(raw.options)) add('type_invalid')
  else {
    const lengths = new Set<number>()
    for (const lang of shape.languages) {
      const list = raw.options[lang]
      if (!Array.isArray(list)) {
        add(list === undefined ? 'too_few_options' : 'type_invalid')
        continue
      }
      lengths.add(list.length)
      if (list.length < QUESTION_LIMITS.minOptions) add('too_few_options')
      else if (list.length > QUESTION_LIMITS.maxOptions) add('too_many_options')
      const seen = new Set<string>()
      let ok =
        list.length >= QUESTION_LIMITS.minOptions && list.length <= QUESTION_LIMITS.maxOptions
      const cleaned: string[] = []
      for (const item of list.slice(0, QUESTION_LIMITS.maxOptions + 1)) {
        const o = typeof item === 'string' ? cleanTextCell(item, false) : item
        if (typeof o === 'string') cleaned.push(o)
        if (typeof o !== 'string') {
          add('type_invalid')
          ok = false
        } else if (o.length > QUESTION_LIMITS.option) {
          add('option_too_long')
          ok = false
        } else if (o === '') {
          add('option_empty')
          ok = false
        } else if (seen.has(o)) {
          add('duplicate_option')
          ok = false
        } else seen.add(o)
      }
      if (ok) options[lang] = cleaned
    }
    if (lengths.size > 1) add('option_count_mismatch')
  }

  // correctIndex
  let correctIndex = -1
  if (typeof raw.correctIndex !== 'number' || !Number.isInteger(raw.correctIndex)) {
    add('type_invalid')
  } else {
    const counts = shape.languages.map((l) =>
      Array.isArray((raw.options as Record<string, unknown> | undefined)?.[l])
        ? ((raw.options as Record<string, unknown[]>)[l] as unknown[]).length
        : 0,
    )
    const max = counts.length > 0 ? Math.min(...counts) : 0
    if (raw.correctIndex < 0 || raw.correctIndex >= max) add('correct_out_of_range')
    else correctIndex = raw.correctIndex
  }

  // image
  let image: string | null = null
  if (raw.image !== null && raw.image !== undefined) {
    if (typeof raw.image !== 'string') add('type_invalid')
    else if (raw.image.length > QUESTION_LIMITS.image) add('image_too_long')
    else image = raw.image.trim() === '' ? null : raw.image
  }

  // active
  if (typeof raw.active !== 'boolean') add('type_invalid')

  if (errors.length > 0) return { question: null, errors }
  return {
    question: {
      externalId,
      categoryId,
      text,
      options,
      correctIndex,
      image,
      active: raw.active as boolean,
    },
    errors,
  }
}

/** Optional `questionId` of saveQuestion; same pattern as ids. */
export function parseQuestionId(
  raw: unknown,
  field: string,
): { id: string | null; errors: FieldError[] } {
  if (raw === undefined || raw === null) return { id: null, errors: [] }
  if (typeof raw !== 'string') return { id: null, errors: [{ field, code: 'type_invalid' }] }
  if (!isValidQuestionId(raw)) return { id: null, errors: [{ field, code: 'invalid_id' }] }
  return { id: raw, errors: [] }
}

const KNOWN_FIELDS = new Set<string>(allFieldKeys())

/** Mapping stored with an import batch: known keys with {column} or {fixed} sources only. */
export function parseMapping(raw: unknown): { mapping: ColumnMapping; errors: FieldError[] } {
  const errors: FieldError[] = []
  const mapping: ColumnMapping = {}
  const add = (code: string) => {
    if (!errors.some((e) => e.code === code)) errors.push({ field: 'mapping', code })
  }
  if (!isObj(raw)) return { mapping, errors: [{ field: 'mapping', code: 'type_invalid' }] }
  for (const [key, src] of Object.entries(raw)) {
    if (!KNOWN_FIELDS.has(key) || !isObj(src)) {
      add('type_invalid')
      continue
    }
    if (typeof src.column === 'number') {
      if (Number.isSafeInteger(src.column) && src.column >= 0) {
        mapping[key as FieldKey] = { column: src.column }
      } else add('type_invalid')
    } else if (typeof src.fixed === 'string') {
      if (src.fixed.length > QUESTION_LIMITS.fixedValue) add('text_too_long')
      else mapping[key as FieldKey] = { fixed: src.fixed }
    } else add('type_invalid')
  }
  return { mapping, errors }
}

export type ImportInput = {
  fileName: string
  mapping: ColumnMapping
  rowsTotal: number
  problemCount: number
  onExisting: 'update' | 'skip'
  rawQuestions: unknown[]
}

const count = (v: unknown): v is number =>
  typeof v === 'number' && Number.isInteger(v) && v >= 0 && v <= QUESTION_LIMITS.maxRows

/** Validates every top-level importQuestions field except the questions' content. */
export function parseImportInput(data: Record<string, unknown>): {
  input: ImportInput | null
  errors: FieldError[]
} {
  const errors: FieldError[] = []
  if (typeof data.fileName !== 'string') errors.push({ field: 'fileName', code: 'type_invalid' })
  else if (data.fileName.length > QUESTION_LIMITS.fileName) {
    errors.push({ field: 'fileName', code: 'file_name_too_long' })
  }
  const m = parseMapping(data.mapping)
  errors.push(...m.errors)
  if (!count(data.rowsTotal)) errors.push({ field: 'rowsTotal', code: 'type_invalid' })
  if (!count(data.problemCount)) errors.push({ field: 'problemCount', code: 'type_invalid' })
  if (data.onExisting !== 'update' && data.onExisting !== 'skip') {
    errors.push({ field: 'onExisting', code: 'type_invalid' })
  }
  if (!Array.isArray(data.questions)) errors.push({ field: 'questions', code: 'type_invalid' })
  if (errors.length > 0) return { input: null, errors }
  return {
    input: {
      fileName: data.fileName as string,
      mapping: m.mapping,
      rowsTotal: data.rowsTotal as number,
      problemCount: data.problemCount as number,
      onExisting: data.onExisting as 'update' | 'skip',
      rawQuestions: data.questions as unknown[],
    },
    errors,
  }
}
