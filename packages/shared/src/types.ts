// Domain types mirroring docs/requirements.md "Data model", with the PLAN
// decisions applied. All timestamps are epoch milliseconds (numbers) so that
// this package stays free of Firebase types.

import type { AgeLimit } from './dob.js'

export type Lang = 'ur' | 'en' | 'ro'

export type Category = { id: string; name: string; count: number }

export type NegativeMarking = { enabled: boolean; penalty: number }

/** Manual open/close override. `until` and `setAt` are epoch ms or null. */
export type ManualState = {
  state: 'open' | 'closed' | null
  until: number | null
  setAt: number | null
}

export type QuizWindow = { id: string; label?: string; startAt: number; endAt: number }

export type QuizRules = {
  newNameOnSamePhone: 'auto' | 'approval'
  autoNamesPerPhone: number
  defaultCountryCode: string
}

export type QuizDisplay = {
  shuffleOptions: boolean
  /** 0 = off */
  autoSubmitAfterSwitches: number
  tabWarningText: Partial<Record<Lang, string>>
}

export type QuizConfig = {
  title: string
  slug: string
  durationSec: number
  questionsPerAttempt: number
  categories: Category[]
  languages: Lang[]
  marksPerQuestion: number
  negativeMarking: NegativeMarking
  rules: QuizRules
  display: QuizDisplay
  /** Stage I: min/max age measured on a date. Missing or null = no limits. */
  ageLimit?: AgeLimit | null
}

/** A stored quiz: config plus ownership, manual state and bookkeeping. */
export type Quiz = QuizConfig & {
  ownerUid: string
  manualState: ManualState
  /** Set when the first attempt starts; freezes scoring/count fields. */
  lockedAt: number | null
  createdAt: number
  updatedAt: number
}

export type Question = {
  id: string
  externalId?: string
  categoryId: string
  text: Partial<Record<Lang, string>>
  /** Options per language, canonical order. correctIndex points to the same option in every language. */
  options: Partial<Record<Lang, string[]>>
  correctIndex: number
  imageUrl?: string
  active: boolean
  importBatchId?: string
}

export type Disqualification = { reason: string; by: string; at: number }

export type Candidate = {
  candidateKey: string
  phoneNorm: string
  nameNorm: string
  fatherNorm: string
  name: string
  fatherName: string
  backupPhone?: string
  email?: string
  /** Latest date of birth typed (YYYY-MM-DD); recorded only, not part of the key. */
  dob?: string
  extraAttemptsGranted: number
  countingAttemptId?: string
  disqualified?: Disqualification
}

/** phones/{phoneNorm}. seenCounts maps questionId to times served (PLAN Decision 2). */
export type Phone = {
  phoneNorm: string
  candidateKeys: string[]
  seenCounts: Record<string, number>
}

/**
 * pending: waiting for the creator's approval (no questions, no timer).
 * approved: creator approved it; it starts fresh when the candidate comes back.
 */
export type AttemptStatus =
  'pending' | 'approved' | 'in_progress' | 'submitted' | 'timed_out' | 'void'

export type AnswerResult = 'correct' | 'wrong' | 'unanswered'

export type Answer = {
  /** Index into the question's canonical option order, or null if skipped. */
  selectedIndex: number | null
  result?: AnswerResult
  answeredAt?: number
}

export type TabEvent = { leftAt: number; returnedAt: number | null; awayMs: number }

export type Attempt = {
  id: string
  candidateKey: string
  phoneNorm: string
  windowId: string | null
  language: Lang
  status: AttemptStatus
  /** Date of birth snapshot (YYYY-MM-DD); absent on attempts from before Stage I. */
  dob?: string
  /** XXXX-XXXX; absent on attempts from before Stage I. */
  submissionId?: string
  startedAt: number | null
  deadlineAt: number | null
  submittedAt: number | null
  questionIds: string[]
  /** questionId -> display order as indexes into the canonical options. */
  optionOrder: Record<string, number[]>
  currentIndex: number
  answers: Record<string, Answer>
  correctCount: number
  wrongCount: number
  unansweredCount: number
  timeTakenSec: number
  tabEvents: TabEvent[]
  tabSwitchCount: number
  tabAwayMs: number
  isRedo: boolean
  redoRequestId?: string
  flags: string[]
  disqualified?: Disqualification
}
