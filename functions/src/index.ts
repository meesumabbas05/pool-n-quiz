import './lib/options.js' // must run before any function is defined
import { onRequest } from 'firebase-functions/v2/https'

export const health = onRequest((_req, res) => {
  res.json({ ok: true })
})

export { ensureAdmin } from './admin.js'
export { addQuizAdmin, removeQuizAdmin } from './co-admins.js'
export { createQuiz, updateQuiz, duplicateQuiz, archiveQuiz } from './quizzes.js'
export { importQuestions, undoImportBatch, saveQuestion, setQuestionActive } from './questions.js'
export { saveWindow, deleteWindow, setManualState } from './windows.js'
export { getQuizPublic } from './public.js'
export { startAttempt } from './start-attempt.js'
export { expireOverdueAttempts } from './lib/expiry.js'
export { getCurrentQuestion, saveAnswer, submitAttempt, logTabEvent } from './attempts.js'
export { expireAttempts } from './schedule.js'
export { gradeQuiz } from './grading.js'
export { decidePending, grantExtraAttempt, voidAttempt, setDisqualified } from './control.js'
export { dailyFirestoreExport } from './backup.js'
