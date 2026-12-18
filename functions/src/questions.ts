import { FieldValue } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { IMPORT_TIMEOUT_SECONDS, isValidQuestionId, QUESTION_LIMITS } from '@quiz/shared'
import { writeAudit, auditInTx } from './lib/audit.js'
import { dataObject, fail, requireAuth, validationFailed, type FieldError } from './lib/errors.js'
import { db } from './lib/firebase.js'
import { undoBatchWrites, writeImport } from './lib/import-batch.js'
import { loadAdminQuiz, adminQuiz, requireQuizId, verifiedOf } from './lib/quiz-access.js'
import {
  parseImportInput,
  parseQuestion,
  parseQuestionId,
  quizShape,
  type CleanQuestion,
} from './lib/questions.js'

const MAX_REPORTED_ERRORS = 1000
const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

export const importQuestions = onCall(
  { timeoutSeconds: IMPORT_TIMEOUT_SECONDS },
  async (request) => {
    const uid = requireAuth(request)
    const data = dataObject(request)
    const quizId = requireQuizId(data)
    const { data: quiz } = await loadAdminQuiz(quizId, uid, verifiedOf(request))

    if (Array.isArray(data.questions) && data.questions.length > QUESTION_LIMITS.maxPerImport) {
      throw fail('invalid-argument', 'too_many_questions', 'At most 2000 questions per import')
    }
    const parsed = parseImportInput(data)
    if (!parsed.input) throw validationFailed(parsed.errors)
    const input = parsed.input

    const shape = quizShape(quiz)
    const errors: FieldError[] = []
    const questions: CleanQuestion[] = []
    const ids = new Set<string>()
    input.rawQuestions.forEach((raw, i) => {
      const r = parseQuestion(raw, `questions[${i}]`, shape)
      if (r.question) {
        const id = r.question.externalId
        if (id !== null) {
          if (ids.has(id)) r.errors.push({ field: `questions[${i}]`, code: 'duplicate_id' })
          ids.add(id)
        }
        if (r.errors.length === 0) questions.push(r.question)
      }
      errors.push(...r.errors)
    })
    if (errors.length > 0) throw validationFailed(errors.slice(0, MAX_REPORTED_ERRORS))

    const result = await writeImport({
      firestore: db(),
      quizId,
      uid,
      meta: input,
      questions,
    })
    await writeAudit(db(), {
      quizId,
      actorUid: uid,
      action: 'questions_imported',
      before: null,
      after: {
        batchId: result.batchId,
        fileName: input.fileName,
        created: result.created,
        updated: result.updated,
        skipped: result.skipped,
        problemCount: input.problemCount,
      },
    })
    return result
  },
)

const strings = (v: unknown): string[] =>
  Array.isArray(v) ? v.filter((x): x is string => typeof x === 'string') : []

export const undoImportBatch = onCall(
  { timeoutSeconds: IMPORT_TIMEOUT_SECONDS },
  async (request) => {
    const uid = requireAuth(request)
    const data = dataObject(request)
    const quizId = requireQuizId(data)
    await loadAdminQuiz(quizId, uid, verifiedOf(request))
    const batchId = data.batchId
    if (typeof batchId !== 'string' || !isValidQuestionId(batchId)) {
      throw fail('not-found', 'batch_not_found', 'Import batch not found')
    }
    const firestore = db()
    const batchRef = firestore.doc(`quizzes/${quizId}/importBatches/${batchId}`)
    const snap = await batchRef.get()
    if (!snap.exists) throw fail('not-found', 'batch_not_found', 'Import batch not found')
    const batch = snap.data() ?? {}
    if (batch.undone === true) {
      throw fail('failed-precondition', 'already_undone', 'This import was already undone')
    }
    const createdIds = strings(batch.createdIds)
    const updatedIds = strings(batch.updatedIds)
    const result = await undoBatchWrites(firestore, quizId, batchId, createdIds, updatedIds)
    await batchRef.update({ undone: true })
    await writeAudit(firestore, {
      quizId,
      actorUid: uid,
      action: 'import_undone',
      before: { batchId },
      after: { batchId, ...result },
    })
    return result
  },
)

export const saveQuestion = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const raw = data.question
  const idPart = isObj(raw) ? raw.questionId : undefined
  const firestore = db()

  const questionId = await firestore.runTransaction(async (tx) => {
    const { data: quiz } = await adminQuiz(tx, quizId, uid, verifiedOf(request))
    const parsed = parseQuestion(raw, 'question', quizShape(quiz))
    const idCheck = parseQuestionId(idPart, 'question')
    const errors = [...parsed.errors, ...idCheck.errors]
    if (errors.length > 0 || !parsed.question) throw validationFailed(errors)
    const q = parsed.question

    const ref = idCheck.id
      ? firestore.doc(`quizzes/${quizId}/questions/${idCheck.id}`)
      : q.externalId
        ? firestore.doc(`quizzes/${quizId}/questions/${q.externalId}`)
        : firestore.collection(`quizzes/${quizId}/questions`).doc()
    const before = await tx.get(ref)
    const doc = {
      externalId: q.externalId ?? ref.id,
      categoryId: q.categoryId,
      text: q.text,
      options: q.options,
      correctIndex: q.correctIndex,
      image: q.image,
      active: q.active,
      importBatchId: before.exists ? (before.data()?.importBatchId ?? null) : null,
      createdAt: before.exists
        ? (before.data()?.createdAt ?? FieldValue.serverTimestamp())
        : FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    }
    tx.set(ref, doc)
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: 'question_saved',
      before: before.exists ? contentOf(before.data()) : null,
      after: { questionId: ref.id, ...q },
    })
    return ref.id
  })
  return { questionId }
})

/** Question content for audit entries (no timestamps). */
function contentOf(d: FirebaseFirestore.DocumentData | undefined) {
  if (!d) return null
  return {
    externalId: d.externalId ?? null,
    categoryId: d.categoryId,
    text: d.text,
    options: d.options,
    correctIndex: d.correctIndex,
    image: d.image ?? null,
    active: d.active,
  }
}

export const setQuestionActive = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const questionId = data.questionId
  const active = data.active
  await db().runTransaction(async (tx) => {
    await adminQuiz(tx, quizId, uid, verifiedOf(request))
    if (typeof active !== 'boolean')
      throw validationFailed([{ field: 'active', code: 'type_invalid' }])
    if (typeof questionId !== 'string' || !isValidQuestionId(questionId)) {
      throw fail('not-found', 'question_not_found', 'Question not found')
    }
    const ref = db().doc(`quizzes/${quizId}/questions/${questionId}`)
    const snap = await tx.get(ref)
    if (!snap.exists) throw fail('not-found', 'question_not_found', 'Question not found')
    tx.update(ref, { active, updatedAt: FieldValue.serverTimestamp() })
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: active ? 'question_activated' : 'question_deactivated',
      before: { questionId, active: snap.data()?.active === true },
      after: { questionId, active },
    })
  })
  return { ok: true as const }
})
