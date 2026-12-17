import { httpsCallable } from 'firebase/functions'
import type { ColumnMapping, ParsedQuestion, QuizConfig } from '@quiz/shared'
import { toApiError } from './api-error.js'
import { functions } from './firebase.js'

async function call<I, O>(name: string, data: I): Promise<O> {
  try {
    return (await httpsCallable<I, O>(functions, name)(data)).data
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
  call<ImportQuestionsInput, ImportResult>('importQuestions', input)
export const undoImportBatch = (quizId: string, batchId: string) =>
  call<{ quizId: string; batchId: string }, { deleted: number; restored: number }>(
    'undoImportBatch',
    { quizId, batchId },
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
