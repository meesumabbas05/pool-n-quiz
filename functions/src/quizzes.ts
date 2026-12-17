import { FieldValue, type DocumentData, type Transaction } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { lockedFieldChanges, validateQuizConfig, type QuizConfig } from '@quiz/shared'
import { changedFields, pickConfig } from './lib/config.js'
import { dataObject, fail, requireAuth, validationFailed } from './lib/errors.js'
import { db, REGION } from './lib/firebase.js'

const NO_MANUAL_STATE = { state: null, until: null, setAt: null }

function validated(config: QuizConfig): QuizConfig {
  const v = validateQuizConfig(config)
  if (!v.ok) throw validationFailed(v.errors)
  return config
}

function requireQuizId(data: Record<string, unknown>): string {
  const id = data.quizId
  if (typeof id !== 'string' || id === '' || id.includes('/')) {
    throw fail('not-found', 'quiz_not_found', 'Quiz not found')
  }
  return id
}

/** Loads a quiz inside a transaction and checks the caller owns it. */
async function ownedQuiz(tx: Transaction, quizId: string, uid: string) {
  const ref = db().doc(`quizzes/${quizId}`)
  const snap = await tx.get(ref)
  if (!snap.exists) throw fail('not-found', 'quiz_not_found', 'Quiz not found')
  const data = snap.data() as DocumentData
  if (data.ownerUid !== uid) throw fail('permission-denied', 'not_owner', 'Not the quiz owner')
  return { ref, data }
}

function audit(
  tx: Transaction,
  entry: {
    quizId: string | null
    actorUid: string
    action: string
    before: unknown
    after: unknown
  },
) {
  tx.create(db().collection('auditLog').doc(), { ...entry, at: FieldValue.serverTimestamp() })
}

/** Reserves the slug and creates the quiz (plus audit entry) in the given transaction. */
async function reserveAndCreate(
  tx: Transaction,
  uid: string,
  config: QuizConfig,
  action: string,
  auditAfter: unknown,
): Promise<string> {
  const firestore = db()
  const slugRef = firestore.doc(`slugs/${config.slug}`)
  if ((await tx.get(slugRef)).exists)
    throw fail('already-exists', 'slug_taken', 'Slug already taken')
  const quizRef = firestore.collection('quizzes').doc()
  tx.create(slugRef, { quizId: quizRef.id })
  tx.create(quizRef, {
    ...config,
    ownerUid: uid,
    archived: false,
    manualState: NO_MANUAL_STATE,
    lockedAt: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  })
  audit(tx, { quizId: quizRef.id, actorUid: uid, action, before: null, after: auditAfter })
  return quizRef.id
}

export const createQuiz = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request)
  const config = validated(pickConfig(dataObject(request).config))
  const quizId = await db().runTransaction((tx) =>
    reserveAndCreate(tx, uid, config, 'quiz_created', config),
  )
  return { quizId }
})

export const updateQuiz = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const next = pickConfig(data.config)

  await db().runTransaction(async (tx) => {
    const { ref, data: stored } = await ownedQuiz(tx, quizId, uid)
    validated(next)
    if (next.slug !== stored.slug) {
      throw fail('failed-precondition', 'slug_immutable', 'The quiz link cannot change')
    }
    const before = pickConfig(stored)
    if (stored.lockedAt) {
      const fields = lockedFieldChanges(before, next)
      if (fields.length > 0) {
        throw fail('failed-precondition', 'locked_fields', 'These fields are locked', { fields })
      }
    }
    tx.update(ref, { ...next, updatedAt: FieldValue.serverTimestamp() })
    const diff = changedFields(before, next)
    audit(tx, {
      quizId,
      actorUid: uid,
      action: 'quiz_updated',
      before: diff.before,
      after: diff.after,
    })
  })
  return { ok: true as const }
})

export const duplicateQuiz = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const firestore = db()

  const newId = await firestore.runTransaction(async (tx) => {
    const { data: stored } = await ownedQuiz(tx, quizId, uid)
    const source = pickConfig(stored)
    const title = typeof data.title === 'string' ? data.title : `${source.title} (copy)`
    const config = validated({ ...source, slug: data.slug as string, title })
    return reserveAndCreate(tx, uid, config, 'quiz_duplicated', { fromQuizId: quizId })
  })

  // Questions can exceed one transaction's limits, so they are copied afterwards.
  // If the copy fails, remove the half-made quiz so the slug is free again.
  try {
    const questions = await firestore.collection(`quizzes/${quizId}/questions`).get()
    const writer = firestore.bulkWriter()
    for (const q of questions.docs) {
      void writer.create(firestore.doc(`quizzes/${newId}/questions/${q.id}`), q.data())
    }
    await writer.close()
  } catch (err) {
    const slug = (await firestore.doc(`quizzes/${newId}`).get()).get('slug') as string
    await firestore.recursiveDelete(firestore.doc(`quizzes/${newId}`))
    await firestore.doc(`slugs/${slug}`).delete()
    throw err
  }
  return { quizId: newId }
})

export const archiveQuiz = onCall({ region: REGION }, async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  if (typeof data.archived !== 'boolean') {
    throw validationFailed([{ field: 'archived', code: 'archived_invalid' }])
  }
  const archived = data.archived

  await db().runTransaction(async (tx) => {
    const { ref, data: stored } = await ownedQuiz(tx, quizId, uid)
    tx.update(ref, { archived, updatedAt: FieldValue.serverTimestamp() })
    audit(tx, {
      quizId,
      actorUid: uid,
      action: archived ? 'quiz_archived' : 'quiz_unarchived',
      before: { archived: stored.archived === true },
      after: { archived },
    })
  })
  return { ok: true as const }
})
