import { randomInt } from 'node:crypto'
import {
  FieldValue,
  Timestamp,
  type DocumentData,
  type DocumentReference,
  type DocumentSnapshot,
} from 'firebase-admin/firestore'
import { logger } from 'firebase-functions'
import { onCall, type HttpsError } from 'firebase-functions/v2/https'
import { assignQuestions, candidateKey, shuffledOrder, type Lang } from '@quiz/shared'
import {
  hashToken,
  makeAttemptId,
  newAttemptToken,
  parseAttemptId,
  tokenMatches,
} from './lib/attempt-rules.js'
import { bankCache } from './lib/bank.js'
import {
  parseCredentials,
  parseDob,
  parseIdentity,
  parseSlug,
  type Identity,
} from './lib/candidate-input.js'
import { candidateRuntimeOptions } from './lib/candidate-options.js'
import { dataObject, fail, validationFailed } from './lib/errors.js'
import { expireAttempt, expirePatch, isExpired, tsMs } from './lib/expiry.js'
import { db } from './lib/firebase.js'
import { openStateOf } from './lib/open-state.js'
import {
  hasLanguage,
  toQuestionView,
  type BankQuestion,
  type QuestionView,
} from './lib/question-view.js'
import { quizBySlug, quizNotFound } from './lib/quiz-lookup.js'
import { limitStart } from './lib/rate-limit.js'
import { newSubmissionId, submissionIdOf, todayInKarachi } from './lib/submission-id.js'

const ALL_LANGS: readonly Lang[] = ['ur', 'en', 'ro']
const rng = () => randomInt(0, 2 ** 32) / 2 ** 32

/** The question the attempt is on, from the per-instance bank cache; null once all are answered. */
export async function currentView(
  quizId: string,
  a: DocumentData,
  now: number,
): Promise<QuestionView | null> {
  const ids: string[] = Array.isArray(a.questionIds) ? a.questionIds : []
  const index = typeof a.currentIndex === 'number' ? a.currentIndex : 0
  const id = ids[index]
  if (id === undefined) return null
  const q = await bankCache.lookup(quizId, id, now)
  if (!q) throw fail('failed-precondition', 'question_unavailable', 'A question is unavailable')
  const order: number[] = a.optionOrder?.[id] ?? []
  return toQuestionView(q, a.language as Lang, order)
}

type TokenOutcome =
  | { kind: 'ignore' }
  | { kind: 'resume'; data: DocumentData }
  | { kind: 'pending'; data: DocumentData }
  | { kind: 'approved'; attemptId: string; data: DocumentData }

/** Step 2: what the presented attempt token says. An invalid token is simply ignored. */
async function checkToken(
  quizId: string,
  durationSec: number,
  cred: { attemptId: string; token: string },
  now: number,
): Promise<TokenOutcome> {
  const parsed = parseAttemptId(cred.attemptId)
  if (!parsed || parsed.quizId !== quizId) return { kind: 'ignore' }
  const ref = db().doc(`quizzes/${quizId}/attempts/${cred.attemptId}`)
  const snap = await ref.get()
  const a = snap.data()
  if (!a || !tokenMatches(a.attemptTokenHash, cred.token)) return { kind: 'ignore' }
  switch (a.status) {
    case 'in_progress':
      if (!isExpired(a, now)) return { kind: 'resume', data: a }
      await expireAttempt(ref, now, durationSec)
      return { kind: 'ignore' }
    case 'pending':
      return { kind: 'pending', data: a }
    case 'approved':
      return { kind: 'approved', attemptId: cred.attemptId, data: a }
    default:
      return { kind: 'ignore' }
  }
}

type TxResult =
  | { kind: 'error'; error: HttpsError }
  | { kind: 'pending'; attemptId: string; token: string; submissionId: string | null }
  | {
      kind: 'started'
      attemptId: string
      token: string
      submissionId: string | null
      deadlineMs: number
      count: number
      first: BankQuestion
      order: number[]
      lang: Lang
    }

export const startAttempt = onCall(candidateRuntimeOptions(), async (request): Promise<unknown> => {
  const data = dataObject(request)
  await limitStart(request, Date.now())

  // 1. the quiz
  const slug = parseSlug(data.slug)
  if (slug === null) throw quizNotFound()
  const quiz = await quizBySlug(slug)
  if (!quiz) throw quizNotFound()
  const quizId = quiz.quizId
  const quizData = quiz.data
  const durationSec = typeof quizData.durationSec === 'number' ? quizData.durationSec : 0

  // 2. a presented token: resume, pending again, or the approved attempt to start
  let approved: { attemptId: string; data: DocumentData } | null = null
  const cred = parseCredentials(data)
  if (cred) {
    const outcome = await checkToken(quizId, durationSec, cred, Date.now())
    if (outcome.kind === 'resume') {
      const a = outcome.data
      return {
        status: 'resumed',
        attemptId: cred.attemptId,
        attemptToken: cred.token,
        submissionId: submissionIdOf(a),
        deadlineAt: tsMs(a.deadlineAt) ?? 0,
        serverNow: Date.now(),
        questionCount: Array.isArray(a.questionIds) ? a.questionIds.length : 0,
        questionIndex: typeof a.currentIndex === 'number' ? a.currentIndex : 0,
        question: await currentView(quizId, a, Date.now()),
      }
    }
    if (outcome.kind === 'pending') {
      return {
        status: 'pending',
        attemptId: cred.attemptId,
        attemptToken: cred.token,
        submissionId: submissionIdOf(outcome.data),
      }
    }
    if (outcome.kind === 'approved') approved = outcome
  }

  // 3. open now? (new attempts only; resuming above works on a closed quiz)
  const open = await openStateOf(quizId, quizData, Date.now())
  if (!open.open) throw fail('failed-precondition', 'quiz_closed', 'This quiz is closed')

  // 4. language
  const enabled = ALL_LANGS.filter(
    (l) => Array.isArray(quizData.languages) && quizData.languages.includes(l),
  )
  let lang: Lang | undefined
  if (approved) {
    // The approved attempt keeps its own identity; the language is the one asked for now
    // when it is enabled, else the one it was created with.
    lang =
      enabled.find((l) => l === data.language) ?? enabled.find((l) => l === approved.data.language)
  } else {
    if (typeof data.language !== 'string') {
      throw validationFailed([{ field: 'language', code: 'type_invalid' }])
    }
    lang = enabled.find((l) => l === data.language)
  }
  if (!lang) throw fail('invalid-argument', 'language_not_enabled', 'Language not enabled')

  // 5. identity (an approved attempt already has its own)
  let identity: Identity | null = null
  let dob: string | null = null
  if (!approved) {
    const rules = (quizData.rules ?? {}) as Record<string, unknown>
    const parsed = parseIdentity(data, rules.defaultCountryCode)
    const parsedDob = parseDob(data, todayInKarachi(Date.now()))
    if (!parsed.ok || !parsedDob.ok) {
      throw validationFailed([
        ...(parsed.ok ? [] : parsed.errors),
        ...(parsedDob.ok ? [] : [parsedDob.error]),
      ])
    }
    identity = parsed.value
    dob = parsedDob.dob
  }

  // 6 + 7. one transaction
  const bank = await bankCache.get(quizId, Date.now())
  const result = await runStart({
    bank,
    quizId,
    quizData,
    durationSec,
    lang,
    windowId: open.windowId,
    identity,
    dob,
    approved,
  })
  if (result.kind === 'error') throw result.error
  if (result.kind === 'pending') {
    return {
      status: 'pending',
      attemptId: result.attemptId,
      attemptToken: result.token,
      submissionId: result.submissionId,
    }
  }
  return {
    status: 'started',
    attemptId: result.attemptId,
    attemptToken: result.token,
    submissionId: result.submissionId,
    deadlineAt: result.deadlineMs,
    serverNow: Date.now(),
    questionCount: result.count,
    questionIndex: 0,
    question: toQuestionView(result.first, result.lang, result.order),
  }
})

export type StartParams = {
  quizId: string
  quizData: DocumentData
  durationSec: number
  lang: Lang
  windowId: string | null
  identity: Identity | null
  /** The typed date of birth (YYYY-MM-DD); null when starting from an approved attempt. */
  dob?: string | null
  approved: { attemptId: string; data: DocumentData } | null
  /** The quiz's bank from the per-instance cache, loaded before the transaction opens (D7). */
  bank: Map<string, BankQuestion>
}

/** Rounds of the optimistic pre-read / transaction loop before the start answers `busy` (G7.2). */
export const MAX_START_ROUNDS = 5

type Stale = { kind: 'stale' }

/**
 * D3 steps 6-7. The candidate's attempts are found by a query BEFORE the transaction (a query
 * inside it would lock the whole attempts collection in the emulator and make simultaneous
 * starts deadlock). The transaction re-reads `candidates/{key}`, which every attempt-creating
 * path also writes: if it differs from the pre-read, an attempt may have been created in
 * between, so the step is repeated (at most MAX_START_ROUNDS, then `busy`). After a committed
 * start of an unlocked quiz the quiz is locked outside the transaction (G7.2).
 */
export async function runStart(p: StartParams): Promise<TxResult> {
  const firestore = db()
  const quizRef = firestore.doc(`quizzes/${p.quizId}`)
  const attemptsCol = quizRef.collection('attempts')
  for (let round = 0; round < MAX_START_ROUNDS; round++) {
    let key: string
    let phoneNorm: string
    if (p.approved) {
      const own = await attemptsCol.doc(p.approved.attemptId).get()
      key = String(own.get('candidateKey') ?? '')
      phoneNorm = String(own.get('phoneNorm') ?? '')
      if (key === '' || phoneNorm === '') {
        throw fail(
          'failed-precondition',
          'already_attempted',
          'This attempt can no longer be started',
        )
      }
    } else {
      phoneNorm = p.identity!.phoneNorm
      key = await candidateKey(phoneNorm, p.identity!.nameNorm, p.identity!.fatherNorm)
    }
    const candRef = quizRef.collection('candidates').doc(key)
    const pre = await candRef.get()
    const found = await attemptsCol.where('candidateKey', '==', key).get()
    const result = await runStartOnce(
      p,
      key,
      phoneNorm,
      pre,
      found.docs.map((d) => d.ref),
    )
    if (result.kind === 'stale') continue
    if (result.kind === 'started' && p.quizData.lockedAt == null) await lockQuiz(quizRef)
    return result
  }
  throw fail('failed-precondition', 'busy', 'The quiz is busy, try again in a moment')
}

/** Sets `lockedAt` once, guarded by the read's update time. Failures are logged and ignored. */
async function lockQuiz(quizRef: DocumentReference): Promise<void> {
  try {
    const snap = await quizRef.get()
    if (!snap.exists || snap.get('lockedAt') != null) return
    await quizRef.update(
      { lockedAt: FieldValue.serverTimestamp() },
      { lastUpdateTime: snap.updateTime! },
    )
  } catch (e) {
    logger.warn('lockQuiz failed; the next start tries again', e)
  }
}

async function runStartOnce(
  p: StartParams,
  key: string,
  phoneNorm: string,
  pre: DocumentSnapshot,
  attemptRefs: DocumentReference[],
): Promise<TxResult | Stale> {
  const firestore = db()
  const quizRef = firestore.doc(`quizzes/${p.quizId}`)
  const attemptsCol = quizRef.collection('attempts')
  const rules = (p.quizData.rules ?? {}) as Record<string, unknown>
  const candRef = quizRef.collection('candidates').doc(key)
  const phoneRef = quizRef.collection('phones').doc(phoneNorm)

  return firestore.runTransaction(async (tx): Promise<TxResult | Stale> => {
    // ---- reads ----
    const snaps = await tx.getAll(candRef, phoneRef, ...attemptRefs)
    const candSnap = snaps[0]!
    const phoneSnap = snaps[1]!
    const attemptSnaps = snaps.slice(2)
    if (
      candSnap.exists !== pre.exists ||
      !(
        candSnap.updateTime === pre.updateTime ||
        (candSnap.updateTime?.isEqual(pre.updateTime as Timestamp) ?? false)
      )
    ) {
      return { kind: 'stale' }
    }

    // ---- decide (step 6) ----
    const now = Date.now()
    const docs = attemptSnaps
      .filter((d) => d.exists)
      .map((d) => ({ ref: d.ref, id: d.id, data: d.data()! }))
    let finished = 0
    // D11.5: a finished (submitted or timed out) non-void attempt wins over any void one.
    let hasValidFinished = false
    // The most recent used attempt (submitted, timed out or a rejected pending one).
    let lastUsed: { at: number; id: string; kind: 'rejected' | 'void' | 'other' } | null = null
    const markUsed = (
      d: { id: string; data: DocumentData },
      kind: 'rejected' | 'void' | 'other',
    ) => {
      finished++
      if (kind === 'other') hasValidFinished = true
      const at = usedAt(d.data)
      if (!lastUsed || at > lastUsed.at || (at === lastUsed.at && d.id > lastUsed.id)) {
        lastUsed = { at, id: d.id, kind }
      }
    }
    // D11.3: a redo needs an earlier attempt that actually started.
    const hasStarted = docs.some((d) => tsMs(d.data.startedAt) != null)
    let expiredWritten = false
    let inProgress = false
    const pending: typeof docs = []
    const approvedDocs: typeof docs = []
    for (const d of docs) {
      const status = d.data.status
      if (status === 'in_progress') {
        if (isExpired(d.data, now)) {
          tx.update(d.ref, expirePatch(d.data, p.durationSec))
          expiredWritten = true
          markUsed(d, 'other')
        } else inProgress = true
      } else if (status === 'submitted' || status === 'timed_out') markUsed(d, 'other')
      // D11.1: every void attempt uses up the candidate's attempt (a rejected pending one
      // too, else the phone, which knows the key, could simply start again).
      else if (status === 'void') markUsed(d, d.data.rejectedPending === true ? 'rejected' : 'void')
      else if (status === 'pending') pending.push(d)
      else if (status === 'approved') approvedDocs.push(d)
    }
    // After a write (the time-out above) an error is returned so the write still commits.
    const refuse = (code: string, message: string): TxResult => {
      const error = fail('failed-precondition', code, message)
      if (expiredWritten) return { kind: 'error', error }
      throw error
    }
    if (inProgress) {
      return refuse('attempt_in_progress_elsewhere', 'An attempt for this candidate is in progress')
    }
    if (pending.length > 0)
      return refuse('pending_approval', 'This attempt is waiting for approval')

    const granted = candSnap.get('extraAttemptsGranted')
    const extra = typeof granted === 'number' ? granted : 0
    const toStart = p.approved
      ? approvedDocs.find((d) => d.id === p.approved!.attemptId)
      : [...approvedDocs].sort((a, b) => (a.id < b.id ? -1 : 1))[0]
    if (p.approved && !toStart) {
      return refuse('already_attempted', 'This attempt can no longer be started')
    }
    if (!toStart && finished >= 1 + extra) {
      const kind = hasValidFinished ? 'other' : (lastUsed as { kind: string } | null)?.kind
      if (kind === 'rejected') return refuse('pending_rejected', 'This request was rejected')
      if (kind === 'void') return refuse('attempt_voided', 'This attempt was cancelled')
      return refuse('already_attempted', 'This candidate has already attempted this quiz')
    }

    const storedKeys = phoneSnap.get('candidateKeys')
    const known: string[] = Array.isArray(storedKeys) ? storedKeys : []
    const seen: Record<string, number> = { ...(phoneSnap.get('seenCounts') ?? {}) }
    const keys = known.includes(key) ? known : [...known, key]
    const token = newAttemptToken()
    const tokenHash = hashToken(token)

    const writeCandidate = () => {
      if (!p.identity) return
      const i = p.identity
      tx.set(
        candRef,
        {
          candidateKey: key,
          // Always changes, so every attempt-creating start moves the document's update time
          // and a racing start sees it as stale (Firestore keeps the old time for a no-op write).
          startSeq: FieldValue.increment(1),
          phoneNorm,
          nameNorm: i.nameNorm,
          fatherNorm: i.fatherNorm,
          name: i.name,
          fatherName: i.fatherName,
          ...(i.backupPhone ? { backupPhone: i.backupPhone } : {}),
          ...(i.email ? { email: i.email } : {}),
          ...(p.dob ? { dob: p.dob } : {}),
          ...(candSnap.exists
            ? {}
            : { extraAttemptsGranted: 0, createdAt: FieldValue.serverTimestamp() }),
        },
        { merge: true },
      )
    }

    // ---- phone rule (FR-16, FR-17): a new name on a phone that already has one ----
    if (!toStart && !known.includes(key) && known.length > 0) {
      const limit = typeof rules.autoNamesPerPhone === 'number' ? rules.autoNamesPerPhone : 3
      if (rules.newNameOnSamePhone === 'approval' || known.length >= limit) {
        const attemptId = makeAttemptId(p.quizId, attemptsCol.doc().id)
        const submissionId = newSubmissionId()
        tx.create(attemptsCol.doc(attemptId), {
          ...blankAttempt(key, phoneNorm, p.lang, tokenHash, p.durationSec),
          status: 'pending',
          submissionId,
          ...(p.dob ? { dob: p.dob } : {}),
        })
        writeCandidate()
        tx.set(phoneRef, { phoneNorm, candidateKeys: keys, seenCounts: seen })
        return { kind: 'pending', attemptId, token, submissionId }
      }
    }

    // ---- start (step 7) ----
    const all = p.bank
    const usable = [...all.values()].filter((q) => q.active && hasLanguage(q, p.lang))
    let assigned: { questionIds: string[]; reusedCategoryIds: string[] }
    try {
      assigned = assignQuestions({
        categories: p.quizData.categories,
        bank: usable.map((q) => ({ id: q.id, categoryId: q.categoryId, active: q.active })),
        seenCounts: seen,
        rng,
      })
    } catch (e) {
      if (e instanceof Error && e.message === 'bank_too_small') {
        // The bank may have been topped up since it was cached: reload it for the next try.
        bankCache.invalidate(p.quizId)
        return refuse('bank_too_small', 'Not enough questions in the bank')
      }
      throw e
    }
    const display = (p.quizData.display ?? {}) as Record<string, unknown>
    const optionOrder: Record<string, number[]> = {}
    for (const id of assigned.questionIds) {
      const n = all.get(id)!.options[p.lang]!.length
      optionOrder[id] =
        display.shuffleOptions === true
          ? shuffledOrder(n, rng)
          : Array.from({ length: n }, (_, i) => i)
      seen[id] = (seen[id] ?? 0) + 1
    }
    const deadlineMs = now + p.durationSec * 1000
    const fields = {
      status: 'in_progress',
      language: p.lang,
      windowId: p.windowId,
      startedAt: Timestamp.fromMillis(now),
      deadlineAt: Timestamp.fromMillis(deadlineMs),
      questionIds: assigned.questionIds,
      optionOrder,
      currentIndex: 0,
      answers: {},
      flags: assigned.reusedCategoryIds.length > 0 ? ['bank_reused'] : [],
      isRedo: hasStarted,
      attemptTokenHash: tokenHash,
      durationSec: p.durationSec,
    }
    let attemptId: string
    let submissionId: string | null
    if (toStart) {
      // The pending attempt keeps its submission ID and DoB; an attempt from before Stage I has none.
      attemptId = toStart.id
      submissionId = submissionIdOf(toStart.data)
      tx.update(toStart.ref, fields)
    } else {
      attemptId = makeAttemptId(p.quizId, attemptsCol.doc().id)
      submissionId = newSubmissionId()
      tx.create(attemptsCol.doc(attemptId), {
        ...blankAttempt(key, phoneNorm, p.lang, tokenHash, p.durationSec),
        ...fields,
        submissionId,
        ...(p.dob ? { dob: p.dob } : {}),
      })
    }
    writeCandidate()
    tx.set(phoneRef, { phoneNorm, candidateKeys: keys, seenCounts: seen })
    const firstId = assigned.questionIds[0]!
    return {
      kind: 'started',
      attemptId,
      token,
      submissionId,
      deadlineMs,
      count: assigned.questionIds.length,
      first: all.get(firstId)!,
      order: optionOrder[firstId]!,
      lang: p.lang,
    }
  })
}

/**
 * When a used attempt was used: when it was submitted or timed out, else (void while running) when
 * it was voided, else when it started; a rejected pending one has none of those and falls to when
 * it was decided or created. A void attempt that had been submitted keeps its submit time, so
 * voiding an old finished attempt does not make it the most recent one.
 */
function usedAt(a: DocumentData): number {
  return (
    tsMs(a.submittedAt) ??
    tsMs(a.voidedAt) ??
    tsMs(a.startedAt) ??
    tsMs(a.decidedAt) ??
    tsMs(a.createdAt) ??
    0
  )
}

/** An attempt document with every field at its initial value (D3). */
function blankAttempt(
  key: string,
  phoneNorm: string,
  lang: Lang,
  tokenHash: string,
  durationSec: number,
) {
  return {
    candidateKey: key,
    phoneNorm,
    windowId: null as string | null,
    language: lang,
    status: 'pending',
    startedAt: null as Timestamp | null,
    deadlineAt: null as Timestamp | null,
    submittedAt: null as Timestamp | null,
    questionIds: [] as string[],
    optionOrder: {} as Record<string, number[]>,
    currentIndex: 0,
    answers: {},
    correctCount: 0,
    wrongCount: 0,
    unansweredCount: 0,
    timeTakenSec: null as number | null,
    tabEvents: [],
    tabSwitchCount: 0,
    tabAwayMs: 0,
    isRedo: false,
    flags: [] as string[],
    disqualified: null,
    attemptTokenHash: tokenHash,
    durationSec,
    createdAt: FieldValue.serverTimestamp(),
  }
}
