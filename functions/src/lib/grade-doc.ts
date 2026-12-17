// F1: grading one stored attempt document against the quiz's current answer key.
import { isDeepStrictEqual } from 'node:util'
import { gradeAttempt, type AnswerResult } from '@quiz/shared'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

export type GradePlan = {
  patch: {
    answers: Record<string, unknown>
    correctCount: number
    wrongCount: number
    unansweredCount: number
  }
  /** Assigned question ids that are not in the bank any more (deduplicated, in order). */
  missing: string[]
  /** True when the stored attempt already holds exactly this grading (and a gradedAt). */
  unchanged: boolean
}

/**
 * Grades an attempt with `gradeAttempt`. An assigned question without an answer gets
 * `{ selectedIndex: null, answeredAt: null, result: 'unanswered' }`; one that is not in
 * `correctIndexById` is graded `unanswered` whatever was chosen (its stored answer is kept).
 */
export function planGrade(attempt: Obj, correctIndexById: Map<string, number>): GradePlan {
  const ids = [...new Set(Array.isArray(attempt.questionIds) ? attempt.questionIds : [])].filter(
    (q): q is string => typeof q === 'string',
  )
  const stored = isObj(attempt.answers) ? attempt.answers : {}

  const missing: string[] = []
  const answers: Obj = { ...stored }
  const forGrading: Record<string, { selectedIndex: number | null }> = {}
  const keyed: Record<string, number> = {}
  for (const id of ids) {
    const key = correctIndexById.get(id)
    if (key === undefined) missing.push(id)
    else {
      keyed[id] = key
      const a = stored[id]
      if (isObj(a) && (typeof a.selectedIndex === 'number' || a.selectedIndex === null)) {
        forGrading[id] = { selectedIndex: a.selectedIndex }
      }
    }
  }
  const graded = gradeAttempt(ids, forGrading, keyed)
  for (const id of ids) {
    const a = stored[id]
    const base = isObj(a) ? a : {}
    const result: AnswerResult = graded.results[id]!
    answers[id] = {
      ...base,
      selectedIndex: typeof base.selectedIndex === 'number' ? base.selectedIndex : null,
      answeredAt: base.answeredAt ?? null,
      result,
    }
  }
  const patch = {
    answers,
    correctCount: graded.correctCount,
    wrongCount: graded.wrongCount,
    unansweredCount: graded.unansweredCount,
  }
  const unchanged =
    attempt.gradedAt !== undefined &&
    attempt.gradedAt !== null &&
    attempt.correctCount === patch.correctCount &&
    attempt.wrongCount === patch.wrongCount &&
    attempt.unansweredCount === patch.unansweredCount &&
    isDeepStrictEqual(stored, answers)
  return { patch, missing, unchanged }
}
