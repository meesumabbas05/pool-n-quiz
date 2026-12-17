import { FieldValue, type DocumentReference, type Firestore } from 'firebase-admin/firestore'

/** The part of BulkWriter that copying uses; tests inject a failing one. */
export type QuestionWriter = {
  create(ref: DocumentReference, data: Record<string, unknown>): Promise<unknown>
  close(): Promise<void>
}

/**
 * Second half of duplicateQuiz, after the transaction reserved the slug and created the
 * quiz: copy the questions, then write the quiz_duplicated audit entry. If any copy write
 * fails, remove the new quiz (with its copied questions) and the slug, and rethrow, so no
 * half-made duplicate is left behind and no audit entry claims one exists.
 */
export async function finishDuplicate(opts: {
  firestore: Firestore
  fromQuizId: string
  newQuizId: string
  slug: string
  uid: string
  makeWriter?: () => QuestionWriter
}): Promise<void> {
  const { firestore, fromQuizId, newQuizId, slug, uid } = opts
  const makeWriter = opts.makeWriter ?? (() => firestore.bulkWriter())
  try {
    const questions = await firestore.collection(`quizzes/${fromQuizId}/questions`).get()
    const writer = makeWriter()
    // BulkWriter.close() never rejects, so every write promise is observed here.
    // Observe every write promise immediately: an unobserved rejection can crash the instance.
    const failures: unknown[] = []
    for (const q of questions.docs) {
      writer
        .create(firestore.doc(`quizzes/${newQuizId}/questions/${q.id}`), q.data())
        .catch((e: unknown) => failures.push(e))
    }
    // close() flushes the pending writes but never rejects; failures were recorded above.
    await writer.close()
    if (failures.length > 0) throw failures[0]
    await firestore.collection('auditLog').doc().create({
      quizId: newQuizId,
      actorUid: uid,
      action: 'quiz_duplicated',
      before: null,
      after: { fromQuizId },
      at: FieldValue.serverTimestamp(),
    })
  } catch (err) {
    await firestore.recursiveDelete(firestore.doc(`quizzes/${newQuizId}`))
    await firestore.doc(`slugs/${slug}`).delete()
    throw err
  }
}
