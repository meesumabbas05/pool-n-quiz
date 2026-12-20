/* eslint-disable @typescript-eslint/no-explicit-any */
import { FieldValue, Timestamp } from 'firebase-admin/firestore'
import { beforeEach, describe, expect, it } from 'vitest'
import { call, clearFirestore, db } from './helpers.js'
import {
  attemptDoc,
  errorOf,
  identity,
  optionText,
  seedQuiz,
  start,
  type Seeded,
  type Started,
} from './attempt-helpers.js'

beforeEach(clearFirestore)

const creds = (s: Started) => ({ attemptId: s.attemptId, attemptToken: s.attemptToken })
const patch = (q: Seeded, s: Started, data: Record<string, unknown>) =>
  db().doc(`quizzes/${q.quizId}/attempts/${s.attemptId}`).update(data)

async function begin(opts: Parameters<typeof seedQuiz>[0] = {}, lang = 'ur') {
  const q = await seedQuiz(opts)
  const s = await start(q.slug, identity({ language: lang }))
  const a = (await attemptDoc(q.quizId, s.attemptId))!
  return { q, s, a }
}

describe('bad tokens (D4)', () => {
  it('every candidate call answers permission-denied / bad_token', async () => {
    const { q, s } = await begin()
    const other = await start(q.slug, identity())
    const bodies: unknown[] = [
      { attemptId: s.attemptId, attemptToken: 'wrong' },
      { attemptId: s.attemptId, attemptToken: other.attemptToken },
      { attemptId: 'nope.nope', attemptToken: s.attemptToken },
      { attemptId: `${q.quizId}.missing`, attemptToken: s.attemptToken },
      { attemptId: 5, attemptToken: s.attemptToken },
      { attemptId: s.attemptId, attemptToken: {} },
      { attemptId: s.attemptId, attemptToken: 'x'.repeat(201) },
      { attemptId: 'a/b.c', attemptToken: 't' },
      // parts Firestore would reject as document ids: bad_token, never internal
      { attemptId: '..a', attemptToken: 't' },
      { attemptId: '__x__.y', attemptToken: 't' },
      { attemptId: 'a.', attemptToken: 't' },
      { attemptId: `${q.quizId}.__z__`, attemptToken: 't' },
      {},
      null,
      'x',
    ]
    for (const name of ['getCurrentQuestion', 'saveAnswer', 'submitAttempt', 'logTabEvent']) {
      for (const b of bodies) {
        const extra = { questionIndex: 0, selectedIndex: 0, leftAt: 1, returnedAt: 2 }
        const data = b && typeof b === 'object' ? { ...extra, ...(b as object) } : b
        const r = await call(name, data)
        expect(errorOf(r), `${name} ${JSON.stringify(b)}`).toEqual({
          status: 'PERMISSION_DENIED',
          details: { code: 'bad_token' },
        })
      }
    }
    expect((await attemptDoc(q.quizId, s.attemptId))!.status).toBe('in_progress')
  })
})

describe('getCurrentQuestion (D4)', () => {
  it('returns the current question and timing', async () => {
    const { s } = await begin()
    const r = await call('getCurrentQuestion', creds(s))
    expect(r.result).toMatchObject({
      status: 'in_progress',
      deadlineAt: s.deadlineAt,
      questionCount: 4,
      questionIndex: 0,
      question: s.question,
    })
    expect(Object.keys(r.result as object).sort()).toEqual([
      'deadlineAt',
      'question',
      'questionCount',
      'questionIndex',
      'serverNow',
      'status',
    ])
  })

  it('follows currentIndex and keeps the display order', async () => {
    const { q, s, a } = await begin()
    await patch(q, s, { currentIndex: 3 })
    const res = (await call('getCurrentQuestion', creds(s))).result as any
    expect(res.questionIndex).toBe(3)
    expect(res.question.id).toBe(a.questionIds[3])
    expect(res.question.options).toEqual(
      a.optionOrder[res.question.id].map((c: number) => optionText(res.question.id, 'ur', c)),
    )
  })

  it('when everything is answered the question is null (only submitting is left)', async () => {
    const { q, s } = await begin()
    await patch(q, s, { currentIndex: 4 })
    const res = (await call('getCurrentQuestion', creds(s))).result as any
    expect(res).toMatchObject({ status: 'in_progress', questionIndex: 4, question: null })
  })

  it('reports finished and not-started attempts by status only', async () => {
    const { q, s } = await begin()
    for (const status of ['submitted', 'timed_out', 'pending', 'approved']) {
      await patch(q, s, { status })
      const finished = status === 'submitted' || status === 'timed_out'
      // I4: a finished attempt also reports its submission ID.
      expect((await call('getCurrentQuestion', creds(s))).result).toEqual(
        finished ? { status, submissionId: s.submissionId } : { status },
      )
    }
  })

  it('a void attempt also says whether it was a rejected pending one (D9)', async () => {
    const { q, s } = await begin()
    await patch(q, s, { status: 'void' })
    expect((await call('getCurrentQuestion', creds(s))).result).toEqual({
      status: 'void',
      rejectedPending: false,
    })
    await patch(q, s, { status: 'void', rejectedPending: false })
    expect((await call('getCurrentQuestion', creds(s))).result).toEqual({
      status: 'void',
      rejectedPending: false,
    })
    await patch(q, s, { status: 'void', rejectedPending: true })
    expect((await call('getCurrentQuestion', creds(s))).result).toEqual({
      status: 'void',
      rejectedPending: true,
    })
  })

  it('past deadline + 10 s it times the attempt out', async () => {
    const { q, s } = await begin()
    await patch(q, s, { deadlineAt: Timestamp.fromMillis(Date.now() - 11_000) })
    expect((await call('getCurrentQuestion', creds(s))).result).toEqual({
      status: 'timed_out',
      submissionId: s.submissionId,
    })
    expect((await attemptDoc(q.quizId, s.attemptId))!.status).toBe('timed_out')
  })

  it('never contains an answer, a score or other questions', async () => {
    const { s } = await begin()
    const text = JSON.stringify((await call('getCurrentQuestion', creds(s))).result)
    expect(text).not.toMatch(/correct|score|result/i)
  })
})

describe('saveAnswer (D4, Decision 7)', () => {
  it('stores the canonical index for a display index, advances and returns the next question', async () => {
    const { q, s, a } = await begin()
    const qid0 = a.questionIds[0]
    const pick = 1 // display position
    const r = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: pick })
    expect(r.error).toBeUndefined()
    const res = r.result as any
    expect(res).toMatchObject({ status: 'in_progress', questionIndex: 1, questionCount: 4 })
    expect(res.deadlineAt).toBe(s.deadlineAt)
    expect(res.question.id).toBe(a.questionIds[1])
    expect(res.question.options).toEqual(
      a.optionOrder[a.questionIds[1]].map((c: number) => optionText(a.questionIds[1], 'ur', c)),
    )
    expect(JSON.stringify(res)).not.toMatch(/correct|score|result/i)
    const after = (await attemptDoc(q.quizId, s.attemptId))!
    expect(after.currentIndex).toBe(1)
    expect(after.answers[qid0].selectedIndex).toBe(a.optionOrder[qid0][pick])
    expect(after.answers[qid0].answeredAt.toDate).toBeTypeOf('function')
    expect(Object.keys(after.answers[qid0]).sort()).toEqual(['answeredAt', 'selectedIndex'])
  })

  it('records a skipped question as null', async () => {
    const { q, s, a } = await begin()
    await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: null })
    expect(
      (await attemptDoc(q.quizId, s.attemptId))!.answers[a.questionIds[0]].selectedIndex,
    ).toBeNull()
  })

  it('answers all questions, then reports last_answered, and stays idempotent', async () => {
    const { q, s, a } = await begin()
    let r: any
    for (let i = 0; i < 4; i++) {
      r = (await call('saveAnswer', { ...creds(s), questionIndex: i, selectedIndex: 0 })).result
    }
    expect(r).toEqual({ status: 'last_answered' })
    const after = (await attemptDoc(q.quizId, s.attemptId))!
    expect(after.currentIndex).toBe(4)
    expect(Object.keys(after.answers).sort()).toEqual([...a.questionIds].sort())
    const again = await call('saveAnswer', { ...creds(s), questionIndex: 3, selectedIndex: 0 })
    expect(again.result).toEqual({ status: 'last_answered' })
    expect(
      (await call('saveAnswer', { ...creds(s), questionIndex: 4, selectedIndex: 0 })).error
        ?.details,
    ).toEqual({
      code: 'not_current_question',
    })
  })

  it('a retry of the previous question with the same answer returns the same response', async () => {
    const { s } = await begin()
    const first = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 2 })
    const retry = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 2 })
    expect(retry.error).toBeUndefined()
    const a = first.result as any
    const b = retry.result as any
    expect(b.question).toEqual(a.question)
    expect(b).toMatchObject({
      status: 'in_progress',
      questionIndex: 1,
      questionCount: 4,
      deadlineAt: a.deadlineAt,
    })
  })

  it('two simultaneous saves of the same answer both succeed and store it once', async () => {
    const { q, s } = await begin()
    const body = { ...creds(s), questionIndex: 0, selectedIndex: 1 }
    const [x, y] = await Promise.all([call('saveAnswer', body), call('saveAnswer', body)])
    expect(x.error).toBeUndefined()
    expect(y.error).toBeUndefined()
    expect((x.result as any).question).toEqual((y.result as any).question)
    expect((await attemptDoc(q.quizId, s.attemptId))!.currentIndex).toBe(1)
  })

  it('answers are final: a different answer to the previous question, or any other index, is refused', async () => {
    const { q, s, a } = await begin()
    await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 2 })
    await call('saveAnswer', { ...creds(s), questionIndex: 1, selectedIndex: 1 })
    const before = (await attemptDoc(q.quizId, s.attemptId))!
    const refused = [
      { questionIndex: 1, selectedIndex: 0 }, // previous question, different answer
      { questionIndex: 0, selectedIndex: 2 }, // two back
      { questionIndex: 3, selectedIndex: 0 }, // ahead
      { questionIndex: -1, selectedIndex: 0 },
      { questionIndex: 1.5, selectedIndex: 0 },
      { questionIndex: '2', selectedIndex: 0 },
      { questionIndex: null, selectedIndex: 0 },
      { selectedIndex: 0 },
    ]
    for (const body of refused) {
      const r = await call('saveAnswer', { ...creds(s), ...body })
      expect(errorOf(r), JSON.stringify(body)).toEqual({
        status: 'FAILED_PRECONDITION',
        details: { code: 'not_current_question' },
      })
    }
    // a skipped retry of a stored answer with null differs from the stored one
    const after = (await attemptDoc(q.quizId, s.attemptId))!
    expect(after.answers).toEqual(before.answers)
    expect(after.currentIndex).toBe(2)
    expect(a.questionIds).toHaveLength(4)
  })

  it('rejects an invalid selectedIndex with selected_invalid and stores nothing', async () => {
    const { q, s } = await begin()
    for (const sel of [4, 99, -1, 1.5, '1', true, {}, [], undefined]) {
      const r = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: sel })
      expect(errorOf(r), String(sel)).toEqual({
        status: 'INVALID_ARGUMENT',
        details: { code: 'selected_invalid' },
      })
    }
    const after = (await attemptDoc(q.quizId, s.attemptId))!
    expect(after.answers).toEqual({})
    expect(after.currentIndex).toBe(0)
  })

  it('past deadline + 10 s: deadline_passed, the attempt times out and the answer is not stored', async () => {
    const { q, s } = await begin()
    const deadline = Timestamp.fromMillis(Date.now() - 11_000)
    await patch(q, s, { deadlineAt: deadline })
    const r = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 1 })
    expect(errorOf(r)).toEqual({
      status: 'FAILED_PRECONDITION',
      details: { code: 'deadline_passed' },
    })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.status).toBe('timed_out')
    expect(a.answers).toEqual({})
    expect(a.submittedAt.toMillis()).toBe(deadline.toMillis())
    expect(a.timeTakenSec).toBe(1200)
    const next = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 1 })
    expect(next.error?.details).toEqual({ code: 'attempt_finished' })
  })

  it('within the 10 s grace an answer is still accepted', async () => {
    const { q, s } = await begin()
    await patch(q, s, { deadlineAt: Timestamp.fromMillis(Date.now() - 4_000) })
    const r = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 1 })
    expect(r.error).toBeUndefined()
    expect((await attemptDoc(q.quizId, s.attemptId))!.status).toBe('in_progress')
  })

  it('an attempt that is not in progress is attempt_finished', async () => {
    const { q, s } = await begin()
    for (const status of ['submitted', 'timed_out', 'void', 'pending', 'approved']) {
      await patch(q, s, { status })
      const r = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 0 })
      expect(errorOf(r), status).toEqual({
        status: 'FAILED_PRECONDITION',
        details: { code: 'attempt_finished' },
      })
    }
  })

  it('touches only the attempt: not the quiz, phone or candidate documents (D7)', async () => {
    const { q, s, a } = await begin()
    const refs = [
      db().doc(`quizzes/${q.quizId}`),
      db().doc(`quizzes/${q.quizId}/phones/${a.phoneNorm}`),
      db().doc(`quizzes/${q.quizId}/candidates/${a.candidateKey}`),
    ]
    const times = async () =>
      (await Promise.all(refs.map((r) => r.get()))).map((d) => d.updateTime!.toMillis())
    const before = await times()
    await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 0 })
    await call('saveAnswer', { ...creds(s), questionIndex: 1, selectedIndex: 0 })
    expect(await times()).toEqual(before)
    // the per-attempt counter is on the attempt doc, not a rateLimits doc (D5)
    const answerBuckets = (await db().collection('rateLimits').get()).docs.filter((d) =>
      d.id.startsWith('answer_'),
    )
    expect(answerBuckets).toEqual([])
    const attempt = (await attemptDoc(q.quizId, s.attemptId))!
    expect(attempt.rateCount).toBe(2)
    expect(attempt.rateMinute).toBe(Math.floor(Date.now() / 60_000))
  })

  it('serves a question whose text changed within the cache window from the cache', async () => {
    // documents the 60 s per-instance cache: the next question is read from memory
    const { q, s, a } = await begin()
    const r1 = (await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 0 }))
      .result as any
    await db()
      .doc(`quizzes/${q.quizId}/questions/${a.questionIds[2]}`)
      .update({ 'text.ur': 'changed' })
    const r2 = (await call('saveAnswer', { ...creds(s), questionIndex: 1, selectedIndex: 0 }))
      .result as any
    expect(r1.question.id).toBe(a.questionIds[1])
    expect(r2.question.id).toBe(a.questionIds[2])
    expect(typeof r2.question.text).toBe('string')
  })
})

describe('submitAttempt (D4)', () => {
  it('submits, records the time taken and is idempotent', async () => {
    const { q, s } = await begin()
    await patch(q, s, { startedAt: Timestamp.fromMillis(Date.now() - 90_500) })
    const r = await call('submitAttempt', creds(s))
    expect(r.result).toEqual({ status: 'submitted', submissionId: s.submissionId })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.status).toBe('submitted')
    expect(a.timeTakenSec).toBeGreaterThanOrEqual(91)
    expect(a.timeTakenSec).toBeLessThanOrEqual(93)
    expect(a.submittedAt.toMillis()).toBeGreaterThan(Date.now() - 5000)
    const again = await call('submitAttempt', creds(s))
    expect(again.result).toEqual({ status: 'submitted', submissionId: s.submissionId })
    expect((await attemptDoc(q.quizId, s.attemptId))!.submittedAt.isEqual(a.submittedAt)).toBe(true)
  })

  it('caps the time taken at the duration', async () => {
    const { q, s } = await begin()
    await patch(q, s, { startedAt: Timestamp.fromMillis(Date.now() - 5_000_000) })
    await call('submitAttempt', creds(s))
    expect((await attemptDoc(q.quizId, s.attemptId))!.timeTakenSec).toBe(1200)
  })

  it('past deadline + 10 s it becomes timed_out instead', async () => {
    const { q, s } = await begin()
    const deadline = Timestamp.fromMillis(Date.now() - 20_000)
    await patch(q, s, { deadlineAt: deadline })
    expect((await call('submitAttempt', creds(s))).result).toEqual({
      status: 'timed_out',
      submissionId: s.submissionId,
    })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.status).toBe('timed_out')
    expect(a.submittedAt.toMillis()).toBe(deadline.toMillis())
    expect(a.timeTakenSec).toBe(1200)
  })

  it('submitting within the grace is a normal submit', async () => {
    const { q, s } = await begin()
    await patch(q, s, { deadlineAt: Timestamp.fromMillis(Date.now() - 3_000) })
    expect((await call('submitAttempt', creds(s))).result).toEqual({
      status: 'submitted',
      submissionId: s.submissionId,
    })
    expect((await attemptDoc(q.quizId, s.attemptId))!.timeTakenSec).toBeLessThanOrEqual(1200)
  })

  it('an already timed-out attempt reports timed_out unchanged', async () => {
    const { q, s } = await begin()
    await patch(q, s, { status: 'timed_out', timeTakenSec: 1200 })
    expect((await call('submitAttempt', creds(s))).result).toEqual({
      status: 'timed_out',
      submissionId: s.submissionId,
    })
    expect((await attemptDoc(q.quizId, s.attemptId))!.status).toBe('timed_out')
  })

  it('an attempt that never started cannot be submitted', async () => {
    const { q, s } = await begin()
    for (const status of ['pending', 'approved', 'void']) {
      await patch(q, s, { status })
      expect(errorOf(await call('submitAttempt', creds(s))).details).toEqual({
        code: 'attempt_finished',
      })
    }
  })

  it('stops further answers', async () => {
    const { s } = await begin()
    await call('submitAttempt', creds(s))
    const r = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 0 })
    expect(r.error?.details).toEqual({ code: 'attempt_finished' })
  })
})

describe('logTabEvent (D4, FR-31, FR-32)', () => {
  const now = () => Date.now()

  it('appends the event, counts the switch and adds the time away', async () => {
    const { q, s } = await begin()
    const left = now() - 8000
    const r = await call('logTabEvent', { ...creds(s), leftAt: left, returnedAt: left + 5000 })
    expect(r.result).toEqual({ tabSwitchCount: 1, autoSubmitted: false })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.tabEvents).toEqual([{ leftAt: left, returnedAt: left + 5000, awayMs: 5000 }])
    expect(a.tabSwitchCount).toBe(1)
    expect(a.tabAwayMs).toBe(5000)
    const r2 = await call('logTabEvent', { ...creds(s), leftAt: left, returnedAt: left + 1000 })
    expect(r2.result).toEqual({ tabSwitchCount: 2, autoSubmitted: false })
    expect((await attemptDoc(q.quizId, s.attemptId))!.tabAwayMs).toBe(6000)
  })

  it('clamps negative away time to 0 and caps one event at the duration', async () => {
    const { q, s } = await begin()
    await call('logTabEvent', { ...creds(s), leftAt: 5000, returnedAt: 1000 })
    await call('logTabEvent', { ...creds(s), leftAt: 0, returnedAt: 9e12 })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.tabEvents.map((e: any) => e.awayMs)).toEqual([0, 1_200_000])
    expect(a.tabAwayMs).toBe(1_200_000)
  })

  it('validates the client times: finite numbers in [0, 1e13]', async () => {
    const { q, s } = await begin()
    for (const [field, value] of [
      ['leftAt', '5'],
      ['leftAt', -1],
      ['leftAt', 1e13 + 1],
      ['leftAt', null],
      ['returnedAt', {}],
      ['returnedAt', -5],
      ['returnedAt', 2e13],
    ] as const) {
      const body = { ...creds(s), leftAt: 1000, returnedAt: 2000, [field]: value }
      const r = await call('logTabEvent', body)
      expect(errorOf(r), `${field}=${String(value)}`).toEqual({
        status: 'INVALID_ARGUMENT',
        details: { code: 'validation_failed', errors: [{ field, code: 'type_invalid' }] },
      })
    }
    const missing = await call('logTabEvent', creds(s))
    expect((missing.error!.details as any).errors).toEqual([
      { field: 'leftAt', code: 'type_invalid' },
      { field: 'returnedAt', code: 'type_invalid' },
    ])
    expect((await attemptDoc(q.quizId, s.attemptId))!.tabSwitchCount).toBe(0)
  })

  it('stores only the first 200 events but keeps counting', async () => {
    const { q, s } = await begin()
    const events = Array.from({ length: 199 }, (_, i) => ({
      leftAt: i,
      returnedAt: i + 1,
      awayMs: 1,
    }))
    await patch(q, s, { tabEvents: events, tabSwitchCount: 199, tabAwayMs: 199 })
    for (let i = 0; i < 3; i++) {
      await call('logTabEvent', { ...creds(s), leftAt: 1000, returnedAt: 3000 })
    }
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.tabEvents).toHaveLength(200)
    expect(a.tabSwitchCount).toBe(202)
    expect(a.tabAwayMs).toBe(199 + 6000)
  })

  it('auto-submits after N switches with the auto_submitted_switches flag', async () => {
    const { q, s } = await begin({
      config: { display: { shuffleOptions: true, autoSubmitAfterSwitches: 2, tabWarningText: {} } },
    })
    const first = await call('logTabEvent', { ...creds(s), leftAt: 1000, returnedAt: 2000 })
    expect(first.result).toEqual({ tabSwitchCount: 1, autoSubmitted: false })
    const second = await call('logTabEvent', { ...creds(s), leftAt: 3000, returnedAt: 4000 })
    expect(second.result).toEqual({
      tabSwitchCount: 2,
      autoSubmitted: true,
      submissionId: s.submissionId,
    })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.status).toBe('submitted')
    expect(a.flags).toContain('auto_submitted_switches')
    expect(a.submittedAt.toDate).toBeTypeOf('function')
    expect(a.timeTakenSec).toBeGreaterThanOrEqual(0)
    const third = await call('logTabEvent', { ...creds(s), leftAt: 1, returnedAt: 2 })
    expect(third.error?.details).toEqual({ code: 'attempt_finished' })
  })

  it('an auto-submit of an attempt from before Stage I reports submissionId null', async () => {
    const { q, s } = await begin({
      config: { display: { shuffleOptions: true, autoSubmitAfterSwitches: 1, tabWarningText: {} } },
    })
    await db()
      .doc(`quizzes/${q.quizId}/attempts/${s.attemptId}`)
      .update({ submissionId: FieldValue.delete() })
    const r = await call('logTabEvent', { ...creds(s), leftAt: 1000, returnedAt: 2000 })
    expect(r.result).toEqual({ tabSwitchCount: 1, autoSubmitted: true, submissionId: null })
  })

  it('does not auto-submit when the setting is 0', async () => {
    const { q, s } = await begin()
    for (let i = 0; i < 5; i++) await call('logTabEvent', { ...creds(s), leftAt: 1, returnedAt: 2 })
    expect((await attemptDoc(q.quizId, s.attemptId))!.status).toBe('in_progress')
  })

  it('is attempt_finished when the attempt is over or past deadline + 10 s', async () => {
    const { q, s } = await begin()
    await patch(q, s, { deadlineAt: Timestamp.fromMillis(Date.now() - 11_000) })
    const late = await call('logTabEvent', { ...creds(s), leftAt: 1, returnedAt: 2 })
    expect(late.error?.details).toEqual({ code: 'attempt_finished' })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.status).toBe('timed_out')
    expect(a.tabSwitchCount).toBe(0)
    for (const status of ['submitted', 'void', 'pending']) {
      await patch(q, s, { status })
      expect(
        (await call('logTabEvent', { ...creds(s), leftAt: 1, returnedAt: 2 })).error?.details,
      ).toEqual({
        code: 'attempt_finished',
      })
    }
  })
})

describe('rate limits (D5)', () => {
  const minute = () => Math.floor(Date.now() / 60_000)

  it('saveAnswer and logTabEvent share a per-attempt budget; over it is rate_limited', async () => {
    const { q, s } = await begin()
    // use the budget up for this minute and the next, whichever the call lands in
    const full = async (m: number) => patch(q, s, { rateMinute: m, rateCount: 120 })
    await full(minute())
    const save = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 0 })
    expect(errorOf(save)).toEqual({
      status: 'RESOURCE_EXHAUSTED',
      details: { code: 'rate_limited' },
    })
    await full(minute())
    const tab = await call('logTabEvent', { ...creds(s), leftAt: 1, returnedAt: 2 })
    expect(tab.error?.details).toEqual({ code: 'rate_limited' })
    // refused calls change nothing and do not push the counter past the limit
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.rateCount).toBeLessThanOrEqual(120)
    expect(a.currentIndex).toBe(0)
    expect(a.tabSwitchCount).toBe(0)
  })

  it('a new minute restarts the per-attempt count', async () => {
    const { q, s } = await begin()
    await patch(q, s, { rateMinute: minute() - 1, rateCount: 120 })
    const r = await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 0 })
    expect(r.error).toBeUndefined()
    expect((await attemptDoc(q.quizId, s.attemptId))!.rateCount).toBe(1)
  })

  it('counts each accepted call on the attempt document', async () => {
    const { q, s } = await begin()
    await call('saveAnswer', { ...creds(s), questionIndex: 0, selectedIndex: 0 })
    await call('logTabEvent', { ...creds(s), leftAt: 1, returnedAt: 2 })
    const a = (await attemptDoc(q.quizId, s.attemptId))!
    expect(a.rateCount).toBe(2)
    expect(a.rateMinute).toBe(minute())
  })

  it('startAttempt is limited per client IP (hashed): over the limit is rate_limited', async () => {
    const q = await seedQuiz()
    await call('startAttempt', { slug: q.slug, ...identity() })
    const buckets = (await db().collection('rateLimits').get()).docs.filter((d) =>
      d.id.startsWith('start_'),
    )
    expect(buckets).toHaveLength(1)
    // the id carries a hash, not the address
    expect(buckets[0]!.id).toMatch(/^start_[0-9a-f]{32}_\d+_\d+$/)
    const prefix = buckets[0]!.id.replace(/_\d+_\d+$/, '')
    // fill every shard (300 / 10 = 30 each) for this minute and the next
    for (const m of [minute(), minute() + 1]) {
      for (let shard = 0; shard < 10; shard++) {
        await db()
          .doc(`rateLimits/${prefix}_${m}_${shard}`)
          .set({ count: 30, expireAt: Timestamp.fromMillis(Date.now() + 3_600_000) })
      }
    }
    const r = await call('startAttempt', { slug: q.slug, ...identity() })
    expect(errorOf(r)).toEqual({ status: 'RESOURCE_EXHAUSTED', details: { code: 'rate_limited' } })
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(1)
  })
})
