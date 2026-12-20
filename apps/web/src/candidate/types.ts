import type { Lang } from '@quiz/shared'

export type { Lang }

export type QuizPublic = {
  quizId: string
  title: string
  languages: Lang[]
  open: boolean
  windowLabel: string | null
  durationSec: number
  questionsPerAttempt: number
  tabWarningText: Partial<Record<Lang, string>>
}

export type QuestionView = { id: string; text: string; options: string[]; image: string | null }

export type Credentials = { attemptId: string; attemptToken: string }

export type Identity = {
  name: string
  fatherName: string
  phone: string
  backupPhone: string
  email: string
  /** Date of birth as three select values: day '1'-'31', month '1'-'12', year; '' = not chosen. */
  dobDay: string
  dobMonth: string
  dobYear: string
}

export const EMPTY_IDENTITY: Identity = {
  name: '',
  fatherName: '',
  phone: '',
  backupPhone: '',
  email: '',
  dobDay: '',
  dobMonth: '',
  dobYear: '',
}

/** What startAttempt / getCurrentQuestion return while an attempt is running. */
export type Progress = {
  deadlineAt: number
  serverNow: number
  questionCount: number
  questionIndex: number
  /** null together with questionIndex === questionCount: every question is answered. */
  question: QuestionView | null
}

export type StartRequest = {
  slug: string
  language: Lang
  name: string
  fatherName: string
  phone: string
  /** 'YYYY-MM-DD' (Stage I); needed when the call creates an attempt from typed identity. */
  dob?: string
  backupPhone?: string
  email?: string
  attemptId?: string
  attemptToken?: string
}

/** null for an attempt created before Stage I. */
export type WithSubmissionId = { submissionId: string | null }

export type StartResult =
  | ({ status: 'started' | 'resumed' } & Credentials & Progress & Partial<WithSubmissionId>)
  | ({ status: 'pending' } & Credentials & Partial<WithSubmissionId>)

export type CurrentResult =
  | ({ status: 'in_progress' } & Progress)
  | ({ status: 'submitted' | 'timed_out' } & Partial<WithSubmissionId>)
  | { status: 'pending' | 'approved' }
  /** `rejectedPending`: the attempt was a pending one the admin rejected (Stage D §D9). */
  | { status: 'void'; rejectedPending: boolean }

export type SaveRequest = Credentials & { questionIndex: number; selectedIndex: number | null }

export type SaveResult =
  | {
      status: 'in_progress'
      questionIndex: number
      question: QuestionView
      deadlineAt: number
      serverNow: number
      questionCount: number
    }
  | { status: 'last_answered' }

/** The Stage D callables. Implementations throw ApiError (admin/api-error.ts). */
export interface CandidateApi {
  getQuizPublic(slug: string): Promise<QuizPublic>
  startAttempt(req: StartRequest): Promise<StartResult>
  getCurrentQuestion(c: Credentials): Promise<CurrentResult>
  saveAnswer(req: SaveRequest): Promise<SaveResult>
  submitAttempt(
    c: Credentials,
  ): Promise<{ status: 'submitted' | 'timed_out' } & Partial<WithSubmissionId>>
  logTabEvent(
    req: Credentials & { leftAt: number; returnedAt: number },
  ): Promise<{ tabSwitchCount: number; autoSubmitted: boolean; submissionId?: string | null }>
}
