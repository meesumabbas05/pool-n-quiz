import { httpsCallable } from 'firebase/functions'
import type { QuizConfig } from '@quiz/shared'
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
