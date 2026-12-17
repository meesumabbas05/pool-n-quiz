// Grading, scoring and ranking (FR-22, FR-34 to FR-37, FR-39, FR-41).
import type { AnswerResult, AttemptStatus, NegativeMarking } from './types.js'

export function gradeAttempt(
  questionIds: string[],
  answers: Record<string, { selectedIndex: number | null } | undefined>,
  correctIndexById: Record<string, number>,
): {
  results: Record<string, AnswerResult>
  correctCount: number
  wrongCount: number
  unansweredCount: number
} {
  const results: Record<string, AnswerResult> = {}
  let correctCount = 0
  let wrongCount = 0
  let unansweredCount = 0
  for (const id of questionIds) {
    const selected = answers[id]?.selectedIndex
    let result: AnswerResult
    if (selected === undefined || selected === null) {
      result = 'unanswered'
      unansweredCount++
    } else if (selected === correctIndexById[id]) {
      result = 'correct'
      correctCount++
    } else {
      result = 'wrong'
      wrongCount++
    }
    results[id] = result
  }
  return { results, correctCount, wrongCount, unansweredCount }
}

/** Round half away from zero to 2 decimals, tolerant of binary float noise; never -0. */
function round2(x: number): number {
  const scaled = Number((Math.abs(x) * 100).toPrecision(12))
  const rounded = (Math.sign(x) * Math.round(scaled)) / 100
  return rounded + 0
}

export type ScoreSettings = { marksPerQuestion: number; negativeMarking: NegativeMarking }

export function computeScore(
  counts: { correctCount: number; wrongCount: number },
  settings: ScoreSettings,
): number {
  const { marksPerQuestion, negativeMarking } = settings
  const penalty = negativeMarking.enabled ? counts.wrongCount * negativeMarking.penalty : 0
  return round2(counts.correctCount * marksPerQuestion - penalty)
}

export type AttemptSummary = {
  attemptId: string
  candidateKey: string
  status: AttemptStatus
  finishedAt: number | null // submit or time-out moment
  correctCount: number
  wrongCount: number
  unansweredCount: number
  timeTakenSec: number
  attemptDisqualified: boolean
  candidateDisqualified: boolean
}

/** One attempt per candidate: the finished one with the latest finishedAt (ties: greater attemptId). */
export function selectCountingAttempts(attempts: AttemptSummary[]): AttemptSummary[] {
  const best = new Map<string, AttemptSummary>()
  for (const a of attempts) {
    if (a.status !== 'submitted' && a.status !== 'timed_out') continue
    const current = best.get(a.candidateKey)
    if (current === undefined || isLater(a, current)) best.set(a.candidateKey, a)
  }
  return [...best.values()]
}

function isLater(a: AttemptSummary, b: AttemptSummary): boolean {
  const fa = a.finishedAt ?? -Infinity
  const fb = b.finishedAt ?? -Infinity
  if (fa !== fb) return fa > fb
  return a.attemptId > b.attemptId
}

export function rankAttempts(
  counting: AttemptSummary[],
  settings: ScoreSettings,
): (AttemptSummary & { score: number; rank: number })[] {
  const scored = counting
    .filter((a) => !a.attemptDisqualified && !a.candidateDisqualified)
    .map((a) => ({ ...a, score: computeScore(a, settings) }))

  const compare = (a: (typeof scored)[number], b: (typeof scored)[number]) =>
    b.score - a.score || b.correctCount - a.correctCount || a.timeTakenSec - b.timeTakenSec
  scored.sort(
    (a, b) =>
      compare(a, b) ||
      (a.candidateKey < b.candidateKey ? -1 : a.candidateKey > b.candidateKey ? 1 : 0),
  )

  let rank = 0
  return scored.map((entry, i) => {
    if (i === 0 || compare(scored[i - 1]!, entry) !== 0) rank = i + 1
    return { ...entry, rank }
  })
}

export function shortlist<T extends { score: number; rank: number }>(
  ranked: T[],
  opts: { topN?: number; cutoffScore?: number },
): T[] {
  return ranked.filter(
    (r) =>
      (opts.topN === undefined || r.rank <= opts.topN) &&
      (opts.cutoffScore === undefined || r.score >= opts.cutoffScore),
  )
}
