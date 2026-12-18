import { Timestamp } from 'firebase-admin/firestore'
import { onCall } from 'firebase-functions/v2/https'
import { isValidQuestionId } from '@quiz/shared'
import { auditInTx } from './lib/audit.js'
import { dataObject, fail, requireAuth, validationFailed, type FieldError } from './lib/errors.js'
import { db } from './lib/firebase.js'
import { manualFromDoc, windowFromDoc } from './lib/open-state.js'
import { adminQuiz, requireQuizId, verifiedOf } from './lib/quiz-access.js'

const MAX_LABEL = 100
/** D0b: the longest "close after N hours". */
const MAX_CLOSE_AFTER_HOURS = 720
/** The range a Firestore Timestamp can hold (years 0001-9999); we only accept 1970 onwards. */
const MAX_MS = 253_402_300_799_999

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

type CleanWindow = { id: string | null; label: string | null; startAt: number; endAt: number }

/** D1 saveWindow input. Collects every problem; never throws on odd JSON. */
function parseWindow(raw: unknown): { window: CleanWindow | null; errors: FieldError[] } {
  if (!isObj(raw)) return { window: null, errors: [{ field: 'window', code: 'type_invalid' }] }
  const errors: FieldError[] = []

  let id: string | null = null
  if (raw.id !== undefined && raw.id !== null) {
    if (typeof raw.id !== 'string') errors.push({ field: 'window.id', code: 'type_invalid' })
    else if (!isValidQuestionId(raw.id)) errors.push({ field: 'window.id', code: 'id_invalid' })
    else id = raw.id
  }

  let label: string | null = null
  if (raw.label !== undefined && raw.label !== null) {
    if (typeof raw.label !== 'string') errors.push({ field: 'window.label', code: 'type_invalid' })
    else if (raw.label.trim().length > MAX_LABEL) {
      errors.push({ field: 'window.label', code: 'label_too_long' })
    } else label = raw.label.trim() === '' ? null : raw.label.trim()
  }

  const num = (v: unknown) => typeof v === 'number' && Number.isFinite(v)
  if (!num(raw.startAt)) errors.push({ field: 'window.startAt', code: 'type_invalid' })
  if (!num(raw.endAt)) errors.push({ field: 'window.endAt', code: 'type_invalid' })
  if (errors.length > 0) return { window: null, errors }

  const startAt = raw.startAt as number
  const endAt = raw.endAt as number
  const inRange = (n: number) => n >= 0 && n <= MAX_MS
  if (!inRange(startAt) || !inRange(endAt) || endAt <= startAt) {
    return { window: null, errors: [{ field: 'window', code: 'window_invalid' }] }
  }
  return { window: { id, label, startAt, endAt }, errors: [] }
}

/** A stored window as plain numbers, for audit entries. */
function windowAudit(id: string, d: Record<string, unknown> | undefined) {
  if (!d) return null
  const w = windowFromDoc(id, d)
  return w ? { id, label: w.label ?? null, startAt: w.startAt, endAt: w.endAt } : { id }
}

export const saveWindow = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const firestore = db()

  const windowId = await firestore.runTransaction(async (tx) => {
    await adminQuiz(tx, quizId, uid, verifiedOf(request))
    const parsed = parseWindow(data.window)
    if (!parsed.window) throw validationFailed(parsed.errors)
    const w = parsed.window
    const ref = w.id
      ? firestore.doc(`quizzes/${quizId}/windows/${w.id}`)
      : firestore.collection(`quizzes/${quizId}/windows`).doc()
    const before = await tx.get(ref)
    tx.set(ref, {
      label: w.label,
      startAt: Timestamp.fromMillis(w.startAt),
      endAt: Timestamp.fromMillis(w.endAt),
    })
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: 'window_saved',
      before: before.exists ? windowAudit(ref.id, before.data()) : null,
      after: { id: ref.id, label: w.label, startAt: w.startAt, endAt: w.endAt },
    })
    return ref.id
  })
  return { windowId }
})

export const deleteWindow = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)
  const windowId = data.windowId

  await db().runTransaction(async (tx) => {
    await adminQuiz(tx, quizId, uid, verifiedOf(request))
    if (typeof windowId !== 'string' || !isValidQuestionId(windowId)) {
      throw fail('not-found', 'window_not_found', 'Window not found')
    }
    const ref = db().doc(`quizzes/${quizId}/windows/${windowId}`)
    const snap = await tx.get(ref)
    if (!snap.exists) throw fail('not-found', 'window_not_found', 'Window not found')
    tx.delete(ref)
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action: 'window_deleted',
      before: windowAudit(windowId, snap.data()),
      after: null,
    })
  })
  return { ok: true as const }
})

export const setManualState = onCall(async (request) => {
  const uid = requireAuth(request)
  const data = dataObject(request)
  const quizId = requireQuizId(data)

  const manualState = await db().runTransaction(async (tx) => {
    const { ref, data: quiz } = await adminQuiz(tx, quizId, uid, verifiedOf(request))
    const state = data.state
    const errors: FieldError[] = []
    if (state !== 'open' && state !== 'closed' && state !== null) {
      errors.push({ field: 'state', code: 'state_invalid' })
    }
    const hours = data.closeAfterHours
    let closeAfter: number | null = null
    if (hours !== undefined && hours !== null) {
      if (
        typeof hours !== 'number' ||
        !Number.isFinite(hours) ||
        hours <= 0 ||
        hours > MAX_CLOSE_AFTER_HOURS
      ) {
        errors.push({ field: 'closeAfterHours', code: 'close_after_invalid' })
      } else closeAfter = hours
    }
    if (errors.length > 0) throw validationFailed(errors)

    const now = Date.now()
    const next =
      state === null
        ? { state: null, until: null, setAt: null }
        : {
            state: state as 'open' | 'closed',
            setAt: now,
            until: state === 'open' && closeAfter !== null ? now + closeAfter * 3_600_000 : null,
          }
    tx.update(ref, {
      manualState: {
        state: next.state,
        setAt: next.setAt === null ? null : Timestamp.fromMillis(next.setAt),
        until: next.until === null ? null : Timestamp.fromMillis(next.until),
      },
    })
    auditInTx(tx, {
      quizId,
      actorUid: uid,
      action:
        state === 'open' ? 'quiz_opened' : state === 'closed' ? 'quiz_closed' : 'manual_cleared',
      before: manualFromDoc(quiz.manualState),
      after: next,
    })
    return next
  })
  return { manualState }
})
