import { FieldValue, type Transaction } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { lockedFieldChanges, validateQuizConfig, type QuizConfig } from '@quiz/shared'
import { changedFields, pickConfig } from './lib/config.js'
import { dataObject, fail, requireAuth, validationFailed } from './lib/errors.js'
import { auditInTx } from './lib/audit.js'
import { finishDuplicate } from './lib/duplicate.js'
import { adminQuiz, ownerQuiz, requireQuizId, tokenOf } from './lib/quiz-access.js'
import { db } from './lib/firebase.js'

/** The caller's token email ('' if none): stored as display-only ownerEmail, never used for access. */
function callerEmail(request: { auth?: { token: { email?: string } } }): string {
  return request.auth?.token.email ?? ''
}

const NO_MANUAL_STATE = { state: null, until: null, setAt: null }

function omitAgeLimit(config: QuizConfig): Omit<QuizConfig, 'ageLimit'> {
  const rest = { ...config }
  delete rest.ageLimit
  return rest
}

function validated(config: QuizConfig): QuizConfig {
  const v = validateQuizConfig(config)
  if (!v.ok) throw validationFailed(v.errors)
  return config
}

/** Reserves the slug and creates the quiz (plus audit entry) in the given transaction. */
async function reserveAndCreate(
  tx: Transaction,
  uid: string,
  ownerEmail: string,
  config: QuizConfig,
  action: string | null,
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
    // Stage I: no limit is stored as null, never as a missing field (Firestore refuses undefined).
    ageLimit: config.ageLimit ?? null,
    ownerUid: uid,
    ownerEmail,
    adminUids: [],
    coAdmins: {},
    archived: false,
    manualState: NO_MANUAL_STATE,
    lockedAt: null,
    createdAt: FieldValue.serverTimestamp(),
    updatedAt: FieldValue.serverTimestamp(),
  })
  if (action) {
    auditInTx(tx, { quizId: quizRef.id, actorUid: uid, action, before: null, after: auditAfter })
  }
  return quizRef.id
}

export const createQuiz = onCall(async (request) => {
  const uid = requireAuth(request)
  const config = validated(pickConfig(dataObject(request).config))
  // The audit entry shows the config as given: a missing ageLimit stays missing there.
  const audited = config.ageLimit === undefined ? omitAgeLimit(config) : config
  const quizId = await db().runTransaction((tx) =>
    reserveAndCreate(tx, uid, callerEmail(request), config, 'quiz_created', audited),
  )
  return { quizId }
})

export const updateQuiz = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const next = pickConfig(data.config)

  await db().runTransaction(async (tx) => {
    const { ref, data: stored } = await adminQuiz(tx, quizId, uid, tokenOf(request))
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
    tx.update(ref, {
      ...next,
      ageLimit: next.ageLimit ?? null,
      updatedAt: FieldValue.serverTimestamp(),
    })
    const diff = changedFields(before, next)
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: 'quiz_updated',
      before: diff.before,
      after: diff.after,
    })
  })
  return { ok: true as const }
})

export const duplicateQuiz = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const firestore = db()

  const created = await firestore.runTransaction(async (tx) => {
    const { data: stored } = await adminQuiz(tx, quizId, uid, tokenOf(request))
    const source = pickConfig(stored)
    const title = typeof data.title === 'string' ? data.title : `${source.title} (copy)`
    const config = validated({ ...source, slug: data.slug as string, title })
    return {
      slug: config.slug,
      id: await reserveAndCreate(tx, uid, callerEmail(request), config, null, null),
    }
  })

  // Questions can exceed one transaction's limits, so they are copied afterwards; the
  // audit entry is written only once the copy succeeded (see finishDuplicate).
  await finishDuplicate({
    firestore,
    fromQuizId: quizId,
    newQuizId: created.id,
    slug: created.slug,
    uid,
  })
  return { quizId: created.id }
})

export const archiveQuiz = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  if (typeof data.archived !== 'boolean') {
    throw validationFailed([{ field: 'archived', code: 'archived_invalid' }])
  }
  const archived = data.archived

  await db().runTransaction(async (tx) => {
    const { ref, data: stored } = await ownerQuiz(tx, quizId, uid, tokenOf(request))
    tx.update(ref, { archived, updatedAt: FieldValue.serverTimestamp() })
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: archived ? 'quiz_archived' : 'quiz_unarchived',
      before: { archived: stored.archived === true },
      after: { archived },
    })
  })
  return { ok: true as const }
})
