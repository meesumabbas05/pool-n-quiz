// D4: taking the quiz. All of these are public callables guarded by the attempt token.
import { FieldPath, FieldValue, Timestamp, type DocumentData } from 'firebase-admin/firestore'
import { onCall, type HttpsError } from 'firebase-functions/v2/https'
import {
  applyTabEvent,
  canonicalIndex,
  parseAttemptId,
  timeTakenSec,
  tokenMatches,
} from './lib/attempt-rules.js'
import { isInt, parseCredentials, parseTabTime } from './lib/candidate-input.js'
import { candidateRuntimeOptions } from './lib/candidate-options.js'
import { dataObject, fail, validationFailed, type FieldError } from './lib/errors.js'
import { expireAttempt, expirePatch, isExpired, tsMs } from './lib/expiry.js'
import { db } from './lib/firebase.js'
import { answerLimit, attemptRatePatch } from './lib/rate-limit.js'
import { submissionIdOf } from './lib/submission-id.js'
import { currentView } from './start-attempt.js'

const badToken = () => fail('permission-denied', 'bad_token', 'Invalid attempt token')
const attemptFinished = () =>
  fail('failed-precondition', 'attempt_finished', 'This attempt is over')

type Auth = { quizId: string; attemptId: string; token: string }

/** attemptId + attemptToken from callable data, or bad_token. Reads nothing. */
function parseAuth(data: Record<string, unknown>): Auth {
  const cred = parseCredentials(data)
  const parsed = cred ? parseAttemptId(cred.attemptId) : null
  if (!cred || !parsed) throw badToken()
  return { quizId: parsed.quizId, attemptId: cred.attemptId, token: cred.token }
}

const attemptRef = (a: Auth) => db().doc(`quizzes/${a.quizId}/attempts/${a.attemptId}`)

/** Duration of an attempt: its own, else the quiz's (attempts made by older code). */
async function durationOf(a: DocumentData, quizId: string): Promise<number> {
  if (typeof a.durationSec === 'number') return a.durationSec
  const q = await db().doc(`quizzes/${quizId}`).get()
  return typeof q.get('durationSec') === 'number' ? q.get('durationSec') : 0
}

const questionCount = (a: DocumentData) => (Array.isArray(a.questionIds) ? a.questionIds.length : 0)
const indexOf = (a: DocumentData) => (typeof a.currentIndex === 'number' ? a.currentIndex : 0)

export const getCurrentQuestion = onCall(candidateRuntimeOptions(), async (request) => {
  const auth = parseAuth(dataObject(request))
  const ref = attemptRef(auth)
  const a = (await ref.get()).data()
  if (!a || !tokenMatches(a.attemptTokenHash, auth.token)) throw badToken()
  const now = Date.now()
  if (a.status === 'void') return { status: 'void', rejectedPending: a.rejectedPending === true }
  if (a.status === 'submitted' || a.status === 'timed_out') {
    return { status: a.status as string, submissionId: submissionIdOf(a) }
  }
  if (a.status !== 'in_progress') return { status: a.status as string }
  if (isExpired(a, now)) {
    await expireAttempt(ref, now, await durationOf(a, auth.quizId))
    return { status: 'timed_out', submissionId: submissionIdOf(a) }
  }
  return {
    status: 'in_progress',
    deadlineAt: tsMs(a.deadlineAt) ?? 0,
    serverNow: Date.now(),
    questionCount: questionCount(a),
    questionIndex: indexOf(a),
    // null once every question is answered: only submitting is left
    question: await currentView(auth.quizId, a, now),
  }
})

type SaveOutcome =
  | { kind: 'error'; error: HttpsError }
  | { kind: 'deadline' }
  | { kind: 'saved'; a: DocumentData; next: number }

export const saveAnswer = onCall(candidateRuntimeOptions(), async (request) => {
  const data = dataObject(request)
  const auth = parseAuth(data)
  const { questionIndex, selectedIndex } = data
  const ref = attemptRef(auth)

  // One attempt read and one attempt write (the rate counter rides on the attempt doc).
  const outcome = await db().runTransaction(async (tx): Promise<SaveOutcome> => {
    const now = Date.now()
    const a = (await tx.get(ref)).data()
    if (!a || !tokenMatches(a.attemptTokenHash, auth.token)) throw badToken()
    if (a.status !== 'in_progress') throw attemptFinished()
    // From here on every request is counted, including the ones refused below.
    const rate = attemptRatePatch(a, answerLimit(), now)
    const refuse = (code: string, detail: 'invalid-argument' | 'failed-precondition') => {
      tx.update(ref, rate)
      return { kind: 'error', error: fail(detail, code, code) } as SaveOutcome
    }

    if (isExpired(a, now)) {
      tx.update(ref, {
        ...expirePatch(a, typeof a.durationSec === 'number' ? a.durationSec : 0),
        ...rate,
      })
      return { kind: 'deadline' }
    }
    const ids: string[] = Array.isArray(a.questionIds) ? a.questionIds : []
    const cur = indexOf(a)
    if (!isInt(questionIndex)) return refuse('not_current_question', 'failed-precondition')

    if (questionIndex === cur && cur < ids.length) {
      const qid = ids[cur]!
      const canon = canonicalIndex(a.optionOrder?.[qid] ?? [], selectedIndex)
      if (canon === 'invalid') return refuse('selected_invalid', 'invalid-argument')
      tx.update(
        ref,
        new FieldPath('answers', qid),
        { selectedIndex: canon, answeredAt: Timestamp.fromMillis(now) },
        'currentIndex',
        cur + 1,
        'rateMinute',
        rate.rateMinute,
        'rateCount',
        rate.rateCount,
      )
      return { kind: 'saved', a, next: cur + 1 }
    }
    if (questionIndex === cur - 1 && cur >= 1) {
      // Idempotent retry of the answer just given (the response may have been lost).
      const prev = ids[cur - 1]!
      const canon = canonicalIndex(a.optionOrder?.[prev] ?? [], selectedIndex)
      if (canon === 'invalid') return refuse('selected_invalid', 'invalid-argument')
      const stored = a.answers?.[prev]
      if (stored && stored.selectedIndex === canon) {
        tx.update(ref, rate)
        return { kind: 'saved', a, next: cur }
      }
    }
    return refuse('not_current_question', 'failed-precondition')
  })

  if (outcome.kind === 'error') throw outcome.error
  if (outcome.kind === 'deadline') {
    throw fail('failed-precondition', 'deadline_passed', 'The time for this attempt is over')
  }
  const { a, next } = outcome
  if (next >= questionCount(a)) return { status: 'last_answered' as const }
  const now = Date.now()
  return {
    status: 'in_progress' as const,
    questionIndex: next,
    question: await currentView(auth.quizId, { ...a, currentIndex: next }, now),
    deadlineAt: tsMs(a.deadlineAt) ?? 0,
    serverNow: now,
    questionCount: questionCount(a),
  }
})

/** The fields a normal submit writes. */
function submitPatch(a: DocumentData, now: number, durationSec: number) {
  const started = tsMs(a.startedAt) ?? now
  return {
    status: 'submitted',
    submittedAt: Timestamp.fromMillis(now),
    timeTakenSec: timeTakenSec(started, now, durationSec),
  }
}

export const submitAttempt = onCall(candidateRuntimeOptions(), async (request) => {
  const auth = parseAuth(dataObject(request))
  const ref = attemptRef(auth)
  return db().runTransaction(async (tx) => {
    const now = Date.now()
    const a = (await tx.get(ref)).data()
    if (!a || !tokenMatches(a.attemptTokenHash, auth.token)) throw badToken()
    const submissionId = submissionIdOf(a)
    if (a.status === 'submitted' || a.status === 'timed_out') {
      return { status: a.status as string, submissionId }
    }
    if (a.status !== 'in_progress') throw attemptFinished()
    const duration = await durationOf(a, auth.quizId)
    if (isExpired(a, now)) {
      tx.update(ref, expirePatch(a, duration))
      return { status: 'timed_out', submissionId }
    }
    tx.update(ref, submitPatch(a, now, duration))
    return { status: 'submitted', submissionId }
  })
})

type TabOutcome =
  | { kind: 'finished' }
  | { kind: 'error'; error: HttpsError }
  | { kind: 'logged'; count: number; auto: boolean; submissionId: string | null }

export const logTabEvent = onCall(candidateRuntimeOptions(), async (request) => {
  const data = dataObject(request)
  const auth = parseAuth(data)
  const leftAt = parseTabTime(data.leftAt)
  const returnedAt = parseTabTime(data.returnedAt)
  const errors: FieldError[] = []
  if (leftAt === null) errors.push({ field: 'leftAt', code: 'type_invalid' })
  if (returnedAt === null) errors.push({ field: 'returnedAt', code: 'type_invalid' })
  if (errors.length > 0 || leftAt === null || returnedAt === null) throw validationFailed(errors)

  const ref = attemptRef(auth)
  const quizRef = db().doc(`quizzes/${auth.quizId}`)
  const outcome = await db().runTransaction(async (tx): Promise<TabOutcome> => {
    const now = Date.now()
    const [snap, quizSnap] = await tx.getAll(ref, quizRef)
    const a = snap!.data()
    if (!a || !tokenMatches(a.attemptTokenHash, auth.token)) throw badToken()
    if (a.status !== 'in_progress') throw attemptFinished()
    const rate = attemptRatePatch(a, answerLimit(), now)
    const duration =
      typeof a.durationSec === 'number'
        ? a.durationSec
        : typeof quizSnap!.get('durationSec') === 'number'
          ? (quizSnap!.get('durationSec') as number)
          : 0
    if (isExpired(a, now)) {
      tx.update(ref, { ...expirePatch(a, duration), ...rate })
      return { kind: 'finished' }
    }

    const state = applyTabEvent(
      {
        tabEvents: Array.isArray(a.tabEvents) ? a.tabEvents : [],
        tabSwitchCount: typeof a.tabSwitchCount === 'number' ? a.tabSwitchCount : 0,
        tabAwayMs: typeof a.tabAwayMs === 'number' ? a.tabAwayMs : 0,
      },
      { leftAt, returnedAt },
      duration,
    )
    const limit = (quizSnap!.get('display.autoSubmitAfterSwitches') ?? 0) as unknown
    const auto = typeof limit === 'number' && limit > 0 && state.tabSwitchCount >= limit
    tx.update(ref, {
      ...rate,
      ...(state.tabEvents.length !== (a.tabEvents?.length ?? 0)
        ? { tabEvents: state.tabEvents }
        : {}),
      tabSwitchCount: state.tabSwitchCount,
      tabAwayMs: state.tabAwayMs,
      ...(auto
        ? {
            ...submitPatch(a, now, duration),
            flags: FieldValue.arrayUnion('auto_submitted_switches'),
          }
        : {}),
    })
    return {
      kind: 'logged',
      count: state.tabSwitchCount,
      auto,
      submissionId: submissionIdOf(a),
    }
  })

  if (outcome.kind === 'finished') throw attemptFinished()
  if (outcome.kind === 'error') throw outcome.error
  return {
    tabSwitchCount: outcome.count,
    autoSubmitted: outcome.auto,
    // I4: a response that reports the attempt finished carries its ID (null for old attempts)
    ...(outcome.auto ? { submissionId: outcome.submissionId } : {}),
  }
})
