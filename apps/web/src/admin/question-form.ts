// Pure helpers behind the single-question form (Stage C, C3): drafts, client-side checks
// that mirror the server's, and mapping of server error codes to form fields.
import { cleanTextCell, isValidQuestionId, QUESTION_LIMITS, type Lang } from '@quiz/shared'
import type { QuestionRow } from './question-doc.js'
import type { FieldError } from './quiz-form.js'

export type QuestionDraft = {
  /** Document id when editing an existing question, else null. */
  questionId: string | null
  externalId: string
  categoryId: string
  text: Partial<Record<Lang, string>>
  /** Same length for every language. */
  options: Partial<Record<Lang, string[]>>
  correctIndex: number
  image: string
  active: boolean
}

export function emptyDraft(languages: Lang[], categoryId: string): QuestionDraft {
  const text: QuestionDraft['text'] = {}
  const options: QuestionDraft['options'] = {}
  for (const l of languages) {
    text[l] = ''
    options[l] = ['', '']
  }
  return {
    questionId: null,
    externalId: '',
    categoryId,
    text,
    options,
    correctIndex: 0,
    image: '',
    active: true,
  }
}

export function draftFromRow(row: QuestionRow, languages: Lang[]): QuestionDraft {
  const count = Math.max(
    QUESTION_LIMITS.minOptions,
    ...languages.map((l) => row.options[l]?.length ?? 0),
  )
  const text: QuestionDraft['text'] = {}
  const options: QuestionDraft['options'] = {}
  for (const l of languages) {
    text[l] = row.text[l] ?? ''
    const list = [...(row.options[l] ?? [])]
    while (list.length < count) list.push('')
    options[l] = list
  }
  return {
    questionId: row.id,
    externalId: row.externalId,
    categoryId: row.categoryId,
    text,
    options,
    correctIndex: row.correctIndex,
    image: row.image ?? '',
    active: row.active,
  }
}

export function optionCount(draft: QuestionDraft, languages: Lang[]): number {
  return draft.options[languages[0]!]?.length ?? 0
}

/** Adds an empty option to every language (up to 6). */
export function addOption(draft: QuestionDraft, languages: Lang[]): QuestionDraft {
  if (optionCount(draft, languages) >= QUESTION_LIMITS.maxOptions) return draft
  const options: QuestionDraft['options'] = {}
  for (const l of languages) options[l] = [...(draft.options[l] ?? []), '']
  return { ...draft, options }
}

/** Removes the last option of every language (down to 2) and keeps correctIndex in range. */
export function removeLastOption(draft: QuestionDraft, languages: Lang[]): QuestionDraft {
  const n = optionCount(draft, languages)
  if (n <= QUESTION_LIMITS.minOptions) return draft
  const options: QuestionDraft['options'] = {}
  for (const l of languages) options[l] = (draft.options[l] ?? []).slice(0, n - 1)
  return { ...draft, options, correctIndex: Math.min(draft.correctIndex, n - 2) }
}

/** The saveQuestion `question` argument. */
export function draftToPayload(draft: QuestionDraft, languages: Lang[]) {
  const text: Partial<Record<Lang, string>> = {}
  const options: Partial<Record<Lang, string[]>> = {}
  for (const l of languages) {
    text[l] = cleanTextCell(draft.text[l] ?? '', false)
    options[l] = (draft.options[l] ?? []).map((o) => cleanTextCell(o, false))
  }
  const externalId = draft.externalId.trim()
  const image = draft.image.trim()
  return {
    ...(draft.questionId ? { questionId: draft.questionId } : {}),
    externalId: externalId === '' ? null : externalId,
    categoryId: draft.categoryId,
    text,
    options,
    correctIndex: draft.correctIndex,
    image: image === '' ? null : image,
    active: draft.active,
  }
}

/**
 * Checks the draft before sending. Fields: `categoryId`, `externalId`, `text.<lang>`,
 * `options.<lang>.<i>`, `options`, `correctIndex`, `image`.
 */
export function validateDraft(
  draft: QuestionDraft,
  languages: Lang[],
  categoryIds: string[],
): FieldError[] {
  const errors: FieldError[] = []
  const add = (field: string, code: string) => errors.push({ field, code })
  if (!categoryIds.includes(draft.categoryId)) add('categoryId', 'unknown_category')
  const id = draft.externalId.trim()
  if (id !== '' && !isValidQuestionId(id)) add('externalId', 'invalid_id')
  for (const l of languages) {
    const t = cleanTextCell(draft.text[l] ?? '', false)
    if (t === '') add(`text.${l}`, 'missing_question_text')
    else if (t.length > QUESTION_LIMITS.text) add(`text.${l}`, 'text_too_long')
    const seen = new Set<string>()
    ;(draft.options[l] ?? []).forEach((raw, i) => {
      const o = cleanTextCell(raw, false)
      if (o === '') add(`options.${l}.${i}`, 'option_empty')
      else if (o.length > QUESTION_LIMITS.option) add(`options.${l}.${i}`, 'option_too_long')
      else if (seen.has(o)) add(`options.${l}.${i}`, 'duplicate_option')
      seen.add(o)
    })
  }
  const n = optionCount(draft, languages)
  if (n < QUESTION_LIMITS.minOptions) add('options', 'too_few_options')
  if (draft.correctIndex < 0 || draft.correctIndex >= n) add('correctIndex', 'correct_out_of_range')
  if (draft.image.trim().length > QUESTION_LIMITS.image) add('image', 'image_too_long')
  return errors
}

const CODE_FIELD: Record<string, string> = {
  unknown_category: 'categoryId',
  invalid_id: 'externalId',
  missing_question_text: 'text',
  text_too_long: 'text',
  too_few_options: 'options',
  too_many_options: 'options',
  option_empty: 'options',
  option_too_long: 'options',
  option_count_mismatch: 'options',
  duplicate_option: 'options',
  correct_out_of_range: 'correctIndex',
  image_too_long: 'image',
}

/**
 * The server reports question problems under the single field `question`; this places each
 * code at the form field it belongs to (anything else stays at `question`, the form top).
 */
export function placeServerErrors(errors: FieldError[]): FieldError[] {
  return errors.map((e) => ({ field: CODE_FIELD[e.code] ?? 'question', code: e.code }))
}

/** True if an error at `field` belongs to the form field `prefix` (exact or a sub-field). */
export function errorsFor(errors: FieldError[], prefix: string): FieldError[] {
  return errors.filter((e) => e.field === prefix || e.field.startsWith(`${prefix}.`))
}
