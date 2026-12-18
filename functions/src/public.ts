import { onCall } from 'firebase-functions/v2/https'
import { parseSlug } from './lib/candidate-input.js'
import { candidateRuntimeOptions } from './lib/candidate-options.js'
import { dataObject } from './lib/errors.js'
import { openStateOf } from './lib/open-state.js'
import { quizBySlug, quizNotFound } from './lib/quiz-lookup.js'

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** D2: what the entry page may know about a quiz. No questions, nothing about attempts. */
export const getQuizPublic = onCall(candidateRuntimeOptions(), async (request) => {
  const slug = parseSlug(dataObject(request).slug)
  if (slug === null) throw quizNotFound()
  const quiz = await quizBySlug(slug)
  if (!quiz) throw quizNotFound()
  const now = Date.now()
  const state = await openStateOf(quiz.quizId, quiz.data, now)
  const d = quiz.data
  return {
    quizId: quiz.quizId,
    title: d.title as string,
    languages: d.languages as string[],
    open: state.open,
    windowLabel: state.open ? (state.window?.label ?? null) : null,
    durationSec: d.durationSec as number,
    questionsPerAttempt: d.questionsPerAttempt as number,
    tabWarningText:
      isObj(d.display) && isObj(d.display.tabWarningText) ? d.display.tabWarningText : {},
  }
})
