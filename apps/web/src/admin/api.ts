import { httpsCallable } from 'firebase/functions'
import {
  IMPORT_TIMEOUT_SECONDS,
  type ColumnMapping,
  type ParsedQuestion,
  type QuizConfig,
} from '@quiz/shared'
import { toApiError } from './api-error.js'
import { functions } from './firebase.js'

/** The callable client's own default is 70 s, shorter than the long-running import functions. */
const IMPORT_TIMEOUT_MS = IMPORT_TIMEOUT_SECONDS * 1000

async function call<I, O>(name: string, data: I, timeout?: number): Promise<O> {
  try {
    const options = timeout === undefined ? undefined : { timeout }
    return (await httpsCallable<I, O>(functions, name, options)(data)).data
  } catch (err) {
    throw toApiError(err)
  }
}

export const ensureAdmin = (name: string) =>
  call<{ name: string }, { uid: string }>('ensureAdmin', { name })
export const createQuiz = (config: QuizConfig) =>
  call<{ config: QuizConfig }, { quizId: string }>('createQuiz', { config })
export const updateQuiz = (quizId: string, config: QuizConfig) =>
  call<{ quizId: string; config: QuizConfig }, { ok: true }>('updateQuiz', { quizId, config })
export const duplicateQuiz = (quizId: string, slug: string, title?: string) =>
  call<{ quizId: string; slug: string; title?: string }, { quizId: string }>('duplicateQuiz', {
    quizId,
    slug,
    ...(title ? { title } : {}),
  })
export const archiveQuiz = (quizId: string, archived: boolean) =>
  call<{ quizId: string; archived: boolean }, { ok: true }>('archiveQuiz', { quizId, archived })

export type AddQuizAdminResult = { uid: string; email: string; created: boolean; verified: boolean }
export const addQuizAdmin = (quizId: string, email: string) =>
  call<{ quizId: string; email: string }, AddQuizAdminResult>('addQuizAdmin', { quizId, email })
export const removeQuizAdmin = (quizId: string, uid: string) =>
  call<{ quizId: string; uid: string }, { ok: true }>('removeQuizAdmin', { quizId, uid })

export type ImportQuestionsInput = {
  quizId: string
  fileName: string
  mapping: ColumnMapping
  rowsTotal: number
  problemCount: number
  onExisting: 'update' | 'skip'
  questions: ParsedQuestion[]
}
export type ImportResult = { batchId: string; created: number; updated: number; skipped: number }
export const importQuestions = (input: ImportQuestionsInput) =>
  call<ImportQuestionsInput, ImportResult>('importQuestions', input, IMPORT_TIMEOUT_MS)
export const undoImportBatch = (quizId: string, batchId: string) =>
  call<{ quizId: string; batchId: string }, { deleted: number; restored: number }>(
    'undoImportBatch',
    { quizId, batchId },
    IMPORT_TIMEOUT_MS,
  )
export type QuestionPayload = Omit<ParsedQuestion, 'sourceRow'> & { questionId?: string }
export const saveQuestion = (quizId: string, question: QuestionPayload) =>
  call<{ quizId: string; question: QuestionPayload }, { questionId: string }>('saveQuestion', {
    quizId,
    question,
  })
export const setQuestionActive = (quizId: string, questionId: string, active: boolean) =>
  call<{ quizId: string; questionId: string; active: boolean }, { ok: true }>('setQuestionActive', {
    quizId,
    questionId,
    active,
  })

export type WindowInput = { id?: string; label?: string; startAt: number; endAt: number }
export const saveWindow = (quizId: string, window: WindowInput) =>
  call<{ quizId: string; window: WindowInput }, { windowId: string }>('saveWindow', {
    quizId,
    window,
  })
export const deleteWindow = (quizId: string, windowId: string) =>
  call<{ quizId: string; windowId: string }, { ok: true }>('deleteWindow', { quizId, windowId })

export type ManualStateResult = {
  manualState: { state: 'open' | 'closed' | null; until: number | null; setAt: number | null }
}
/** `state: null` clears the manual switch; `closeAfterHours` only matters when opening. */
export const setManualState = (
  quizId: string,
  state: 'open' | 'closed' | null,
  closeAfterHours?: number,
) =>
  call<
    { quizId: string; state: 'open' | 'closed' | null; closeAfterHours?: number },
    ManualStateResult
  >('setManualState', {
    quizId,
    state,
    ...(closeAfterHours === undefined ? {} : { closeAfterHours }),
  })

/** Grading a big quiz can take minutes; the callable's own limit is 540 s, the client default 70 s. */
export const GRADE_TIMEOUT_MS = 540_000
export type GradeResult = { graded: number; missingQuestionIds: string[] }
export const gradeQuiz = (quizId: string) =>
  call<{ quizId: string }, GradeResult>('gradeQuiz', { quizId }, GRADE_TIMEOUT_MS)
export const decidePending = (
  quizId: string,
  attemptId: string,
  decision: 'approve' | 'reject',
  note?: string,
) =>
  call<
    { quizId: string; attemptId: string; decision: 'approve' | 'reject'; note?: string },
    { status: 'approved' | 'void' }
  >('decidePending', { quizId, attemptId, decision, ...(note ? { note } : {}) })
export const grantExtraAttempt = (quizId: string, candidateKey: string) =>
  call<{ quizId: string; candidateKey: string }, { extraAttemptsGranted: number }>(
    'grantExtraAttempt',
    { quizId, candidateKey },
  )
export const voidAttempt = (quizId: string, attemptId: string, reason: string) =>
  call<{ quizId: string; attemptId: string; reason: string }, { ok: true }>('voidAttempt', {
    quizId,
    attemptId,
    reason,
  })
export type DisqualifyTarget = { attemptId: string } | { candidateKey: string }
export const setDisqualified = (
  quizId: string,
  target: DisqualifyTarget,
  disqualified: boolean,
  reason?: string,
) =>
  call<
    { quizId: string; target: DisqualifyTarget; disqualified: boolean; reason?: string },
    { ok: true }
  >('setDisqualified', { quizId, target, disqualified, ...(reason ? { reason } : {}) })
