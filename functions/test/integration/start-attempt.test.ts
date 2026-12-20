/* eslint-disable @typescript-eslint/no-explicit-any */
import { createHash } from 'node:crypto'
import { Timestamp } from 'firebase-admin/firestore'
import { beforeEach, describe, expect, it } from 'vitest'
import { candidateKey, normalizeName, normalizePhone } from '@quiz/shared'
import { call, clearFirestore, db } from './helpers.js'
import {
  attemptDoc,
  errorOf,
  identity,
  letters,
  optionText,
  seedQuestion,
  seedQuiz,
  setState,
  start,
} from './attempt-helpers.js'

beforeEach(clearFirestore)

const callStart = (
  slug: string,
  id: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) => call('startAttempt', { slug, ...id, ...extra })

const keyOf = (id: any, cc = '92') =>
  candidateKey(normalizePhone(id.phone, cc)!, normalizeName(id.name), normalizeName(id.fatherName))

async function setStatus(quizId: string, attemptId: string, patch: Record<string, unknown>) {
  await db().doc(`quizzes/${quizId}/attempts/${attemptId}`).update(patch)
}

describe('startAttempt: steps 1, 3, 4 and 5 (lookup, open, language, identity)', () => {
  it('unknown, archived or malformed slugs are quiz_not_found', async () => {
    const q = await seedQuiz()
    await call('archiveQuiz', { quizId: q.quizId, archived: true }, q.owner.token)
    for (const slug of ['nope-nope', q.slug, '', 5, null, undefined, 'a/b', 'x'.repeat(101)]) {
      const r = await callStart(slug as string, identity())
      expect(errorOf(r)).toEqual({ status: 'NOT_FOUND', details: { code: 'quiz_not_found' } })
    }
  })

  it('a closed quiz refuses new attempts with quiz_closed', async () => {
    const q = await seedQuiz({ open: false })
    const r = await callStart(q.slug, identity())
    expect(errorOf(r)).toEqual({ status: 'FAILED_PRECONDITION', details: { code: 'quiz_closed' } })
    await setState(q.owner, q.quizId, 'closed')
    expect((await callStart(q.slug, identity())).error?.details).toEqual({ code: 'quiz_closed' })
  })

  it('a language the quiz has not enabled is language_not_enabled', async () => {
    const q = await seedQuiz()
    const r = await callStart(q.slug, identity({ language: 'ro' }))
    expect(errorOf(r)).toEqual({
      status: 'INVALID_ARGUMENT',
      details: { code: 'language_not_enabled' },
    })
    expect((await callStart(q.slug, identity({ language: 'xx' }))).error?.details).toEqual({
      code: 'language_not_enabled',
    })
  })

  it('reports every identity problem as validation_failed with the field', async () => {
    const q = await seedQuiz()
    const r = await callStart(q.slug, {
      language: 'ur',
      name: ' ',
      fatherName: '',
      phone: '12',
      backupPhone: 'zz',
      email: 'nope',
      dob: '2012-05-06',
    })
    expect(errorOf(r)).toEqual({
      status: 'INVALID_ARGUMENT',
      details: {
        code: 'validation_failed',
        errors: [
          { field: 'name', code: 'name_required' },
          { field: 'fatherName', code: 'father_name_required' },
          { field: 'phone', code: 'phone_invalid' },
          { field: 'backupPhone', code: 'backup_phone_invalid' },
          { field: 'email', code: 'email_invalid' },
        ],
      },
    })
  })

  it('rejects names that are not English letters, per field, and writes nothing (D10)', async () => {
    const q = await seedQuiz()
    const bad = await callStart(q.slug, identity({ name: 'علی', fatherName: 'Khan2' }))
    expect(errorOf(bad)).toEqual({
      status: 'INVALID_ARGUMENT',
      details: {
        code: 'validation_failed',
        errors: [
          { field: 'name', code: 'name_not_english' },
          { field: 'fatherName', code: 'father_name_not_english' },
        ],
      },
    })
    const onlyFather = await callStart(q.slug, identity({ fatherName: 'Zoë' }))
    expect((onlyFather.error!.details as any).errors).toEqual([
      { field: 'fatherName', code: 'father_name_not_english' },
    ])
    // empty input still reports *_required, not *_not_english
    const empty = await callStart(q.slug, identity({ name: '  ', fatherName: '' }))
    expect((empty.error!.details as any).errors).toEqual([
      { field: 'name', code: 'name_required' },
      { field: 'fatherName', code: 'father_name_required' },
    ])
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(0)
    expect((await db().collection(`quizzes/${q.quizId}/candidates`).get()).size).toBe(0)
    // allowed punctuation passes
    const ok = await callStart(q.slug, identity({ name: "Mary-Ann O'Neil", fatherName: 'M. Khan' }))
    expect((ok.result as any).status).toBe('started')
  })

  it('enforces the length limits and the JS types without ever answering internal', async () => {
    const q = await seedQuiz()
    const long = 'a'.repeat(101)
    const tooLong = await callStart(
      q.slug,
      identity({ name: long, fatherName: long, phone: '1'.repeat(31) }),
    )
    expect((tooLong.error!.details as any).errors).toEqual([
      { field: 'name', code: 'name_too_long' },
      { field: 'fatherName', code: 'father_name_too_long' },
      { field: 'phone', code: 'phone_invalid' },
    ])
    for (const [field, value] of [
      ['name', 5],
      ['fatherName', {}],
      ['phone', ['0300']],
      ['language', 7],
      ['email', true],
      ['backupPhone', {}],
    ] as const) {
      const r = await callStart(q.slug, identity({ [field]: value }))
      expect(r.error?.status).toBe('INVALID_ARGUMENT')
      expect(r.error?.details).toEqual({
        code: 'validation_failed',
        errors: [{ field, code: 'type_invalid' }],
      })
    }
    for (const body of [
      null,
      'x',
      5,
      [],
      { slug: q.slug },
      { slug: q.slug, attemptId: {}, attemptToken: [] },
    ]) {
      const r = await call('startAttempt', body)
      expect(r.error?.status).not.toBe('INTERNAL')
    }
  })
})

describe('startAttempt: a new attempt (step 7)', () => {
  it('returns the first question only, with no answer, and stores the attempt', async () => {
    const q = await seedQuiz()
    const id = identity()
    const before = Date.now()
    const s = await start(q.slug, id)
    expect(s.status).toBe('started')
    expect(s.questionCount).toBe(4)
    expect(s.questionIndex).toBe(0)
    expect(s.deadlineAt - s.serverNow).toBeGreaterThan(1199_000)
    expect(s.deadlineAt - s.serverNow).toBeLessThanOrEqual(1200_000)
    expect(s.serverNow).toBeGreaterThanOrEqual(before - 1000)
    expect(Object.keys(s).sort()).toEqual([
      'attemptId',
      'attemptToken',
      'deadlineAt',
      'question',
      'questionCount',
      'questionIndex',
      'serverNow',
      'status',
      'submissionId',
    ])
    expect(Object.keys(s.question).sort()).toEqual(['id', 'image', 'options', 'text'])
    expect(s.question.text).toBe(`ur:${s.question.id}`)
    expect(s.question.options).toHaveLength(4)
    expect(JSON.stringify(s)).not.toMatch(/correct/i)

    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(s.attemptId.startsWith(`${q.quizId}.`)).toBe(true)
    expect(a.status).toBe('in_progress')
    expect(a.language).toBe('ur')
    expect(a.questionIds).toHaveLength(4)
    expect(a.questionIds[0]).toBe(s.question.id)
    expect(new Set(a.questionIds).size).toBe(4)
    expect(a.currentIndex).toBe(0)
    expect(a.answers).toEqual({})
    expect(a).toMatchObject({
      correctCount: 0,
      wrongCount: 0,
      unansweredCount: 0,
      tabEvents: [],
      tabSwitchCount: 0,
      tabAwayMs: 0,
      flags: [],
      submittedAt: null,
      timeTakenSec: null,
      disqualified: null,
      isRedo: false,
      windowId: null,
    })
    expect(a.deadlineAt.toMillis() - a.startedAt.toMillis()).toBe(1200_000)
    expect(a.deadlineAt.toMillis()).toBe(s.deadlineAt)
    expect(a.candidateKey).toBe(await keyOf(id))
    expect(a.phoneNorm).toBe(normalizePhone(id.phone))
  })

  it('stores only a SHA-256 hash of the token, never the token', async () => {
    const q = await seedQuiz()
    const s = await start(q.slug, identity())
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.attemptTokenHash).toBe(createHash('sha256').update(s.attemptToken).digest('hex'))
    expect(JSON.stringify(a)).not.toContain(s.attemptToken)
  })

  it('picks the category counts from the active bank and only active questions', async () => {
    const q = await seedQuiz({ fiqh: 3, seerah: 1 })
    await seedQuestion(q.quizId, 'f-off', 'fiqh', 0, { active: false })
    await seedQuestion(q.quizId, 's-off', 'seerah', 0, { active: false })
    for (let i = 0; i < 5; i++) {
      const s = await start(q.slug, identity())
      const ids = (await attemptDoc(q.quizId, s.attemptId))!.questionIds as string[]
      expect(ids.filter((x) => x.startsWith('f') && x !== 'f-off').length).toBe(3)
      expect(ids.filter((x) => x.startsWith('s') && x !== 's-off').length).toBe(1)
      expect(ids).not.toContain('f-off')
      expect(ids).not.toContain('s-off')
    }
  })

  it('shuffles options per attempt and maps display positions back to canonical ones', async () => {
    const q = await seedQuiz()
    const seenOrders = new Set<string>()
    for (let i = 0; i < 12; i++) {
      const s = await start(q.slug, identity())
      const a = (await attemptDoc(q.quizId, s.attemptId))!
      const order: number[] = a.optionOrder[s.question.id]
      expect([...order].sort()).toEqual([0, 1, 2, 3])
      expect(s.question.options).toEqual(order.map((c) => optionText(s.question.id, 'ur', c)))
      seenOrders.add(order.join())
    }
    expect(seenOrders.size).toBeGreaterThan(1)
  })

  it('keeps the canonical option order when shuffleOptions is off', async () => {
    const q = await seedQuiz({
      config: {
        display: { shuffleOptions: false, autoSubmitAfterSwitches: 0, tabWarningText: {} },
      },
    })
    const s = await start(q.slug, identity())
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.optionOrder[s.question.id]).toEqual([0, 1, 2, 3])
    expect(s.question.options[0]).toBe(optionText(s.question.id, 'ur', 0))
  })

  it('serves text and options in the chosen language', async () => {
    const q = await seedQuiz()
    const s = await start(q.slug, identity({ language: 'en' }))
    expect(s.question.text).toBe(`en:${s.question.id}`)
    expect(s.question.options.every((o) => o.startsWith('en:'))).toBe(true)
  })

  it('writes the candidate and phone documents and locks the quiz', async () => {
    const q = await seedQuiz()
    expect((await db().doc(`quizzes/${q.quizId}`).get()).data()!.lockedAt).toBeNull()
    const id = identity({
      backupPhone: '0321 7654321',
      email: 'a@b.co',
      name: '  Ali  ',
      fatherName: 'Khan',
    })
    const s = await start(q.slug, id)
    const key = await keyOf(id)
    const cand = (await db().doc(`quizzes/${q.quizId}/candidates/${key}`).get()).data()!
    expect(cand).toMatchObject({
      phoneNorm: normalizePhone(id.phone),
      nameNorm: normalizeName(id.name),
      fatherNorm: 'khan',
      name: 'Ali',
      fatherName: 'Khan',
      backupPhone: '923217654321',
      email: 'a@b.co',
      extraAttemptsGranted: 0,
    })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    const phone = (await db().doc(`quizzes/${q.quizId}/phones/${a.phoneNorm}`).get()).data()!
    expect(phone.candidateKeys).toEqual([key])
    expect(Object.keys(phone.seenCounts).sort()).toEqual([...a.questionIds].sort())
    expect(Object.values(phone.seenCounts)).toEqual([1, 1, 1, 1])
    expect((await db().doc(`quizzes/${q.quizId}`).get()).data()!.lockedAt.toDate).toBeTypeOf(
      'function',
    )
  })

  it('records the window the attempt started in, or null when opened by hand', async () => {
    const q = await seedQuiz({ open: false })
    const now = Date.now()
    const w = await call(
      'saveWindow',
      { quizId: q.quizId, window: { label: 'Hall', startAt: now - 1000, endAt: now + 600_000 } },
      q.owner.token,
    )
    const windowId = (w.result as any).windowId
    const s = await start(q.slug, identity())
    expect((await attemptDoc(q.quizId, s.attemptId))!.windowId).toBe(windowId)
    // a manual close overrides the window
    await setState(q.owner, q.quizId, 'closed')
    expect((await callStart(q.slug, identity())).error?.details).toEqual({ code: 'quiz_closed' })
  })

  it('fails with bank_too_small when a category lacks active questions, and writes nothing', async () => {
    const q = await seedQuiz({ fiqh: 2, seerah: 1 })
    const id = identity()
    const r = await callStart(q.slug, id)
    expect(errorOf(r)).toEqual({
      status: 'FAILED_PRECONDITION',
      details: { code: 'bank_too_small' },
    })
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(0)
    expect((await db().collection(`quizzes/${q.quizId}/phones`).get()).size).toBe(0)
    expect((await db().doc(`quizzes/${q.quizId}`).get()).data()!.lockedAt).toBeNull()
    // adding a question makes the next try work (the bank is read fresh)
    await seedQuestion(q.quizId, 'f-extra', 'fiqh', 1)
    expect((await callStart(q.slug, id)).error).toBeUndefined()
  })
})

describe('startAttempt: no repeats on one phone (FR-24)', () => {
  it('gives a second name on the same phone only unseen questions, until the bank runs out', async () => {
    const q = await seedQuiz({ fiqh: 6, seerah: 2 })
    const phone = '03001112222'
    const a1 = await start(q.slug, identity({ phone }))
    const a2 = await start(q.slug, identity({ phone }))
    const ids1 = (await attemptDoc(q.quizId, a1.attemptId))!.questionIds as string[]
    const ids2 = (await attemptDoc(q.quizId, a2.attemptId))!
    expect(ids2.questionIds.filter((x: string) => ids1.includes(x))).toEqual([])
    expect(ids2.flags).toEqual([])
    // third name: the bank (6 fiqh, 2 seerah) is used up -> least-seen reuse, flagged
    const a3 = await start(q.slug, identity({ phone }))
    expect((await attemptDoc(q.quizId, a3.attemptId))!.flags).toEqual(['bank_reused'])
    const phoneDoc = (await db().doc(`quizzes/${q.quizId}/phones/923001112222`).get()).data()!
    expect(Object.values(phoneDoc.seenCounts).reduce((a: number, b: any) => a + b, 0)).toBe(12)
  })

  it('does not flag a different phone', async () => {
    const q = await seedQuiz({ fiqh: 3, seerah: 1 })
    await start(q.slug, identity())
    const b = await start(q.slug, identity())
    expect((await attemptDoc(q.quizId, b.attemptId))!.flags).toEqual([])
  })
})

describe('startAttempt: resume and token-only continuation (step 2, Decision 1)', () => {
  it('resumes with the token: same questions, position and deadline, even when closed', async () => {
    const q = await seedQuiz()
    const id = identity()
    const s = await start(q.slug, id)
    await setState(q.owner, q.quizId, 'closed')
    const r = await callStart(q.slug, id, { attemptId: s.attemptId, attemptToken: s.attemptToken })
    expect(r.error).toBeUndefined()
    expect(r.result).toMatchObject({
      status: 'resumed',
      attemptId: s.attemptId,
      deadlineAt: s.deadlineAt,
      questionCount: 4,
      questionIndex: 0,
      question: s.question,
    })
    expect((r.result as any).serverNow).toBeGreaterThanOrEqual(s.serverNow)
  })

  it('resumes at the current position, with the same display order', async () => {
    const q = await seedQuiz()
    const s = await start(q.slug, identity())
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    await setStatus(q.quizId, s.attemptId, { currentIndex: 2 })
    const r = await callStart(q.slug, identity(), {
      attemptId: s.attemptId,
      attemptToken: s.attemptToken,
    })
    const res = r.result as any
    expect(res.questionIndex).toBe(2)
    expect(res.question.id).toBe(a.questionIds[2])
    expect(res.question.options).toEqual(
      a.optionOrder[res.question.id].map((c: number) => optionText(res.question.id, 'ur', c)),
    )
  })

  it('the same identity without the token is refused: attempt_in_progress_elsewhere', async () => {
    const q = await seedQuiz()
    const id = identity()
    await start(q.slug, id)
    for (const again of [
      id,
      { ...id, phone: `+92${id.phone.slice(1)}`, name: id.name.toUpperCase() },
    ]) {
      const r = await callStart(q.slug, again)
      expect(errorOf(r)).toEqual({
        status: 'FAILED_PRECONDITION',
        details: { code: 'attempt_in_progress_elsewhere' },
      })
    }
    // a wrong, foreign or odd token is ignored, so it is refused the same way
    for (const extra of [
      { attemptId: 'x.y', attemptToken: 'bad' },
      { attemptId: 5, attemptToken: {} },
      { attemptId: 'a'.repeat(201), attemptToken: 't' },
    ]) {
      expect((await callStart(q.slug, id, extra)).error?.details).toEqual({
        code: 'attempt_in_progress_elsewhere',
      })
    }
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(1)
  })

  it('a token for another quiz is ignored', async () => {
    const a = await seedQuiz()
    const b = await seedQuiz()
    const s = await start(a.slug, identity())
    const r = await callStart(b.slug, identity(), {
      attemptId: s.attemptId,
      attemptToken: s.attemptToken,
    })
    expect(r.result).toMatchObject({ status: 'started' })
    expect((r.result as any).attemptId).not.toBe(s.attemptId)
  })

  it('past deadline + 10 s the attempt is timed out and the token no longer resumes it', async () => {
    const q = await seedQuiz()
    const id = identity()
    const s = await start(q.slug, id)
    const past = Timestamp.fromMillis(Date.now() - 11_000)
    await setStatus(q.quizId, s.attemptId, { deadlineAt: past })
    const r = await callStart(q.slug, id, { attemptId: s.attemptId, attemptToken: s.attemptToken })
    expect(r.error?.details).toEqual({ code: 'already_attempted' })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.status).toBe('timed_out')
    expect(a.submittedAt.toMillis()).toBe(past.toMillis())
    expect(a.timeTakenSec).toBe(1200)
  })

  it('within the 10 s grace the attempt can still be resumed', async () => {
    const q = await seedQuiz()
    const s = await start(q.slug, identity())
    await setStatus(q.quizId, s.attemptId, { deadlineAt: Timestamp.fromMillis(Date.now() - 5000) })
    const r = await callStart(q.slug, identity(), {
      attemptId: s.attemptId,
      attemptToken: s.attemptToken,
    })
    expect((r.result as any).status).toBe('resumed')
  })

  it('without a token, an expired in-progress attempt is timed out first, then already_attempted', async () => {
    const q = await seedQuiz()
    const id = identity()
    const s = await start(q.slug, id)
    await setStatus(q.quizId, s.attemptId, {
      deadlineAt: Timestamp.fromMillis(Date.now() - 60_000),
    })
    const r = await callStart(q.slug, id)
    expect(r.error?.details).toEqual({ code: 'already_attempted' })
    expect((await attemptDoc(q.quizId, s.attemptId))!.status).toBe('timed_out')
  })
})

describe('startAttempt: second attempts (step 6)', () => {
  it('a finished attempt blocks the identity with already_attempted, even with its old token', async () => {
    const q = await seedQuiz()
    const id = identity()
    const s = await start(q.slug, id)
    await setStatus(q.quizId, s.attemptId, { status: 'submitted' })
    for (const extra of [{}, { attemptId: s.attemptId, attemptToken: s.attemptToken }]) {
      const r = await callStart(q.slug, id, extra)
      expect(errorOf(r)).toEqual({
        status: 'FAILED_PRECONDITION',
        details: { code: 'already_attempted' },
      })
    }
  })

  it('extraAttemptsGranted allows exactly that many more, marked as redos', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const s1 = await start(q.slug, id)
    await setStatus(q.quizId, s1.attemptId, { status: 'submitted' })
    const key = await keyOf(id)
    await db().doc(`quizzes/${q.quizId}/candidates/${key}`).update({ extraAttemptsGranted: 1 })
    const s2 = await start(q.slug, id)
    const a2 = (await attemptDoc(q.quizId, s2.attemptId))!
    expect(a2.isRedo).toBe(true)
    // the new attempt avoids what the phone has seen
    const a1 = (await attemptDoc(q.quizId, s1.attemptId))!
    expect(a2.questionIds.filter((x: string) => a1.questionIds.includes(x))).toEqual([])
    // the grant is not consumed by being read: finished attempts now 2 vs 1 + 1
    await setStatus(q.quizId, s2.attemptId, { status: 'timed_out' })
    expect((await callStart(q.slug, id)).error?.details).toEqual({ code: 'already_attempted' })
    // the candidate document keeps its grant when the identity re-enters
    expect(
      (await db().doc(`quizzes/${q.quizId}/candidates/${key}`).get()).data()!.extraAttemptsGranted,
    ).toBe(1)
  })

  it('a void attempt uses up the attempt: attempt_voided, even with its old token', async () => {
    const q = await seedQuiz()
    const id = identity()
    const s1 = await start(q.slug, id)
    await setStatus(q.quizId, s1.attemptId, { status: 'void' })
    for (const extra of [{}, { attemptId: s1.attemptId, attemptToken: s1.attemptToken }]) {
      expect(errorOf(await callStart(q.slug, id, extra))).toEqual({
        status: 'FAILED_PRECONDITION',
        details: { code: 'attempt_voided' },
      })
    }
  })

  it('void then an extra attempt starts, and it is a redo (the voided one had started)', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const s1 = await start(q.slug, id)
    await setStatus(q.quizId, s1.attemptId, { status: 'void' })
    const key = await keyOf(id)
    await db().doc(`quizzes/${q.quizId}/candidates/${key}`).update({ extraAttemptsGranted: 1 })
    const s2 = await start(q.slug, id)
    expect(s2.attemptId).not.toBe(s1.attemptId)
    expect((await attemptDoc(q.quizId, s2.attemptId))!.isRedo).toBe(true)
  })
})

describe('startAttempt: void + extra attempt, then used up (L2)', () => {
  it('void, one extra, submit the new attempt, then starting again is already_attempted', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const s1 = await start(q.slug, id)
    await call(
      'voidAttempt',
      { quizId: q.quizId, attemptId: s1.attemptId, reason: 'lost phone' },
      q.owner.token,
    )
    await call(
      'grantExtraAttempt',
      { quizId: q.quizId, candidateKey: await keyOf(id) },
      q.owner.token,
    )
    const s2 = await start(q.slug, id)
    expect(s2.attemptId).not.toBe(s1.attemptId)
    const sub = await call('submitAttempt', {
      attemptId: s2.attemptId,
      attemptToken: s2.attemptToken,
    })
    expect(sub.error).toBeUndefined()
    expect(errorOf(await callStart(q.slug, id))).toEqual({
      status: 'FAILED_PRECONDITION',
      details: { code: 'already_attempted' },
    })
  })

  it('voiding an older submitted attempt keeps the later submitted one as the latest: already_attempted', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const t0 = Date.now()
    const at = (ms: number) => Timestamp.fromMillis(t0 + ms)
    const a = await start(q.slug, id)
    await call('submitAttempt', { attemptId: a.attemptId, attemptToken: a.attemptToken })
    await setStatus(q.quizId, a.attemptId, { submittedAt: at(1_000) })
    await call(
      'grantExtraAttempt',
      { quizId: q.quizId, candidateKey: await keyOf(id) },
      q.owner.token,
    )
    const b = await start(q.slug, id)
    await call('submitAttempt', { attemptId: b.attemptId, attemptToken: b.attemptToken })
    await setStatus(q.quizId, b.attemptId, { submittedAt: at(3_000) })
    // the admin voids the OLDER attempt afterwards
    await setStatus(q.quizId, a.attemptId, { status: 'void', voidedAt: at(4_000) })
    expect(errorOf(await callStart(q.slug, id))).toEqual({
      status: 'FAILED_PRECONDITION',
      details: { code: 'already_attempted' },
    })
  })

  it('A submitted, extra, B submitted, void B: still already_attempted (A is valid)', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const a = await start(q.slug, id)
    await call('submitAttempt', { attemptId: a.attemptId, attemptToken: a.attemptToken })
    await call(
      'grantExtraAttempt',
      { quizId: q.quizId, candidateKey: await keyOf(id) },
      q.owner.token,
    )
    const b = await start(q.slug, id)
    await call('submitAttempt', { attemptId: b.attemptId, attemptToken: b.attemptToken })
    await call(
      'voidAttempt',
      { quizId: q.quizId, attemptId: b.attemptId, reason: 'cheating' },
      q.owner.token,
    )
    expect(errorOf(await callStart(q.slug, id))).toEqual({
      status: 'FAILED_PRECONDITION',
      details: { code: 'already_attempted' },
    })
  })

  it('A submitted then voided, no extra: attempt_voided', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const a = await start(q.slug, id)
    await call('submitAttempt', { attemptId: a.attemptId, attemptToken: a.attemptToken })
    await call(
      'voidAttempt',
      { quizId: q.quizId, attemptId: a.attemptId, reason: 'cheating' },
      q.owner.token,
    )
    expect(errorOf(await callStart(q.slug, id))).toEqual({
      status: 'FAILED_PRECONDITION',
      details: { code: 'attempt_voided' },
    })
  })

  it('a void attempt is ordered by voidedAt, a rejected pending one by decidedAt', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const t0 = Date.now()
    const at = (ms: number) => Timestamp.fromMillis(t0 + ms)
    const s1 = await start(q.slug, id)
    // voided while running, long after it was created
    await setStatus(q.quizId, s1.attemptId, { status: 'void', voidedAt: at(10_000) })
    await db()
      .doc(`quizzes/${q.quizId}/candidates/${await keyOf(id)}`)
      .update({ extraAttemptsGranted: 1 })
    const s2 = await start(q.slug, id)
    await setStatus(q.quizId, s2.attemptId, {
      status: 'void',
      rejectedPending: true,
      startedAt: null,
      decidedAt: at(5_000),
    })
    // the voided one is the most recent: attempt_voided
    expect((await callStart(q.slug, id)).error?.details).toEqual({ code: 'attempt_voided' })
    // now the rejection is the most recent: pending_rejected
    await setStatus(q.quizId, s1.attemptId, { voidedAt: at(1_000) })
    expect((await callStart(q.slug, id)).error?.details).toEqual({ code: 'pending_rejected' })
  })
})

describe('startAttempt: rejected pending attempts count (D3 step 6)', () => {
  // a real rejected pending attempt never started (startedAt stays null)
  const rejected = { status: 'void', rejectedPending: true, startedAt: null }
  const at = (ms: number) => Timestamp.fromMillis(ms)

  it('a rejected pending attempt blocks the identity with pending_rejected, even with its old token', async () => {
    const q = await seedQuiz()
    const id = identity()
    const s = await start(q.slug, id)
    await setStatus(q.quizId, s.attemptId, rejected)
    for (const extra of [{}, { attemptId: s.attemptId, attemptToken: s.attemptToken }]) {
      const r = await callStart(q.slug, id, extra)
      expect(errorOf(r)).toEqual({
        status: 'FAILED_PRECONDITION',
        details: { code: 'pending_rejected' },
      })
    }
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(1)
  })

  it('a void attempt with rejectedPending false uses the attempt up as attempt_voided', async () => {
    const q = await seedQuiz()
    const id = identity()
    const s = await start(q.slug, id)
    await setStatus(q.quizId, s.attemptId, { status: 'void', rejectedPending: false })
    expect((await callStart(q.slug, id)).error?.details).toEqual({ code: 'attempt_voided' })
  })

  it('an extra attempt lets a rejected candidate start; it never started, so not a redo (D11.3)', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const s1 = await start(q.slug, id)
    await setStatus(q.quizId, s1.attemptId, rejected)
    const key = await keyOf(id)
    await db().doc(`quizzes/${q.quizId}/candidates/${key}`).update({ extraAttemptsGranted: 1 })
    const s2 = await start(q.slug, id)
    expect((await attemptDoc(q.quizId, s2.attemptId))!.isRedo).toBe(false)
  })

  it('rejected, granted, started gives isRedo false; then voided, granted, started gives true', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const s1 = await start(q.slug, id)
    await setStatus(q.quizId, s1.attemptId, rejected)
    const ref = db().doc(`quizzes/${q.quizId}/candidates/${await keyOf(id)}`)
    await ref.update({ extraAttemptsGranted: 1 })
    const s2 = await start(q.slug, id)
    expect((await attemptDoc(q.quizId, s2.attemptId))!.isRedo).toBe(false)
    await setStatus(q.quizId, s2.attemptId, { status: 'void' })
    await ref.update({ extraAttemptsGranted: 2 })
    const s3 = await start(q.slug, id)
    expect((await attemptDoc(q.quizId, s3.attemptId))!.isRedo).toBe(true)
  })

  it('reports the most recent used attempt (rejected -> pending_rejected, void -> attempt_voided) unless a finished non-void attempt exists (D11.5)', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const id = identity()
    const s1 = await start(q.slug, id)
    await setStatus(q.quizId, s1.attemptId, { status: 'void', voidedAt: at(1_000) })
    const key = await keyOf(id)
    await db().doc(`quizzes/${q.quizId}/candidates/${key}`).update({ extraAttemptsGranted: 1 })
    const s2 = await start(q.slug, id)
    await setStatus(q.quizId, s2.attemptId, { ...rejected, submittedAt: at(2_000) })
    expect((await callStart(q.slug, id)).error?.details).toEqual({ code: 'pending_rejected' })
    // a plain void one is the most recent
    await setStatus(q.quizId, s2.attemptId, {
      status: 'void',
      rejectedPending: false,
      submittedAt: at(2_500),
    })
    expect((await callStart(q.slug, id)).error?.details).toEqual({ code: 'attempt_voided' })
    // a finished non-void attempt wins, whatever the order
    await setStatus(q.quizId, s1.attemptId, { status: 'submitted', submittedAt: at(500) })
    expect((await callStart(q.slug, id)).error?.details).toEqual({ code: 'already_attempted' })
  })
})

describe('startAttempt: names per phone (FR-16, FR-17, Decision 5)', () => {
  it('auto: names up to autoNamesPerPhone go through, the next waits as pending', async () => {
    const q = await seedQuiz({
      config: {
        rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 2, defaultCountryCode: '92' },
      },
      fiqh: 12,
      seerah: 4,
    })
    const phone = '03005550000'
    expect((await start(q.slug, identity({ phone }))).status).toBe('started')
    expect((await start(q.slug, identity({ phone }))).status).toBe('started')
    const third = identity({ phone })
    const r = await callStart(q.slug, third)
    expect(r.result).toMatchObject({ status: 'pending' })
    const res = r.result as any
    expect(Object.keys(res).sort()).toEqual(['attemptId', 'attemptToken', 'status', 'submissionId'])
    const a = (await attemptDoc(q.quizId, res.attemptId))!
    expect(a).toMatchObject({
      status: 'pending',
      questionIds: [],
      startedAt: null,
      deadlineAt: null,
      currentIndex: 0,
      candidateKey: await keyOf(third),
    })
    expect(a.attemptTokenHash).toBe(createHash('sha256').update(res.attemptToken).digest('hex'))
    // the key was added to the phone anyway, and the candidate exists
    const phoneDoc = (await db().doc(`quizzes/${q.quizId}/phones/923005550000`).get()).data()!
    expect(phoneDoc.candidateKeys).toHaveLength(3)
    expect(phoneDoc.candidateKeys).toContain(await keyOf(third))
    expect(
      (
        await db()
          .doc(`quizzes/${q.quizId}/candidates/${await keyOf(third)}`)
          .get()
      ).data()!.extraAttemptsGranted,
    ).toBe(0)
    // a pending attempt takes no questions
    const seen = Object.values(phoneDoc.seenCounts).reduce((x: number, y: any) => x + y, 0)
    expect(seen).toBe(8)
  })

  it('approval: any new name on a phone that already has one waits, the first name does not', async () => {
    const q = await seedQuiz({
      config: {
        rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' },
      },
      fiqh: 12,
      seerah: 4,
    })
    const phone = '03005551111'
    expect((await start(q.slug, identity({ phone }))).status).toBe('started')
    const r = await callStart(q.slug, identity({ phone }))
    expect((r.result as any).status).toBe('pending')
  })

  it('pending: the same key again is pending_approval, with its token it is pending again', async () => {
    const q = await seedQuiz({
      config: {
        rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' },
      },
      fiqh: 12,
      seerah: 4,
    })
    const phone = '03005552222'
    await start(q.slug, identity({ phone }))
    const id = identity({ phone })
    const p = (await callStart(q.slug, id)).result as any
    const again = await callStart(q.slug, id)
    expect(errorOf(again)).toEqual({
      status: 'FAILED_PRECONDITION',
      details: { code: 'pending_approval' },
    })
    const viaToken = await callStart(q.slug, id, {
      attemptId: p.attemptId,
      attemptToken: p.attemptToken,
    })
    expect(viaToken.result).toEqual({
      status: 'pending',
      attemptId: p.attemptId,
      attemptToken: p.attemptToken,
      submissionId: p.submissionId,
    })
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(2)
  })

  it('approved: the token starts it (identity text may differ); the key alone starts it with a new token', async () => {
    const q = await seedQuiz({
      config: {
        rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' },
      },
      fiqh: 12,
      seerah: 4,
    })
    const phone = '03005553333'
    await start(q.slug, identity({ phone }))
    const id = identity({ phone })
    const p = (await callStart(q.slug, id)).result as any
    await setStatus(q.quizId, p.attemptId, { status: 'approved' })
    const viaToken = await callStart(
      q.slug,
      { language: 'ur' },
      { attemptId: p.attemptId, attemptToken: p.attemptToken },
    )
    expect(viaToken.error).toBeUndefined()
    const res = viaToken.result as any
    expect(res).toMatchObject({ status: 'started', attemptId: p.attemptId, questionCount: 4 })
    const a = (await attemptDoc(q.quizId, p.attemptId))!
    expect(a.status).toBe('in_progress')
    expect(a.questionIds).toHaveLength(4)
    expect(a.deadlineAt.toMillis()).toBe(res.deadlineAt)
    expect(a.flags).toEqual([])

    // second pending candidate: approved, then started by identity alone (no token)
    const id2 = identity({ phone })
    const p2 = (await callStart(q.slug, id2)).result as any
    await setStatus(q.quizId, p2.attemptId, { status: 'approved' })
    const viaKey = await callStart(q.slug, id2)
    const r2 = viaKey.result as any
    expect(r2.status).toBe('started')
    expect(r2.attemptId).toBe(p2.attemptId)
    expect(r2.attemptToken).not.toBe(p2.attemptToken)
    const a2 = (await attemptDoc(q.quizId, p2.attemptId))!
    expect(a2.attemptTokenHash).toBe(createHash('sha256').update(r2.attemptToken).digest('hex'))
    // the questions avoid what this phone has already seen
    const first = (await attemptDoc(q.quizId, p.attemptId))!
    expect(a2.questionIds.filter((x: string) => first.questionIds.includes(x))).toEqual([])
  })

  it('an approved attempt is not started while the quiz is closed', async () => {
    const q = await seedQuiz({
      config: {
        rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' },
      },
      fiqh: 12,
      seerah: 4,
    })
    const phone = '03005554444'
    await start(q.slug, identity({ phone }))
    const p = (await callStart(q.slug, identity({ phone }))).result as any
    await setStatus(q.quizId, p.attemptId, { status: 'approved' })
    await setState(q.owner, q.quizId, 'closed')
    const r = await callStart(
      q.slug,
      { language: 'ur' },
      { attemptId: p.attemptId, attemptToken: p.attemptToken },
    )
    expect(r.error?.details).toEqual({ code: 'quiz_closed' })
    expect((await attemptDoc(q.quizId, p.attemptId))!.status).toBe('approved')
  })
})

describe('startAttempt: simultaneous starts (step 6-7 transaction)', () => {
  it('ten parallel starts for one identity make exactly one attempt', async () => {
    const q = await seedQuiz()
    const id = identity()
    const results = await Promise.all(Array.from({ length: 10 }, () => callStart(q.slug, id)))
    const ok = results.filter((r) => !r.error)
    const refused = results.filter((r) => r.error)
    expect(ok).toHaveLength(1)
    for (const r of refused)
      expect(r.error!.details).toEqual({ code: 'attempt_in_progress_elsewhere' })
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(1)
    const phone = (await db().collection(`quizzes/${q.quizId}/phones`).get()).docs[0]!.data()
    expect(Object.values(phone.seenCounts)).toEqual([1, 1, 1, 1])
  })

  it('parallel starts for different names on one phone count each name once', async () => {
    const q = await seedQuiz({ fiqh: 30, seerah: 10 })
    const phone = '03006667777'
    const ids = Array.from({ length: 5 }, () => identity({ phone }))
    const results = await Promise.all(ids.map((id) => callStart(q.slug, id)))
    const started = results.filter((r) => (r.result as any)?.status === 'started')
    const pending = results.filter((r) => (r.result as any)?.status === 'pending')
    expect(started).toHaveLength(3) // autoNamesPerPhone is 3
    expect(pending).toHaveLength(2)
    const phoneDoc = (await db().doc(`quizzes/${q.quizId}/phones/923006667777`).get()).data()!
    expect(phoneDoc.candidateKeys).toHaveLength(5)
    expect(Object.values(phoneDoc.seenCounts).every((n) => n === 1)).toBe(true)
  })

  it('30 distinct candidates starting at once all start, and the quiz gets locked (G7.3)', async () => {
    const q = await seedQuiz({ fiqh: 40, seerah: 20 })
    const ids = Array.from({ length: 30 }, (_, i) =>
      identity({ phone: `0300${String(7000000 + i)}`, name: `Burst Candidate ${letters(i)}` }),
    )
    const results = await Promise.all(ids.map((id) => callStart(q.slug, id)))
    expect(results.filter((r) => r.error)).toEqual([])
    expect(results.every((r) => (r.result as any)?.status === 'started')).toBe(true)
    expect((await db().doc(`quizzes/${q.quizId}`).get()).data()!.lockedAt).toBeTruthy()
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(30)
  })

  it('identical starts racing for an EXISTING candidate make exactly one attempt (R-G3)', async () => {
    const q = await seedQuiz({ fiqh: 40, seerah: 20 })
    for (let trial = 0; trial < 8; trial++) {
      const id = identity({
        phone: `0301${String(5000000 + trial)}`,
        name: `Race Candidate ${letters(trial)}`,
      })
      const first = await callStart(q.slug, id)
      expect((first.result as any).status).toBe('started')
      // the candidate document now exists; void its attempt and grant one more so it may start again
      await setStatus(q.quizId, (first.result as any).attemptId, { status: 'void' })
      await db()
        .doc(`quizzes/${q.quizId}/candidates/${await keyOf(id)}`)
        .update({ extraAttemptsGranted: 1 })
      const n = trial % 2 === 0 ? 2 : 3
      const results = await Promise.all(Array.from({ length: n }, () => callStart(q.slug, id)))
      const started = results.filter((r) => (r.result as any)?.status === 'started')
      expect(started, `trial ${trial}`).toHaveLength(1)
      for (const r of results.filter((r) => r.error))
        expect(r.error!.details).toEqual({ code: 'attempt_in_progress_elsewhere' })
      const key = await keyOf(id)
      const live = (await db().collection(`quizzes/${q.quizId}/attempts`).get()).docs.filter(
        (d) => d.get('candidateKey') === key && d.get('status') === 'in_progress',
      )
      expect(live, `trial ${trial}`).toHaveLength(1)
    }
  })
})
