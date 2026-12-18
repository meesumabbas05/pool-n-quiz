import type { DocumentData, Transaction } from 'firebase-admin/firestore'
import { fail } from './errors.js'
import { db } from './firebase.js'

export { requireQuizId } from './control-input.js'

/** True when `uid` is a co-admin listed on the quiz document (the owner is not in this list). */
export function isCoAdmin(quiz: DocumentData, uid: string): boolean {
  return Array.isArray(quiz.adminUids) && quiz.adminUids.includes(uid)
}

/** True when the caller's ID token says the email is verified (never true without a token). */
export function verifiedOf(request: { auth?: { token: { email_verified?: boolean } } }): boolean {
  return request.auth?.token.email_verified === true
}

/**
 * Access check on a loaded quiz document. `owner` is the creator, `coAdmin` is an added admin.
 * Anyone else (an unverified co-admin included) gets not_owner; `ownerOnly` additionally refuses co-admins with owner_only.
 * Access is read from the quiz document on every call, so removing a co-admin takes effect at once.
 */
export function checkAccess(
  quiz: DocumentData,
  uid: string,
  ownerOnly: boolean,
  verified: boolean,
): void {
  if (quiz.ownerUid === uid) return
  // H6: the co-admin branch needs a verified email on the caller's token. An unverified
  // co-admin (an account that may have been registered by someone other than the invitee)
  // is treated like a stranger.
  if (verified && isCoAdmin(quiz, uid)) {
    if (ownerOnly)
      throw fail('permission-denied', 'owner_only', 'Only the quiz creator can do this')
    return
  }
  throw fail('permission-denied', 'not_owner', 'Not the quiz owner')
}

async function loadIn(tx: Transaction, quizId: string) {
  const ref = db().doc(`quizzes/${quizId}`)
  const snap = await tx.get(ref)
  if (!snap.exists) throw fail('not-found', 'quiz_not_found', 'Quiz not found')
  return { ref, data: snap.data() as DocumentData }
}

async function loadOut(quizId: string) {
  const ref = db().doc(`quizzes/${quizId}`)
  const snap = await ref.get()
  if (!snap.exists) throw fail('not-found', 'quiz_not_found', 'Quiz not found')
  return { ref, data: snap.data() as DocumentData }
}

/** In a transaction: the quiz, for its owner or a co-admin (quiz_not_found / not_owner otherwise). */
export async function adminQuiz(tx: Transaction, quizId: string, uid: string, verified: boolean) {
  const q = await loadIn(tx, quizId)
  checkAccess(q.data, uid, false, verified)
  return q
}

/** In a transaction: the quiz, for its owner only (co-admins get owner_only). */
export async function ownerQuiz(tx: Transaction, quizId: string, uid: string, verified: boolean) {
  const q = await loadIn(tx, quizId)
  checkAccess(q.data, uid, true, verified)
  return q
}

/**
 * Outside a transaction (for functions that do their own batched writes): the quiz, for its
 * owner or a co-admin.
 */
export async function loadAdminQuiz(quizId: string, uid: string, verified: boolean) {
  const q = await loadOut(quizId)
  checkAccess(q.data, uid, false, verified)
  return q
}
