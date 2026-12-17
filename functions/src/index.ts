import { onRequest } from 'firebase-functions/v2/https'
import { REGION } from './lib/firebase.js'

export const health = onRequest({ region: REGION }, (_req, res) => {
  res.json({ ok: true })
})

export { ensureAdmin } from './admin.js'
export { createQuiz, updateQuiz, duplicateQuiz, archiveQuiz } from './quizzes.js'
