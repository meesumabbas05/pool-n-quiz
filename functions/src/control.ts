// Stage F §F2: admin control of attempts and candidates (owner only, audited atomically).
import { FieldValue, type Transaction } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { attemptIdFor, isDocId, readBoolean, readText } from './lib/control-input.js'
import { auditInTx } from './lib/audit.js'
import { dataObject, fail, requireAuth, validationFailed, type FieldError } from './lib/errors.js'
import { db } from './lib/firebase.js'
import { adminQuiz, requireQuizId, verifiedOf } from './lib/quiz-access.js'

const attemptNotFound = () => fail('not-found', 'attempt_not_found', 'Attempt not found')
const candidateNotFound = () => fail('not-found', 'candidate_not_found', 'Candidate not found')

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

/** Reads an attempt of this quiz inside the transaction, or throws attempt_not_found. */
async function readAttempt(tx: Transaction, quizId: string, raw: unknown) {
  const attemptId = attemptIdFor(quizId, raw)
  if (attemptId === null) throw attemptNotFound()
  const ref = db().doc(`quizzes/${quizId}/attempts/${attemptId}`)
  const snap = await tx.get(ref)
  if (!snap.exists) throw attemptNotFound()
  return { ref, attemptId, data: snap.data()! }
}

/** Reads a candidate of this quiz inside the transaction, or throws candidate_not_found. */
async function readCandidate(tx: Transaction, quizId: string, raw: unknown) {
  if (!isDocId(raw)) throw candidateNotFound()
  const ref = db().doc(`quizzes/${quizId}/candidates/${raw}`)
  const snap = await tx.get(ref)
  if (!snap.exists) throw candidateNotFound()
  return { ref, candidateKey: raw, data: snap.data()! }
}

/** What an audit entry records about a stored disqualification (timestamps become epoch ms). */
function dqAudit(v: unknown): { reason: unknown; by: unknown } | null {
  return isObj(v) ? { reason: v.reason ?? null, by: v.by ?? null } : null
}

export const decidePending = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)

  const status = await db().runTransaction(async (tx) => {
    await adminQuiz(tx, quizId, uid, verifiedOf(request))
    const errors: FieldError[] = []
    const d = data.decision
    if (d !== 'approve' && d !== 'reject') {
      const odd = d !== undefined && d !== null && typeof d !== 'string'
      errors.push({ field: 'decision', code: odd ? 'type_invalid' : 'decision_invalid' })
    }
    const note = readText(data, 'note', 'note_too_long', errors)
    if (errors.length > 0) throw validationFailed(errors)

    const attempt = await readAttempt(tx, quizId, data.attemptId)
    const before = attempt.data.status
    if (before !== 'pending') {
      throw fail('failed-precondition', 'not_pending', 'The attempt is not waiting for approval')
    }
    const approve = d === 'approve'
    const decisionNote = note === undefined || note === '' ? null : note
    const after = approve ? 'approved' : 'void'
    tx.update(attempt.ref, {
      status: after,
      decidedBy: uid,
      decidedAt: FieldValue.serverTimestamp(),
      decisionNote,
      ...(approve ? {} : { voidReason: decisionNote ?? 'rejected', rejectedPending: true }),
    })
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: approve ? 'pending_approved' : 'pending_rejected',
      before: { attemptId: attempt.attemptId, status: before },
      after: { attemptId: attempt.attemptId, status: after, decisionNote },
    })
    return after
  })
  return { status }
})

export const grantExtraAttempt = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)

  const extraAttemptsGranted = await db().runTransaction(async (tx) => {
    await adminQuiz(tx, quizId, uid, verifiedOf(request))
    const cand = await readCandidate(tx, quizId, data.candidateKey)
    const granted = cand.data.extraAttemptsGranted
    const before = typeof granted === 'number' && Number.isFinite(granted) ? granted : 0
    tx.update(cand.ref, { extraAttemptsGranted: before + 1 })
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: 'extra_attempt_granted',
      before: { candidateKey: cand.candidateKey, extraAttemptsGranted: before },
      after: { candidateKey: cand.candidateKey, extraAttemptsGranted: before + 1 },
    })
    return before + 1
  })
  return { extraAttemptsGranted }
})

export const voidAttempt = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)

  await db().runTransaction(async (tx) => {
    await adminQuiz(tx, quizId, uid, verifiedOf(request))
    const errors: FieldError[] = []
    const reason = readText(data, 'reason', 'reason_too_long', errors)
    if (errors.length === 0 && (reason === undefined || reason === '')) {
      errors.push({ field: 'reason', code: 'reason_required' })
    }
    if (errors.length > 0) throw validationFailed(errors)

    const attempt = await readAttempt(tx, quizId, data.attemptId)
    // Already void (including a rejected pending one): nothing to change, nothing to audit.
    if (attempt.data.status === 'void') return
    // A pending attempt has already made its key known to the phone; voiding it would let the
    // same person start without approval. It must be decided with decidePending instead.
    if (attempt.data.status === 'pending') {
      throw fail('failed-precondition', 'not_voidable', 'Use decidePending for a pending attempt')
    }
    tx.update(attempt.ref, {
      status: 'void',
      voidReason: reason,
      voidedBy: uid,
      voidedAt: FieldValue.serverTimestamp(),
    })
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: 'attempt_voided',
      before: { attemptId: attempt.attemptId, status: attempt.data.status },
      after: { attemptId: attempt.attemptId, status: 'void', reason },
    })
  })
  return { ok: true as const }
})

export const setDisqualified = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)

  await db().runTransaction(async (tx) => {
    await adminQuiz(tx, quizId, uid, verifiedOf(request))
    const errors: FieldError[] = []
    const disqualified = readBoolean(data, 'disqualified', errors)
    const reason = readText(data, 'reason', 'reason_too_long', errors)
    if (errors.length === 0 && disqualified === true && (reason === undefined || reason === '')) {
      errors.push({ field: 'reason', code: 'reason_required' })
    }

    const t = data.target
    const present = (v: unknown) => v !== undefined && v !== null
    let byAttempt = false
    if (t !== undefined && t !== null && !isObj(t)) {
      errors.push({ field: 'target', code: 'type_invalid' })
    } else if (!isObj(t) || present(t.attemptId) === present(t.candidateKey)) {
      errors.push({ field: 'target', code: 'target_invalid' })
    } else byAttempt = present(t.attemptId)
    if (errors.length > 0) throw validationFailed(errors)
    const target = t as Record<string, unknown>

    const { ref, current, subject } = byAttempt
      ? await readAttempt(tx, quizId, target.attemptId).then((a) => ({
          ref: a.ref,
          current: a.data.disqualified,
          subject: { attemptId: a.attemptId },
        }))
      : await readCandidate(tx, quizId, target.candidateKey).then((c) => ({
          ref: c.ref,
          current: c.data.disqualified,
          subject: { candidateKey: c.candidateKey },
        }))

    const prev = dqAudit(current)
    if (disqualified) {
      tx.update(ref, {
        disqualified: { reason, by: uid, at: FieldValue.serverTimestamp() },
      })
    } else {
      tx.update(ref, { disqualified: null })
    }
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: !disqualified
        ? 'disqualification_undone'
        : byAttempt
          ? 'attempt_disqualified'
          : 'candidate_disqualified',
      before: { ...subject, reason: prev?.reason ?? null, by: prev?.by ?? null },
      after: disqualified
        ? { ...subject, reason, by: uid }
        : { ...subject, reason: null, by: null },
    })
  })
  return { ok: true as const }
})
