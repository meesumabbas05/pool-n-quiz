import type { DocumentData, Transaction } from 'firebase-admin/firestore'
import { fail } from './errors.js'
import { db } from './firebase.js'

export { requireQuizId } from './control-input.js'

/** True when `uid` is a co-admin listed on the quiz document (the owner is not in this list). */
export function isCoAdmin(quiz: DocumentData, uid: string): boolean {
  return Array.isArray(quiz.adminUids) && quiz.adminUids.includes(uid)
}

/** What the caller's ID token says about their email (H6/H7). */
export type TokenInfo = { verified: boolean; email: string }

/** The caller's token email facts: verified is never true without a token; email is lower-cased. */
export function tokenOf(request: {
  auth?: { token: { email_verified?: boolean; email?: string } }
}): TokenInfo {
  const t = request.auth?.token
  return { verified: t?.email_verified === true, email: (t?.email ?? '').toLowerCase() }
}

/** The lower-cased email recorded when `uid` was added as a co-admin ('' if unknown). */
export function invitedEmail(quiz: DocumentData, uid: string): string {
  const e = quiz.coAdmins?.[uid]?.email
  return typeof e === 'string' ? e.toLowerCase() : ''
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
  token: TokenInfo,
): void {
  if (quiz.ownerUid === uid) return
  // H6: the co-admin branch needs a verified email on the caller's token. An unverified
  // co-admin (an account that may have been registered by someone other than the invitee)
  // is treated like a stranger.
  // H7: ...and that email must be the one the owner invited, so changing an account's email to
  // an inbox the squatter owns and verifying it gains nothing.
  const invited = invitedEmail(quiz, uid)
  if (token.verified && isCoAdmin(quiz, uid) && invited !== '' && invited === token.email) {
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
export async function adminQuiz(tx: Transaction, quizId: string, uid: string, token: TokenInfo) {
  const q = await loadIn(tx, quizId)
  checkAccess(q.data, uid, false, token)
  return q
}

/** In a transaction: the quiz, for its owner only (co-admins get owner_only). */
export async function ownerQuiz(tx: Transaction, quizId: string, uid: string, token: TokenInfo) {
  const q = await loadIn(tx, quizId)
  checkAccess(q.data, uid, true, token)
  return q
}

/**
 * Outside a transaction (for functions that do their own batched writes): the quiz, for its
 * owner or a co-admin.
 */
export async function loadAdminQuiz(quizId: string, uid: string, token: TokenInfo) {
  const q = await loadOut(quizId)
  checkAccess(q.data, uid, false, token)
  return q
}

/** Outside a transaction: the quiz, for its owner only (co-admins get owner_only). */
export async function loadOwnerQuiz(quizId: string, uid: string, token: TokenInfo) {
  const q = await loadOut(quizId)
  checkAccess(q.data, uid, true, token)
  return q
}
