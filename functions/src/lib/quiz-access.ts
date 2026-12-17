import type { DocumentData, Transaction } from 'firebase-admin/firestore'
import { fail } from './errors.js'
import { db } from './firebase.js'

/** quizId from callable data; anything unusable is reported as quiz_not_found. */
export function requireQuizId(data: Record<string, unknown>): string {
  const id = data.quizId
  if (typeof id !== 'string' || id === '' || id.includes('/')) {
    throw fail('not-found', 'quiz_not_found', 'Quiz not found')
  }
  return id
}

/** Loads a quiz inside a transaction; quiz_not_found / not_owner unless `uid` owns it. */
export async function ownedQuiz(tx: Transaction, quizId: string, uid: string) {
  const ref = db().doc(`quizzes/${quizId}`)
  const snap = await tx.get(ref)
  if (!snap.exists) throw fail('not-found', 'quiz_not_found', 'Quiz not found')
  const data = snap.data() as DocumentData
  if (data.ownerUid !== uid) throw fail('permission-denied', 'not_owner', 'Not the quiz owner')
  return { ref, data }
}

/**
 * Loads a quiz outside a transaction (for functions that do their own batched writes);
 * quiz_not_found / not_owner unless `uid` owns it.
 */
export async function loadOwnedQuiz(quizId: string, uid: string) {
  const ref = db().doc(`quizzes/${quizId}`)
  const snap = await ref.get()
  if (!snap.exists) throw fail('not-found', 'quiz_not_found', 'Quiz not found')
  const data = snap.data() as DocumentData
  if (data.ownerUid !== uid) throw fail('permission-denied', 'not_owner', 'Not the quiz owner')
  return { ref, data }
}
