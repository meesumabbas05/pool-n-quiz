// D6: time-outs. An in-progress attempt more than 10 s past its deadline becomes timed_out.
import {
  Timestamp,
  type DocumentData,
  type DocumentReference,
  type Firestore,
} from 'firebase-admin/firestore'
import { GRACE_MS, isOverdue } from './attempt-rules.js'
import { db } from './firebase.js'

export const tsMs = (v: unknown): number | null => {
  const f = (v as { toMillis?: () => number } | null)?.toMillis
  return typeof f === 'function' ? (v as { toMillis: () => number }).toMillis() : null
}

/** True for an in-progress attempt whose deadline + grace has passed at `now`. */
export function isExpired(a: DocumentData | undefined, now: number): boolean {
  if (!a || a.status !== 'in_progress') return false
  const deadline = tsMs(a.deadlineAt)
  return deadline !== null && isOverdue(deadline, now)
}

/** The fields a time-out writes: submittedAt = deadlineAt, timeTakenSec = durationSec. */
export function expirePatch(a: DocumentData, quizDurationSec: number) {
  const duration = typeof a.durationSec === 'number' ? a.durationSec : quizDurationSec
  return { status: 'timed_out', submittedAt: a.deadlineAt as Timestamp, timeTakenSec: duration }
}

/**
 * Times one attempt out in its own transaction, re-reading it so a submit that raced ahead
 * wins. `quizDurationSec` is only used for attempts that do not carry their own duration.
 */
export async function expireAttempt(
  ref: DocumentReference,
  now: number,
  quizDurationSec: number,
): Promise<boolean> {
  return db().runTransaction(async (tx) => {
    const snap = await tx.get(ref)
    const a = snap.data()
    if (!a || !isExpired(a, now)) return false
    tx.update(ref, expirePatch(a, quizDurationSec))
    return true
  })
}

const PAGE = 400
const PARALLEL = 20

/**
 * D6: times out every in-progress attempt (in any quiz) whose deadline + 10 s is before
 * `now`; returns how many it expired. Also removes rate-limit counters past their expiry.
 */
export async function expireOverdueAttempts(now: number): Promise<number> {
  const firestore = db()
  const cutoff = Timestamp.fromMillis(now - GRACE_MS)
  const durations = new Map<string, number>()
  let expired = 0

  const durationOf = async (quizId: string) => {
    const known = durations.get(quizId)
    if (known !== undefined) return known
    const d = (await firestore.doc(`quizzes/${quizId}`).get()).get('durationSec')
    const n = typeof d === 'number' ? d : 0
    durations.set(quizId, n)
    return n
  }

  // Each pass handles one page; expired attempts leave the query, so it ends when none is left.
  for (;;) {
    const page = await firestore
      .collectionGroup('attempts')
      .where('status', '==', 'in_progress')
      .where('deadlineAt', '<', cutoff)
      .limit(PAGE)
      .get()
    if (page.empty) break
    let progressed = 0
    for (let i = 0; i < page.docs.length; i += PARALLEL) {
      const results = await Promise.all(
        page.docs.slice(i, i + PARALLEL).map(async (d) => {
          const quizId = d.ref.parent.parent!.id
          return expireAttempt(d.ref, now, await durationOf(quizId))
        }),
      )
      progressed += results.filter(Boolean).length
    }
    expired += progressed
    // Nothing changed (every one raced with a submit): stop rather than spin.
    if (progressed === 0 || page.size < PAGE) break
  }

  await purgeRateLimits(firestore, now)
  return expired
}

async function purgeRateLimits(firestore: Firestore, now: number): Promise<void> {
  for (;;) {
    const old = await firestore
      .collection('rateLimits')
      .where('expireAt', '<', Timestamp.fromMillis(now))
      .limit(PAGE)
      .get()
    if (old.empty) return
    const writer = firestore.bulkWriter()
    for (const d of old.docs) writer.delete(d.ref).catch(() => undefined)
    await writer.close()
    if (old.size < PAGE) return
  }
}
