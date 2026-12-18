import { randomBytes } from 'node:crypto'
import { getAuth } from 'firebase-admin/auth'
import { FieldValue } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { auditInTx } from './lib/audit.js'
import { dataObject, fail, requireAuth, validationFailed } from './lib/errors.js'
import { db } from './lib/firebase.js'
import { loadOwnerQuiz, ownerQuiz, requireQuizId, tokenOf } from './lib/quiz-access.js'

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

const LOCK_STALE_MS = 60_000
const LOCK_WAIT_MS = 25_000

/**
 * Serialises co-admin changes on one quiz (addLocks/{quizId}, a client-closed collection).
 * Two overlapping read-then-write transactions on the same quiz document stall each other in
 * Firestore (the emulator kills one with INTERNAL); one change at a time avoids that. A lock
 * older than a minute is taken over (a crashed call); waiting gives up after 25 s.
 */
async function withQuizLock<T>(quizId: string, fn: () => Promise<T>): Promise<T> {
  const ref = db().doc(`addLocks/${quizId}`)
  const started = Date.now()
  for (;;) {
    try {
      await ref.create({ at: Date.now() })
      break
    } catch (e) {
      if ((e as { code?: unknown }).code !== 6) throw e
      const held = await ref.get().catch(() => null)
      if (held?.exists && Date.now() - (held.get('at') as number) > LOCK_STALE_MS) {
        await ref.delete().catch(() => undefined)
        continue
      }
      if (Date.now() - started > LOCK_WAIT_MS) {
        throw fail('aborted', 'busy', 'Another change to this quiz is in progress. Try again.')
      }
      await new Promise((r) => setTimeout(r, 40 + Math.random() * 80))
    }
  }
  try {
    return await fn()
  } finally {
    await ref.delete().catch(() => undefined)
  }
}

const REFUSALS = new Set(['too_many_admins', 'not_owner', 'owner_only', 'quiz_not_found'])

/** An HttpsError whose details.code says the add was refused outright (not a lost race). */
function isPlainRefusal(err: unknown): boolean {
  const code = (err as { details?: { code?: string } }).details?.code
  return typeof code === 'string' && REFUSALS.has(code)
}

/**
 * Transaction contention: ABORTED, or the emulator's INVALID_ARGUMENT "Transaction is invalid or
 * closed" that it raises instead when two transactions collide.
 */
function isContention(err: unknown): boolean {
  const e = err as { code?: unknown; message?: unknown }
  if (e.code === 10 || e.code === 'aborted') return true
  return (
    (e.code === 3 || e.code === 'invalid-argument') &&
    typeof e.message === 'string' &&
    /Transaction is invalid or closed/i.test(e.message)
  )
}

/** Runs `fn`, retrying a few times with a short jittered backoff while it fails on contention. */
async function withContentionRetry(fn: () => Promise<void>, attempts = 6): Promise<void> {
  for (let i = 1; ; i++) {
    try {
      return await fn()
    } catch (err) {
      if (i >= attempts || !isContention(err)) throw err
      await new Promise((r) => setTimeout(r, 20 * i + Math.random() * 60 * i))
    }
  }
}

/**
 * Removes an account this call created, but only when nothing else uses it: no quiz lists it
 * in adminUids and admins/{uid} was not created by another call. Otherwise it is left alone
 * (no password and no verified email make it harmless).
 */
async function deleteIfUnused(uid: string): Promise<void> {
  try {
    const firestore = db()
    if ((await firestore.doc(`admins/${uid}`).get()).exists) return
    const used = await firestore
      .collection('quizzes')
      .where('adminUids', 'array-contains', uid)
      .limit(1)
      .get()
    if (!used.empty) return
    await getAuth().deleteUser(uid)
  } catch {
    // leaving an unused account behind is harmless
  }
}

export const addQuizAdmin = onCall(async (request) => {
  const callerUid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const firestore = db()
  const quizRef = firestore.doc(`quizzes/${quizId}`)

  // Only the owner may even queue for the lock.
  await loadOwnerQuiz(quizId, callerUid, tokenOf(request))
  const email = normalizeEmail(data.email)
  if (email === null) throw emailError('email_invalid')
  return withQuizLock(quizId, () => addLocked(email))

  async function addLocked(email: string) {
    // Cheap checks first (on a fresh read, now that we hold the lock), so nothing is created in
    // Auth for a request that will be refused.
    const first = (await loadOwnerQuiz(quizId, callerUid, tokenOf(request))).data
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

    // H7: an existing account whose email is not verified may belong to someone who registered
    // it before the invitee (and who could change its email to one they own). Take it back: a
    // random password nobody knows and no live sessions, so only the inbox owner, through the
    // set-password link, can get in. Not done for the creator or an existing co-admin.
    if (!created && !verified) {
      const { uids } = currentAdmins(first)
      if (first.ownerUid !== uid && !uids.includes(uid)) {
        await auth.updateUser(uid, { password: randomBytes(32).toString('base64url') })
        await auth.revokeRefreshTokens(uid)
      }
    }

    const addInTransaction = async () => {
      await firestore.runTransaction(async (tx) => {
        const { data: quiz } = await ownerQuiz(tx, quizId, callerUid, tokenOf(request))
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
      await withContentionRetry(addInTransaction)
    } catch (err) {
      // Do not leave an account behind that this call made for an add that was then refused. Only a
      // plain refusal of the add qualifies: after a lost race (already_admin), a contention error
      // or anything unexpected, another call may be adding this very uid, so it is left alone.
      if (created && isPlainRefusal(err)) await deleteIfUnused(uid)
      throw err
    }
    return { uid, email, created, verified }
  }
})

export const removeQuizAdmin = onCall(async (request) => {
  const callerUid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const uid = data.uid
  const firestore = db()

  await loadOwnerQuiz(quizId, callerUid, tokenOf(request))
  await withQuizLock(quizId, () =>
    firestore.runTransaction(async (tx) => {
      const { ref, data: quiz } = await ownerQuiz(tx, quizId, callerUid, tokenOf(request))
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
    }),
  )
  return { ok: true as const }
})
