import type { DocumentData } from 'firebase-admin/firestore'
import { fail } from './errors.js'
import { db } from './firebase.js'

export const quizNotFound = () => fail('not-found', 'quiz_not_found', 'Quiz not found')

/** The quiz behind a public slug, or null when unknown or archived. */
export async function quizBySlug(
  slug: string,
): Promise<{ quizId: string; data: DocumentData } | null> {
  const slugSnap = await db().doc(`slugs/${slug}`).get()
  const quizId = slugSnap.get('quizId')
  if (typeof quizId !== 'string' || quizId === '' || quizId.includes('/')) return null
  const snap = await db().doc(`quizzes/${quizId}`).get()
  const data = snap.data()
  if (!data || data.archived === true) return null
  return { quizId, data }
}
