// Stage F §F1: grading a quiz's finished attempts against the current answer key.
import { FieldPath, FieldValue, type DocumentSnapshot } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { writeAudit } from './lib/audit.js'
import { dataObject, requireAuth } from './lib/errors.js'
import { expireQuizAttempts } from './lib/expiry.js'
import { db } from './lib/firebase.js'
import { planGrade } from './lib/grade-doc.js'
import { loadAdminQuiz, requireQuizId, verifiedOf } from './lib/quiz-access.js'

/** Attempts read per page; one page is written as one batch (Firestore allows 500 writes). */
const PAGE = 500

/**
 * The quiz's current answer key: questionId -> correctIndex, read once. A question whose
 * stored correctIndex is not a whole number cannot be graded and counts as missing.
 */
async function loadAnswerKey(quizId: string): Promise<Map<string, number>> {
  const snap = await db().collection(`quizzes/${quizId}/questions`).select('correctIndex').get()
  const key = new Map<string, number>()
  for (const d of snap.docs) {
    const c = d.get('correctIndex')
    if (typeof c === 'number' && Number.isInteger(c)) key.set(d.id, c)
  }
  return key
}

export const gradeQuiz = onCall({ timeoutSeconds: 540, memory: '512MiB' }, async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const { data: quiz } = await loadAdminQuiz(quizId, uid, verifiedOf(request))
  const firestore = db()

  const duration = typeof quiz.durationSec === 'number' ? quiz.durationSec : 0
  await expireQuizAttempts(quizId, duration, Date.now())

  const key = await loadAnswerKey(quizId)
  const missing = new Set<string>()
  let graded = 0
  let last: DocumentSnapshot | undefined
  for (;;) {
    let q = firestore
      .collection(`quizzes/${quizId}/attempts`)
      .where('status', 'in', ['submitted', 'timed_out'])
      .orderBy(FieldPath.documentId())
      .limit(PAGE)
    if (last) q = q.startAfter(last)
    const page = await q.get()
    const batch = firestore.batch()
    let writes = 0
    for (const d of page.docs) {
      const plan = planGrade(d.data(), key)
      for (const id of plan.missing) missing.add(id)
      graded++
      // Unchanged attempts are not rewritten, so a repeated run costs reads only.
      if (plan.unchanged) continue
      batch.update(d.ref, { ...plan.patch, gradedAt: FieldValue.serverTimestamp() })
      writes++
    }
    if (writes > 0) await batch.commit()
    if (page.size < PAGE) break
    last = page.docs[page.size - 1]
  }

  // Committed last, so a logged grading run means every page was written.
  await writeAudit(firestore, {
    quizId,
    actorUid: uid,
    action: 'quiz_graded',
    before: null,
    after: { graded },
  })
  return { graded, missingQuestionIds: [...missing] }
})
