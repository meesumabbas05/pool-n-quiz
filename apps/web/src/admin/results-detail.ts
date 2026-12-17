// The attempt detail drawer (FR-42): which option the candidate saw where, which they chose, which is correct.
//
// Stage D stores `answers[qid].selectedIndex` as a canonical index (into the bank question's options)
// and `optionOrder[qid][displayPos]` as the canonical index shown at that display position.
// So the chosen option is `options[selectedIndex]` directly; its display position is the index of
// `selectedIndex` inside `optionOrder[qid]`, and nothing is mapped twice.
import type { AnswerResult, Lang } from '@quiz/shared'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)
const ms = (v: unknown): number | null =>
  isObj(v) && typeof v.toMillis === 'function'
    ? Number((v as { toMillis(): number }).toMillis())
    : null
const LANGS: Lang[] = ['ur', 'en', 'ro']

export type BankQuestion = {
  id: string
  text: Partial<Record<Lang, string>>
  options: Partial<Record<Lang, string[]>>
  correctIndex: number
}

export function toBankQuestion(id: string, d: Obj): BankQuestion {
  const text: Partial<Record<Lang, string>> = {}
  const options: Partial<Record<Lang, string[]>> = {}
  const t = isObj(d.text) ? d.text : {}
  const o = isObj(d.options) ? d.options : {}
  for (const l of LANGS) {
    if (typeof t[l] === 'string') text[l] = t[l]
    const list = o[l]
    if (Array.isArray(list)) options[l] = list.map((x) => (typeof x === 'string' ? x : ''))
  }
  return {
    id,
    text,
    options,
    correctIndex: typeof d.correctIndex === 'number' ? d.correctIndex : -1,
  }
}

export type TabLogEntry = { leftAt: number; returnedAt: number | null; awayMs: number }

export type AttemptDetail = {
  attemptId: string
  language: Lang
  questionIds: string[]
  optionOrder: Record<string, number[]>
  answers: Record<string, { selectedIndex: number | null; result: AnswerResult | null }>
  tabEvents: TabLogEntry[]
  tabSwitchCount: number
  startedAt: number | null
  finishedAt: number | null
  timeTakenSec: number
}

export function toAttemptDetail(attemptId: string, d: Obj): AttemptDetail {
  const answers: AttemptDetail['answers'] = {}
  if (isObj(d.answers)) {
    for (const [id, a] of Object.entries(d.answers)) {
      if (!isObj(a)) continue
      answers[id] = {
        selectedIndex: typeof a.selectedIndex === 'number' ? a.selectedIndex : null,
        result:
          a.result === 'correct' || a.result === 'wrong' || a.result === 'unanswered'
            ? a.result
            : null,
      }
    }
  }
  const optionOrder: Record<string, number[]> = {}
  if (isObj(d.optionOrder)) {
    for (const [id, o] of Object.entries(d.optionOrder)) {
      if (Array.isArray(o) && o.every((x) => Number.isInteger(x))) optionOrder[id] = o as number[]
    }
  }
  const tabEvents: TabLogEntry[] = Array.isArray(d.tabEvents)
    ? d.tabEvents.filter(isObj).map((e) => ({
        leftAt: typeof e.leftAt === 'number' ? e.leftAt : 0,
        returnedAt: typeof e.returnedAt === 'number' ? e.returnedAt : null,
        awayMs: typeof e.awayMs === 'number' ? e.awayMs : 0,
      }))
    : []
  return {
    attemptId,
    language: d.language === 'ur' || d.language === 'ro' ? d.language : 'en',
    questionIds: Array.isArray(d.questionIds)
      ? d.questionIds.filter((q): q is string => typeof q === 'string')
      : [],
    optionOrder,
    answers,
    tabEvents,
    tabSwitchCount: typeof d.tabSwitchCount === 'number' ? d.tabSwitchCount : tabEvents.length,
    startedAt: ms(d.startedAt),
    finishedAt: ms(d.submittedAt),
    timeTakenSec: typeof d.timeTakenSec === 'number' ? d.timeTakenSec : 0,
  }
}

export type DetailOption = {
  /** Where the candidate saw it (0-based). */
  displayPos: number
  canonicalIndex: number
  text: string
  chosen: boolean
  correct: boolean
}

export type DetailQuestion = {
  id: string
  /** The language the text and options are shown in. */
  lang: Lang
  /** True when the attempt's language has no text for this question and another is shown. */
  fallbackLang: boolean
  /** True when the question is no longer in the bank. */
  missing: boolean
  text: string
  options: DetailOption[]
  result: AnswerResult
  /** The candidate chose an option number that no longer exists. */
  chosenMissing: boolean
}

/** A valid display order is a permutation of 0..n-1; anything else falls back to the canonical order. */
function displayOrder(order: number[] | undefined, n: number): number[] {
  const identity = Array.from({ length: n }, (_, i) => i)
  if (!order || order.length !== n) return identity
  const seen = new Set(order)
  return seen.size === n && order.every((i) => i >= 0 && i < n) ? order : identity
}

export function detailQuestions(
  detail: AttemptDetail,
  bank: Map<string, BankQuestion>,
): DetailQuestion[] {
  return detail.questionIds.map((id): DetailQuestion => {
    const answer = detail.answers[id]
    const selected = answer?.selectedIndex ?? null
    const q = bank.get(id)
    if (!q) {
      return {
        id,
        lang: detail.language,
        fallbackLang: false,
        missing: true,
        text: '',
        options: [],
        result: answer?.result ?? 'unanswered',
        chosenMissing: false,
      }
    }
    const has = (l: Lang) => q.text[l] !== undefined && q.options[l] !== undefined
    const lang = has(detail.language) ? detail.language : (LANGS.find(has) ?? detail.language)
    const canonical = q.options[lang] ?? []
    const order = displayOrder(detail.optionOrder[id], canonical.length)
    const options = order.map((canonicalIndex, displayPos): DetailOption => ({
      displayPos,
      canonicalIndex,
      text: canonical[canonicalIndex] ?? '',
      chosen: selected === canonicalIndex,
      correct: q.correctIndex === canonicalIndex,
    }))
    const chosenMissing = selected !== null && !options.some((o) => o.chosen)
    const result: AnswerResult =
      answer?.result ??
      (selected === null || chosenMissing
        ? 'unanswered'
        : selected === q.correctIndex
          ? 'correct'
          : 'wrong')
    return {
      id,
      lang,
      fallbackLang: lang !== detail.language,
      missing: false,
      text: q.text[lang] ?? '',
      options,
      result,
      chosenMissing,
    }
  })
}
