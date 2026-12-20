// Result rows, filtering, grouping and CSV export for the results page (Stage F, F3).
import { quote } from './csv.js'
import { ageCheck, ageOn, normalizeSubmissionId, type AgeCheck, type AgeLimit } from './dob.js'
import {
  computeScore,
  rankAttempts,
  selectCountingAttempts,
  type AttemptSummary,
  type ScoreSettings,
} from './grading.js'
import type { Lang } from './types.js'

export type ResultRow = {
  attemptId: string
  candidateKey: string
  name: string
  fatherName: string
  phoneNorm: string
  language: Lang
  windowId: string | null
  status: 'submitted' | 'timed_out'
  correctCount: number
  wrongCount: number
  unansweredCount: number
  timeTakenSec: number
  tabSwitchCount: number
  tabAwayMs: number
  flags: string[]
  isRedo: boolean
  /** Attempt-level reason, else candidate-level, else null. */
  disqualifiedReason: string | null
  score: number
  /** null when disqualified. */
  rank: number | null
  submissionId: string | null
  dob: string | null
  /** Age on the quiz's "as of" date; null when the DoB or the date is unknown. */
  age: number | null
  /** null when the quiz has no active age limit. Never affects flags or rank. */
  ageCheck: AgeCheck | null
}

export type ResultAttemptInput = AttemptSummary & {
  language: Lang
  windowId: string | null
  tabSwitchCount: number
  tabAwayMs: number
  flags: string[]
  isRedo: boolean
  attemptDisqualifiedReason: string | null
  /** Epoch ms of the last grading, null when not graded yet (F5.2). */
  gradedAt: number | null
  dob: string | null
  submissionId: string | null
}

export type ResultCandidateInput = {
  name: string
  fatherName: string
  phoneNorm: string
  disqualifiedReason: string | null
}

const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)

/**
 * One row per candidate (their latest finished attempt, FR-22): ranked rows in rank order,
 * then disqualified rows (rank null) by score descending, then candidateKey. A reason
 * counts as a disqualification even if the boolean flag was not set, and the other way round.
 */
export function buildResultRows(input: {
  attempts: ResultAttemptInput[]
  candidates: Record<string, ResultCandidateInput>
  settings: ScoreSettings
  ageLimit?: AgeLimit | null
}): ResultRow[] {
  const { candidates, settings } = input
  const ageLimit = input.ageLimit ?? null
  const summaries = input.attempts.map((a) => ({
    ...a,
    attemptDisqualified: a.attemptDisqualified || a.attemptDisqualifiedReason !== null,
    candidateDisqualified:
      a.candidateDisqualified || (candidates[a.candidateKey]?.disqualifiedReason ?? null) !== null,
  }))
  const byAttempt = new Map(summaries.map((a) => [a.attemptId, a]))
  // The latest finished attempt per candidate counts whether or not it is graded (FR-22);
  // an ungraded one is kept out of the ranking so it cannot shift anyone else's rank.
  const counting = selectCountingAttempts(summaries)
  const isUngraded = (a: AttemptSummary) => byAttempt.get(a.attemptId)!.gradedAt === null
  const ranked = rankAttempts(
    counting.filter((a) => !isUngraded(a)),
    settings,
  )
  const rankedIds = new Set(ranked.map((r) => r.attemptId))

  const toRow = (s: AttemptSummary, rank: number | null): ResultRow => {
    const a = byAttempt.get(s.attemptId)!
    const c = candidates[a.candidateKey]
    const dob = a.dob ?? null
    return {
      attemptId: a.attemptId,
      candidateKey: a.candidateKey,
      name: c?.name ?? '',
      fatherName: c?.fatherName ?? '',
      phoneNorm: c?.phoneNorm ?? '',
      language: a.language,
      windowId: a.windowId,
      status: a.status === 'timed_out' ? 'timed_out' : 'submitted',
      correctCount: a.correctCount,
      wrongCount: a.wrongCount,
      unansweredCount: a.unansweredCount,
      timeTakenSec: a.timeTakenSec,
      tabSwitchCount: a.tabSwitchCount,
      tabAwayMs: a.tabAwayMs,
      flags: a.gradedAt === null ? [...a.flags, 'not_graded'] : a.flags,
      isRedo: a.isRedo,
      disqualifiedReason: a.attemptDisqualifiedReason ?? c?.disqualifiedReason ?? null,
      score: computeScore(a, settings),
      rank,
      submissionId: a.submissionId ?? null,
      dob,
      age: dob !== null && ageLimit?.asOf ? ageOn(dob, ageLimit.asOf) : null,
      ageCheck: ageCheck(dob, ageLimit),
    }
  }

  const rankedRows = ranked.map((r) => toRow(r, r.rank))
  const rest = counting.filter((a) => !rankedIds.has(a.attemptId))
  const byScore = (a: ResultRow, b: ResultRow) =>
    b.score - a.score || byKey(a.candidateKey, b.candidateKey)
  const isDq = (a: AttemptSummary) => a.attemptDisqualified || a.candidateDisqualified
  const ungradedRows = rest
    .filter((a) => !isDq(a))
    .map((a) => toRow(a, null))
    .sort(byScore)
  const disqualifiedRows = rest
    .filter(isDq)
    .map((a) => toRow(a, null))
    .sort(byScore)
  return [...rankedRows, ...ungradedRows, ...disqualifiedRows]
}

export type ResultFilters = {
  /** null = attempts started without a window (manual open). */
  windowId?: string | null
  language?: Lang
  flagged?: boolean
  redo?: boolean
  /** Default 'exclude'. */
  disqualified?: 'exclude' | 'include' | 'only'
  minTabSwitches?: number
  minAwaySec?: number
  /** out_of_range = too_young or too_old; rows without an active limit match no value. */
  ageCheck?: 'out_of_range' | 'ok' | 'no_dob'
  /** Normalised with normalizeSubmissionId; input that does not normalise matches nothing. */
  submissionId?: string
}

/** Rows for which every given filter holds. Order is kept and ranks are not recomputed. */
export function filterResults(rows: ResultRow[], filters: ResultFilters): ResultRow[] {
  const dq = filters.disqualified ?? 'exclude'
  const submissionKey =
    filters.submissionId === undefined ? null : normalizeSubmissionId(filters.submissionId)
  return rows.filter((r) => {
    // An ungraded row also has no rank, but it is not a disqualification.
    const isDq =
      r.rank === null && (r.disqualifiedReason !== null || !r.flags.includes('not_graded'))
    if (dq === 'exclude' && isDq) return false
    if (dq === 'only' && !isDq) return false
    if (filters.windowId !== undefined && r.windowId !== filters.windowId) return false
    if (filters.language !== undefined && r.language !== filters.language) return false
    if (filters.flagged !== undefined && r.flags.length > 0 !== filters.flagged) return false
    if (filters.redo !== undefined && r.isRedo !== filters.redo) return false
    if (filters.minTabSwitches !== undefined && r.tabSwitchCount < filters.minTabSwitches) {
      return false
    }
    if (filters.minAwaySec !== undefined && r.tabAwayMs / 1000 < filters.minAwaySec) return false
    if (filters.ageCheck !== undefined) {
      const c = r.ageCheck
      if (c === null) return false
      if (
        filters.ageCheck === 'out_of_range'
          ? c !== 'too_young' && c !== 'too_old'
          : c !== filters.ageCheck
      ) {
        return false
      }
    }
    if (filters.submissionId !== undefined) {
      if (submissionKey === null || r.submissionId !== submissionKey) return false
    }
    return true
  })
}

/** FR-40: phones with two or more rows (rows without a phone are ignored), ordered by phone; rows keep their input order. */
export function groupByPhone(rows: ResultRow[]): { phoneNorm: string; rows: ResultRow[] }[] {
  const groups = new Map<string, ResultRow[]>()
  for (const r of rows) {
    if (r.phoneNorm === '') continue
    const g = groups.get(r.phoneNorm)
    if (g) g.push(r)
    else groups.set(r.phoneNorm, [r])
  }
  return [...groups.entries()]
    .filter(([, g]) => g.length >= 2)
    .sort(([a], [b]) => byKey(a, b))
    .map(([phoneNorm, g]) => ({ phoneNorm, rows: g }))
}

export const RESULT_COLUMNS = [
  'rank',
  'name',
  'father_name',
  'phone',
  'language',
  'window',
  'score',
  'correct',
  'wrong',
  'unanswered',
  'time_taken_sec',
  'tab_switches',
  'tab_away_sec',
  'flags',
  'redo',
  'disqualified_reason',
  'submission_id',
  'dob',
  'age',
  'age_check',
] as const

/** Text that a spreadsheet would read as a formula (also tab / CR, per OWASP) gets a leading `'`. */
function safeText(text: string): string {
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text
}

/**
 * Results as CSV for Excel: UTF-8 BOM, CRLF between rows (none after the last), RFC 4180
 * quoting. Free-text cells (names, window, flags, reason) are protected against formula
 * injection; numeric cells are written as numbers. `windowLabels` maps window id to label.
 */
export function resultsCsv(rows: ResultRow[], windowLabels: Record<string, string>): string {
  const lines: string[] = [RESULT_COLUMNS.join(',')]
  for (const r of rows) {
    const label =
      r.windowId === null
        ? ''
        : Object.hasOwn(windowLabels, r.windowId)
          ? windowLabels[r.windowId]!
          : r.windowId
    const cells = [
      r.rank === null ? '' : String(r.rank),
      safeText(r.name),
      safeText(r.fatherName),
      safeText(r.phoneNorm),
      r.language,
      safeText(label),
      String(r.score),
      String(r.correctCount),
      String(r.wrongCount),
      String(r.unansweredCount),
      String(r.timeTakenSec),
      String(r.tabSwitchCount),
      String(Math.round(r.tabAwayMs / 1000)),
      safeText(r.flags.join('; ')),
      r.isRedo ? 'yes' : 'no',
      safeText(r.disqualifiedReason ?? ''),
      safeText(r.submissionId ?? ''),
      safeText(r.dob ?? ''),
      r.age === null ? '' : String(r.age),
      r.ageCheck ?? '',
    ]
    lines.push(cells.map(quote).join(','))
  }
  return '﻿' + lines.join('\r\n')
}
