// What a candidate may be shown of a question: text and options, never the correct answer.
import type { Lang } from '@quiz/shared'

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** A question as the attempt engine needs it. Deliberately has no correctIndex. */
export type BankQuestion = {
  id: string
  categoryId: string
  active: boolean
  text: Partial<Record<Lang, string>>
  options: Partial<Record<Lang, string[]>>
  image: string | null
}

export type QuestionView = { id: string; text: string; options: string[]; image: string | null }

/** Reads a stored question defensively; the correct answer is dropped here. */
export function parseBankDoc(id: string, d: Record<string, unknown>): BankQuestion {
  const text: Partial<Record<Lang, string>> = {}
  const options: Partial<Record<Lang, string[]>> = {}
  for (const lang of ['ur', 'en', 'ro'] as const) {
    if (isObj(d.text) && typeof d.text[lang] === 'string') text[lang] = d.text[lang]
    if (isObj(d.options) && Array.isArray(d.options[lang])) {
      options[lang] = (d.options[lang] as unknown[]).filter(
        (o): o is string => typeof o === 'string',
      )
    }
  }
  return {
    id,
    categoryId: typeof d.categoryId === 'string' ? d.categoryId : '',
    active: d.active === true,
    text,
    options,
    image: typeof d.image === 'string' && d.image !== '' ? d.image : null,
  }
}

/** True when the question can be shown in `lang`. */
export function hasLanguage(q: BankQuestion, lang: Lang): boolean {
  const t = q.text[lang]
  const o = q.options[lang]
  return typeof t === 'string' && t !== '' && Array.isArray(o) && o.length >= 2
}

/** `order[i]` is the canonical option index shown at display position i. */
export function toQuestionView(q: BankQuestion, lang: Lang, order: number[]): QuestionView {
  const options = q.options[lang] ?? []
  return {
    id: q.id,
    text: q.text[lang] ?? '',
    options: order.map((canonical) => options[canonical] ?? ''),
    image: q.image,
  }
}
