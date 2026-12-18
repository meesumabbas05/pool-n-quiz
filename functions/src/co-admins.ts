import { getAuth } from 'firebase-admin/auth'
import { FieldValue } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { auditInTx } from './lib/audit.js'
import { dataObject, fail, requireAuth, validationFailed } from './lib/errors.js'
import { db } from './lib/firebase.js'
import { ownerQuiz, requireQuizId, verifiedOf } from './lib/quiz-access.js'

// Stage H2: the quiz creator adds and removes co-admins by email. Access itself is decided
// in lib/quiz-access.ts from the quiz document; these two callables only edit that document.

export const MAX_CO_ADMINS = 20

type CoAdmin = { email: string; addedAt: unknown; addedBy: string; verified?: boolean }

/** Trimmed, lower-cased email, or null if it does not look like one. */
export function normalizeEmail(raw: unknown): string | null {
  if (typeof raw !== 'string') return null
  const email = raw.trim().toLowerCase()
  if (email.length === 0 || email.length > 254) return null
  const parts = email.split('@')
  if (parts.length !== 2) return null
  const [local, domain] = parts as [string, string]
  if (!/^[^\s@]+$/.test(local)) return null
  if (!/^[^\s@.]+(\.[^\s@.]+)+$/.test(domain)) return null
  return email
}

const emailError = (code: string) => validationFailed([{ field: 'email', code }])

function currentAdmins(quiz: Record<string, unknown>): {
  uids: string[]
  map: Record<string, CoAdmin>
} {
  const uids = Array.isArray(quiz.adminUids) ? (quiz.adminUids as string[]) : []
  const map =
    typeof quiz.coAdmins === 'object' && quiz.coAdmins !== null
      ? (quiz.coAdmins as Record<string, CoAdmin>)
      : {}
  return { uids, map }
}

function checkAddable(quiz: Record<string, unknown>, email: string, uid: string | null): void {
  const ownerEmail = typeof quiz.ownerEmail === 'string' ? quiz.ownerEmail.toLowerCase() : ''
  if ((ownerEmail !== '' && ownerEmail === email) || (uid !== null && quiz.ownerUid === uid)) {
    throw emailError('already_owner')
  }
  const { uids, map } = currentAdmins(quiz)
  const dup =
    (uid !== null && uids.includes(uid)) ||
    Object.values(map).some((c) => c.email?.toLowerCase() === email)
  if (dup) throw emailError('already_admin')
  if (uids.length >= MAX_CO_ADMINS) {
    throw fail('failed-precondition', 'too_many_admins', 'This quiz already has 20 co-admins')
  }
}

export const addQuizAdmin = onCall(async (request) => {
  const callerUid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const firestore = db()
  const quizRef = firestore.doc(`quizzes/${quizId}`)

  // Cheap checks first, so nothing is created in Auth for a request that will be refused.
  const first = await firestore.runTransaction(
    async (tx) => (await ownerQuiz(tx, quizId, callerUid, verifiedOf(request))).data,
  )
  const email = normalizeEmail(data.email)
  if (email === null) throw emailError('email_invalid')
  const callerEmail = (request.auth?.token.email as string | undefined)?.toLowerCase()
  if (callerEmail === email) throw emailError('already_owner')
  checkAddable(first, email, null)

  const auth = getAuth()
  let created = false
  const lookup = () =>
    auth.getUserByEmail(email).catch((e: { code?: string }) => {
      if (e.code === 'auth/user-not-found') return null
      throw e
    })
  let user = await lookup()
  if (!user) {
    try {
      user = await auth.createUser({ email, emailVerified: false })
      created = true
    } catch (e) {
      // A racing add created it first: use that account instead of failing.
      if ((e as { code?: string }).code !== 'auth/email-already-exists') throw e
      user = await auth.getUserByEmail(email)
    }
  }
  const uid = user.uid
  const verified = user.emailVerified

  const addInTransaction = async () => {
    await firestore.runTransaction(async (tx) => {
      const { data: quiz } = await ownerQuiz(tx, quizId, callerUid, verifiedOf(request))
      checkAddable(quiz, email, uid)
      const adminRef = firestore.doc(`admins/${uid}`)
      const adminSnap = await tx.get(adminRef)
      const { uids, map } = currentAdmins(quiz)
      if (!adminSnap.exists) {
        tx.create(adminRef, {
          name: email,
          email,
          role: 'creator',
          createdAt: FieldValue.serverTimestamp(),
        })
      }
      tx.update(quizRef, {
        adminUids: [...uids, uid],
        coAdmins: { ...map, [uid]: { email, addedAt: new Date(), addedBy: callerUid, verified } },
      })
      auditInTx(tx, {
        quizId,
        actorUid: callerUid,
        action: 'quiz_admin_added',
        before: null,
        after: { uid, email },
      })
    })
  }

  try {
    await addInTransaction()
  } catch (err) {
    // Do not leave an account behind that this call made for an add that was then refused.
    if (created) await auth.deleteUser(uid).catch(() => undefined)
    throw err
  }
  return { uid, email, created, verified }
})

export const removeQuizAdmin = onCall(async (request) => {
  const callerUid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const uid = data.uid
  const firestore = db()

  await firestore.runTransaction(async (tx) => {
    const { ref, data: quiz } = await ownerQuiz(tx, quizId, callerUid, verifiedOf(request))
    const { uids, map } = currentAdmins(quiz)
    if (typeof uid !== 'string' || !uids.includes(uid)) {
      throw fail('not-found', 'admin_not_found', 'That person is not an admin of this quiz')
    }
    const { [uid]: removed, ...rest } = map
    tx.update(ref, { adminUids: uids.filter((u) => u !== uid), coAdmins: rest })
    auditInTx(tx, {
      quizId,
      actorUid: callerUid,
      action: 'quiz_admin_removed',
      before: { uid, email: removed?.email ?? '' },
      after: null,
    })
  })
  return { ok: true as const }
})
