import { FieldValue } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { dataObject, requireAuth, validationFailed } from './lib/errors.js'
import { db, REGION } from './lib/firebase.js'

/** B1: create admins/{uid} on first call; later calls only refresh a non-empty name. */
export const ensureAdmin = onCall({ region: REGION }, async (request) => {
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
    tx.create(firestore.collection('auditLog').doc(), {
      quizId: null,
      actorUid: uid,
      action: 'admin_registered',
      before: null,
      after: { name, email },
      at: FieldValue.serverTimestamp(),
    })
  })
  return { uid }
})
