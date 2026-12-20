// Filter controls, shortlist and window choices of the results page (Stage F, F4).
import {
  normalizeSubmissionId,
  shortlist,
  type AgeCheck,
  type AgeLimit,
  type Lang,
  type ResultFilters,
  type ResultRow,
} from '@quiz/shared'
import type { AttemptRecord, CandidateRecord } from './results-data.js'

export type FilterState = {
  /** '' = any, '__none__' = attempts started without a window, else a window id. */
  window: string
  language: '' | Lang
  flagged: '' | 'yes' | 'no'
  redo: '' | 'yes' | 'no'
  disqualified: 'exclude' | 'include' | 'only'
  minTabSwitches: string
  minAwaySec: string
  /** Age check filter (only offered when the quiz has an active age limit). */
  age: '' | 'out_of_range' | 'ok' | 'no_dob'
  /** What the admin typed in "Find by submission ID". */
  submissionId: string
}

/** True when the quiz checks ages (an age and the date it is measured on); only then is the Age filter offered. */
export function hasActiveAgeLimit(limit: AgeLimit | null | undefined): boolean {
  return !!limit && limit.asOf !== null && (limit.minAge !== null || limit.maxAge !== null)
}

/** The badge text for an age check; nothing for `ok` or no active limit. */
export function ageBadge(check: AgeCheck | null): string | null {
  switch (check) {
    case 'too_young':
      return 'Too young'
    case 'too_old':
      return 'Too old'
    case 'no_dob':
      return 'No DoB'
    default:
      return null
  }
}

export const NO_WINDOW = '__none__'

export const emptyFilterState = (): FilterState => ({
  window: '',
  language: '',
  flagged: '',
  redo: '',
  disqualified: 'exclude',
  minTabSwitches: '',
  minAwaySec: '',
  age: '',
  submissionId: '',
})

function nonNegative(text: string): number | undefined {
  const t = text.trim()
  if (!/^\d+(\.\d+)?$/.test(t)) return undefined
  return Number(t)
}

export function toFilters(s: FilterState): ResultFilters {
  const f: ResultFilters = { disqualified: s.disqualified }
  if (s.window !== '') f.windowId = s.window === NO_WINDOW ? null : s.window
  if (s.language !== '') f.language = s.language
  if (s.flagged !== '') f.flagged = s.flagged === 'yes'
  if (s.redo !== '') f.redo = s.redo === 'yes'
  const sw = nonNegative(s.minTabSwitches)
  if (sw !== undefined) f.minTabSwitches = sw
  const away = nonNegative(s.minAwaySec)
  if (away !== undefined) f.minAwaySec = away
  if (s.age !== '') f.ageCheck = s.age
  // Typed text is passed on as is: shared's filter normalises it, and text that is not a
  // submission ID matches nothing.
  if (s.submissionId.trim() !== '') f.submissionId = s.submissionId
  return f
}

export type ShortlistOpts = { topN?: number; cutoffScore?: number }

/** Reads the two shortlist boxes. `opts: null` means no shortlist. */
export function parseShortlist(
  topN: string,
  cutoff: string,
): { ok: true; opts: ShortlistOpts | null } | { ok: false; field: 'topN' | 'cutoff' } {
  const opts: ShortlistOpts = {}
  if (topN.trim() !== '') {
    if (!/^\d+$/.test(topN.trim())) return { ok: false, field: 'topN' }
    opts.topN = Number(topN.trim())
  }
  if (cutoff.trim() !== '') {
    const n = Number(cutoff.trim())
    if (!Number.isFinite(n)) return { ok: false, field: 'cutoff' }
    opts.cutoffScore = n
  }
  return { ok: true, opts: Object.keys(opts).length === 0 ? null : opts }
}

/**
 * The shortlist of a view: ranked rows only (an ungraded or disqualified row has no rank and
 * is never shortlisted), cut by `shortlist`. Ranks are the overall ranks.
 */
export function shortlistRows(rows: ResultRow[], opts: ShortlistOpts): ResultRow[] {
  const ranked = rows.filter((r): r is ResultRow & { rank: number } => r.rank !== null)
  return shortlist(ranked, opts)
}

/** Choices for the window filter: saved windows, ids only seen on attempts, then "no window". */
export function windowChoices(
  labels: Record<string, string>,
  rows: ResultRow[],
): { value: string; label: string }[] {
  const out = Object.entries(labels).map(([value, label]) => ({ value, label: label || value }))
  const known = new Set(out.map((o) => o.value))
  for (const r of rows) {
    if (r.windowId !== null && !known.has(r.windowId)) {
      known.add(r.windowId)
      out.push({ value: r.windowId, label: r.windowId })
    }
  }
  out.push({ value: NO_WINDOW, label: 'No window (opened by hand)' })
  return out
}

/** One page of the table (0-based page number, clamped), so thousands of rows are never rendered at once. */
export function pageRows<T>(
  rows: T[],
  page: number,
  size: number,
): { rows: T[]; page: number; pages: number; total: number } {
  const pages = Math.max(1, Math.ceil(rows.length / size))
  const p = Math.min(Math.max(0, page), pages - 1)
  return { rows: rows.slice(p * size, (p + 1) * size), page: p, pages, total: rows.length }
}

/** The penalty box: a plain decimal from 0 to 1000 (the quiz settings' own limit). */
export function parsePenalty(text: string): { ok: true; penalty: number } | { ok: false } {
  const t = text.trim()
  if (!/^\d+(\.\d+)?$/.test(t)) return { ok: false }
  const n = Number(t)
  return n <= 1000 ? { ok: true, penalty: n } : { ok: false }
}

/** True while the search box holds a submission ID (in any spelling `normalizeSubmissionId` accepts). */
export function searchingById(s: Pick<FilterState, 'submissionId'>): boolean {
  return normalizeSubmissionId(s.submissionId) !== null
}

/**
 * The filters the page applies. An ID in the search box wins over every other control (window,
 * language, "disqualified", ...): the admin wants that one attempt, whatever its state. `toFilters`
 * itself keeps the shared semantics (the ID is just one more filter).
 */
export function effectiveFilters(s: FilterState): ResultFilters {
  return searchingById(s) ? { disqualified: 'include', submissionId: s.submissionId } : toFilters(s)
}

/** One attempt found by its submission ID, in any state. */
export type IdMatch = {
  attemptId: string
  candidateKey: string
  submissionId: string
  /** submitted, timed out, void, pending, approved or in progress, in words. */
  status: string
  /** The attempt or its candidate is disqualified. */
  disqualified: boolean
  createdAt: number
}

const STATUS_WORDS: Record<AttemptRecord['status'], string> = {
  submitted: 'Submitted',
  timed_out: 'Timed out',
  void: 'Void',
  pending: 'Pending approval',
  approved: 'Approved',
  in_progress: 'In progress',
}

/**
 * Every loaded attempt (not only the ranked rows) whose submission ID equals the typed one, oldest
 * first. `null` when the text is not a submission ID, so the page keeps its normal view.
 */
export function findBySubmissionId(
  records: AttemptRecord[],
  candidates: Record<string, CandidateRecord>,
  input: string,
): IdMatch[] | null {
  const key = normalizeSubmissionId(input)
  if (key === null) return null
  return records
    .filter((a) => a.submissionId === key)
    .sort((a, b) => a.createdAt - b.createdAt || (a.attemptId < b.attemptId ? -1 : 1))
    .map((a) => ({
      attemptId: a.attemptId,
      candidateKey: a.candidateKey,
      submissionId: key,
      status:
        a.status === 'void' && a.rejectedPending
          ? 'Void (pending name rejected)'
          : STATUS_WORDS[a.status],
      disqualified:
        a.attemptDisqualifiedReason !== null ||
        (candidates[a.candidateKey]?.disqualifiedReason ?? null) !== null,
      createdAt: a.createdAt,
    }))
}
