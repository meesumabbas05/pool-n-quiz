// Loading and mapping of the data behind the results page (Stage F, F4): no Firebase, no DOM.
import type { AttemptStatus, Lang } from '@quiz/shared'
import type { ResultAttemptInput, ResultCandidateInput } from '@quiz/shared'

type Obj = Record<string, unknown>
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v)

function ms(v: unknown): number | null {
  const f = isObj(v) ? v.toMillis : undefined
  return typeof f === 'function' ? Number((v as { toMillis(): number }).toMillis()) : null
}
const num = (v: unknown, fallback = 0) =>
  typeof v === 'number' && Number.isFinite(v) ? v : fallback
const str = (v: unknown) => (typeof v === 'string' ? v : '')
const reasonOf = (v: unknown): string | null =>
  isObj(v) ? (typeof v.reason === 'string' ? v.reason : '') : null

const STATUSES: AttemptStatus[] = [
  'pending',
  'approved',
  'in_progress',
  'submitted',
  'timed_out',
  'void',
]

/** One attempt document, flattened for the results page (no answers: the drawer reads those on demand). */
export type AttemptRecord = {
  attemptId: string
  candidateKey: string
  phoneNorm: string
  status: AttemptStatus
  language: Lang
  windowId: string | null
  isRedo: boolean
  flags: string[]
  createdAt: number
  startedAt: number | null
  /** Submit or time-out moment, null before that. */
  finishedAt: number | null
  gradedAt: number | null
  timeTakenSec: number
  correctCount: number
  wrongCount: number
  unansweredCount: number
  tabSwitchCount: number
  tabAwayMs: number
  attemptDisqualifiedReason: string | null
  voidReason: string | null
  rejectedPending: boolean
  voidedAt: number | null
  /** When a pending attempt was approved or rejected. */
  decidedAt: number | null
  /** Date of birth typed at the start (YYYY-MM-DD); null for attempts from before Stage I. */
  dob: string | null
  /** XXXX-XXXX; null for attempts from before Stage I. */
  submissionId: string | null
}

export function toAttemptRecord(attemptId: string, d: Obj): AttemptRecord {
  const lang = d.language === 'ur' || d.language === 'ro' ? d.language : 'en'
  return {
    attemptId,
    candidateKey: str(d.candidateKey),
    phoneNorm: str(d.phoneNorm),
    // An unreadable status is treated as void so it can never rank or be approved by mistake.
    status: STATUSES.includes(d.status as AttemptStatus) ? (d.status as AttemptStatus) : 'void',
    language: lang,
    windowId: typeof d.windowId === 'string' ? d.windowId : null,
    isRedo: d.isRedo === true,
    flags: Array.isArray(d.flags) ? d.flags.filter((f): f is string => typeof f === 'string') : [],
    createdAt: ms(d.createdAt) ?? 0,
    startedAt: ms(d.startedAt),
    finishedAt: ms(d.submittedAt),
    gradedAt: ms(d.gradedAt),
    timeTakenSec: num(d.timeTakenSec),
    correctCount: num(d.correctCount),
    wrongCount: num(d.wrongCount),
    unansweredCount: num(d.unansweredCount),
    tabSwitchCount: num(d.tabSwitchCount),
    tabAwayMs: num(d.tabAwayMs),
    attemptDisqualifiedReason: reasonOf(d.disqualified),
    voidReason: typeof d.voidReason === 'string' ? d.voidReason : null,
    rejectedPending: d.rejectedPending === true,
    voidedAt: ms(d.voidedAt),
    decidedAt: ms(d.decidedAt),
    dob: typeof d.dob === 'string' && d.dob !== '' ? d.dob : null,
    submissionId:
      typeof d.submissionId === 'string' && d.submissionId !== '' ? d.submissionId : null,
  }
}

export type CandidateRecord = {
  candidateKey: string
  name: string
  fatherName: string
  phoneNorm: string
  extraAttemptsGranted: number
  disqualifiedReason: string | null
}

export function toCandidateRecord(candidateKey: string, d: Obj): CandidateRecord {
  return {
    candidateKey,
    name: str(d.name),
    fatherName: str(d.fatherName),
    phoneNorm: str(d.phoneNorm),
    extraAttemptsGranted: num(d.extraAttemptsGranted),
    disqualifiedReason: reasonOf(d.disqualified),
  }
}

export const isFinished = (a: { status: AttemptStatus }) =>
  a.status === 'submitted' || a.status === 'timed_out'

/** The input of `buildResultRows` (finished attempts only). */
export function toResultInputs(records: AttemptRecord[]): ResultAttemptInput[] {
  return records.filter(isFinished).map((a) => ({
    attemptId: a.attemptId,
    candidateKey: a.candidateKey,
    status: a.status,
    finishedAt: a.finishedAt,
    correctCount: a.correctCount,
    wrongCount: a.wrongCount,
    unansweredCount: a.unansweredCount,
    timeTakenSec: a.timeTakenSec,
    attemptDisqualified: a.attemptDisqualifiedReason !== null,
    candidateDisqualified: false,
    language: a.language,
    windowId: a.windowId,
    tabSwitchCount: a.tabSwitchCount,
    tabAwayMs: a.tabAwayMs,
    flags: a.flags,
    isRedo: a.isRedo,
    attemptDisqualifiedReason: a.attemptDisqualifiedReason,
    gradedAt: a.gradedAt,
    dob: a.dob,
    submissionId: a.submissionId,
  }))
}

export function toCandidateInputs(
  candidates: Record<string, CandidateRecord>,
): Record<string, ResultCandidateInput> {
  return Object.fromEntries(
    Object.entries(candidates).map(([k, c]) => [
      k,
      {
        name: c.name,
        fatherName: c.fatherName,
        phoneNorm: c.phoneNorm,
        disqualifiedReason: c.disqualifiedReason,
      },
    ]),
  )
}

export type PendingItem = {
  attemptId: string
  candidateKey: string
  name: string
  fatherName: string
  phoneNorm: string
  language: Lang
  createdAt: number
  /** Other names already known on the same phone, "Name (Father)". */
  othersOnPhone: string[]
}

/** The "Pending names" queue (FR-17): pending attempts, oldest first. */
export function pendingQueue(
  records: AttemptRecord[],
  candidates: Record<string, CandidateRecord>,
): PendingItem[] {
  const all = Object.values(candidates)
  return records
    .filter((a) => a.status === 'pending')
    .sort((a, b) => a.createdAt - b.createdAt || (a.attemptId < b.attemptId ? -1 : 1))
    .map((a) => {
      const c = candidates[a.candidateKey]
      const phone = c?.phoneNorm || a.phoneNorm
      return {
        attemptId: a.attemptId,
        candidateKey: a.candidateKey,
        name: c?.name || '(unknown)',
        fatherName: c?.fatherName ?? '',
        phoneNorm: phone,
        language: a.language,
        createdAt: a.createdAt,
        othersOnPhone:
          phone === ''
            ? []
            : all
                .filter((o) => o.phoneNorm === phone && o.candidateKey !== a.candidateKey)
                .map((o) => `${o.name} (${o.fatherName})`)
                .sort(),
      }
    })
}

/**
 * The attempt that would count again if `attemptId` were voided (FR-22: the latest other
 * finished attempt of the candidate), or null when it is not the counting attempt or there
 * is no other finished one.
 */
export function fallbackAfterVoid(
  records: AttemptRecord[],
  attemptId: string,
): AttemptRecord | null {
  const target = records.find((a) => a.attemptId === attemptId)
  if (!target || !isFinished(target)) return null
  const mine = records.filter((a) => a.candidateKey === target.candidateKey && isFinished(a))
  const later = (a: AttemptRecord, b: AttemptRecord) =>
    (a.finishedAt ?? -Infinity) - (b.finishedAt ?? -Infinity) ||
    (a.attemptId < b.attemptId ? -1 : a.attemptId > b.attemptId ? 1 : 0)
  const sorted = [...mine].sort(later)
  if (sorted[sorted.length - 1]!.attemptId !== attemptId) return null
  return sorted.length >= 2 ? sorted[sorted.length - 2]! : null
}

/**
 * Reads a whole collection page by page (ordered by document id), so a quiz with thousands of
 * attempts never needs one huge read. `onProgress` gets the running total.
 */
export async function loadAllPages<T>(
  fetchPage: (afterId: string | null, limit: number) => Promise<{ id: string; data: T }[]>,
  pageSize = 500,
  onProgress?: (loaded: number) => void,
): Promise<{ id: string; data: T }[]> {
  const out: { id: string; data: T }[] = []
  let after: string | null = null
  for (;;) {
    const page = await fetchPage(after, pageSize)
    out.push(...page)
    onProgress?.(out.length)
    if (page.length < pageSize) return out
    after = page[page.length - 1]!.id
  }
}

/** Where a disqualification sits: on the attempt, on the candidate, or both (each can be undone separately). */
export function dqLevels(
  attempt: Pick<AttemptRecord, 'attemptDisqualifiedReason'> | undefined,
  candidate: Pick<CandidateRecord, 'disqualifiedReason'> | undefined,
): { attempt: string | null; candidate: string | null } {
  return {
    attempt: attempt?.attemptDisqualifiedReason ?? null,
    candidate: candidate?.disqualifiedReason ?? null,
  }
}

export type ActiveItem = {
  attemptId: string
  candidateKey: string
  name: string
  fatherName: string
  phoneNorm: string
  status: 'in_progress' | 'approved'
  /** Start time of a running attempt, else when it was created. */
  since: number
}

/**
 * Attempts that are running or approved-but-not-started. A running attempt on a lost device
 * locks the candidate out (`attempt_in_progress_elsewhere`), so the admin must be able to void it.
 */
export function activeAttempts(
  records: AttemptRecord[],
  candidates: Record<string, CandidateRecord>,
): ActiveItem[] {
  return records
    .filter(
      (a): a is AttemptRecord & { status: 'in_progress' | 'approved' } =>
        a.status === 'in_progress' || a.status === 'approved',
    )
    .map((a) => {
      const c = candidates[a.candidateKey]
      return {
        attemptId: a.attemptId,
        candidateKey: a.candidateKey,
        name: c?.name || '(unknown)',
        fatherName: c?.fatherName ?? '',
        phoneNorm: c?.phoneNorm || a.phoneNorm,
        status: a.status,
        since: a.startedAt ?? a.createdAt,
      }
    })
    .sort((a, b) => a.since - b.since || (a.attemptId < b.attemptId ? -1 : 1))
}

export type VoidedItem = {
  candidateKey: string
  attemptId: string
  name: string
  fatherName: string
  phoneNorm: string
  /** When the attempt was voided, or the pending request rejected. */
  at: number
  reason: string
  rejected: boolean
}

/** When a used attempt was used; mirrors the order the start callable uses (`usedAt`). */
const usedMoment = (a: AttemptRecord) =>
  a.finishedAt ?? a.voidedAt ?? a.startedAt ?? a.decidedAt ?? a.createdAt

/**
 * Candidates who cannot start again: they have no finished non-void attempt (D11.5), their most
 * recent used attempt is void (a rejected pending
 * one included), they have no open attempt, and no extra attempt is left (used attempts are at
 * least 1 + extraAttemptsGranted). Most recent first. These are the rows of "Voided or rejected".
 */
export function voidedCandidates(
  records: AttemptRecord[],
  candidates: Record<string, CandidateRecord>,
): VoidedItem[] {
  const byKey = new Map<string, AttemptRecord[]>()
  for (const r of records) byKey.set(r.candidateKey, [...(byKey.get(r.candidateKey) ?? []), r])
  const out: VoidedItem[] = []
  for (const [key, list] of byKey) {
    if (
      list.some(
        (a) => a.status === 'pending' || a.status === 'approved' || a.status === 'in_progress',
      )
    )
      continue
    const used = list.filter((a) => a.status === 'void' || isFinished(a))
    const extra = candidates[key]?.extraAttemptsGranted ?? 0
    if (used.length === 0 || used.length < 1 + extra) continue
    const last = used.reduce((m, a) => {
      const d = usedMoment(a) - usedMoment(m)
      return d > 0 || (d === 0 && a.attemptId > m.attemptId) ? a : m
    })
    if (last.status !== 'void') continue
    // D11.5: any finished non-void attempt wins, so the candidate is not stuck behind a void.
    if (list.some(isFinished)) continue
    const c = candidates[key]
    out.push({
      candidateKey: key,
      attemptId: last.attemptId,
      name: c?.name || '(unknown)',
      fatherName: c?.fatherName ?? '',
      phoneNorm: c?.phoneNorm || last.phoneNorm,
      at: usedMoment(last),
      reason: last.voidReason ?? '',
      rejected: last.rejectedPending,
    })
  }
  return out.sort((a, b) => b.at - a.at || (a.attemptId < b.attemptId ? -1 : 1))
}
