import { FieldPath, FieldValue } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { auditInTx } from './lib/audit.js'
import { dataObject, requireAuth, validationFailed } from './lib/errors.js'
import { db } from './lib/firebase.js'

/** B1: create admins/{uid} on first call; later calls only refresh a non-empty name. */
export const ensureAdmin = onCall(async (request) => {
  const uid = requireAuth(request)
  const raw = dataObject(request).name
  const name = typeof raw === 'string' ? raw.trim() : ''
  const email = (request.auth?.token.email as string | undefined) ?? ''
  const firestore = db()
  const ref = firestore.doc(`admins/${uid}`)

  await firestore.runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    if (snap.exists) {
      if (name !== '' && name !== snap.get('name')) tx.update(ref, { name })
      return
    }
    if (name === '') throw validationFailed([{ field: 'name', code: 'name_required' }])
    tx.set(ref, { name, email, role: 'creator', createdAt: FieldValue.serverTimestamp() })
    auditInTx(tx, {
      quizId: null,
      actorUid: uid,
      action: 'admin_registered',
      before: null,
      after: { name, email },
    })
  })
  // H6: show co-admin entries as "verified" once this person signs in with a verified email.
  // Display only: access is decided by the token, never by this flag.
  if (request.auth?.token.email_verified === true) {
    const quizzes = await firestore
      .collection('quizzes')
      .where('adminUids', 'array-contains', uid)
      .get()
    // Per quiz, in a transaction that re-checks the uid is still a co-admin, so a removal that
    // races with this refresh is not undone.
    await Promise.all(
      quizzes.docs.map((q) =>
        firestore.runTransaction(async (tx) => {
          const fresh = await tx.get(q.ref)
          const uids = fresh.get('adminUids') as string[] | undefined
          if (!uids?.includes(uid)) return
          if (fresh.get(new FieldPath('coAdmins', uid, 'verified')) === true) return
          tx.update(q.ref, new FieldPath('coAdmins', uid, 'verified'), true)
        }),
      ),
    )
  }
  return { uid }
})
