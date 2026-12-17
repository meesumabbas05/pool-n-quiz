/* eslint-disable @typescript-eslint/no-explicit-any */
import { Timestamp } from 'firebase-admin/firestore'
import { beforeEach, describe, expect, it } from 'vitest'
import { call, clearFirestore, db } from './helpers.js'
import { correctOf, errorOf, seedQuestion, seedQuiz } from './attempt-helpers.js'

beforeEach(clearFirestore)

const ts = (ms: number) => Timestamp.fromMillis(ms)

/** Writes an attempt document directly. questionIds f0.. have canonical correct answer n % 4. */
async function putAttempt(quizId: string, id: string, fields: Record<string, unknown>) {
  await db()
    .doc(`quizzes/${quizId}/attempts/${quizId}.${id}`)
    .set({
      candidateKey: `key-${id}`,
      status: 'submitted',
      language: 'ur',
      questionIds: ['f0', 'f1', 'f2', 'f3'],
      answers: {},
      correctCount: 0,
      wrongCount: 0,
      unansweredCount: 0,
      submittedAt: ts(1000),
      timeTakenSec: 60,
      ...fields,
    })
}
const getAttempt = async (quizId: string, id: string) =>
  (await db().doc(`quizzes/${quizId}/attempts/${quizId}.${id}`).get()).data()!

describe('gradeQuiz (F1)', () => {
  it('grades submitted and timed-out attempts with the current answer key', async () => {
    const q = await seedQuiz()
    // f0..f3 have correct canonical answers 0,1,2,3
    await putAttempt(q.quizId, 'a', {
      answers: {
        f0: { selectedIndex: 0, answeredAt: ts(1) },
        f1: { selectedIndex: 3, answeredAt: ts(2) },
        f2: { selectedIndex: null, answeredAt: ts(3) },
      },
    })
    await putAttempt(q.quizId, 'b', {
      status: 'timed_out',
      answers: { f3: { selectedIndex: 3, answeredAt: ts(1) } },
    })
    await putAttempt(q.quizId, 'c', { status: 'in_progress', deadlineAt: ts(Date.now() + 600_000) })
    await putAttempt(q.quizId, 'd', { status: 'void' })
    await putAttempt(q.quizId, 'e', { status: 'pending', questionIds: [] })

    const r = await call('gradeQuiz', { quizId: q.quizId }, q.owner.token)
    expect(r.result).toEqual({ graded: 2, missingQuestionIds: [] })

    const a = await getAttempt(q.quizId, 'a')
    expect(a).toMatchObject({ correctCount: 1, wrongCount: 1, unansweredCount: 2 })
    expect(a.gradedAt.toMillis()).toBeGreaterThan(0)
    expect(a.answers.f0).toMatchObject({ selectedIndex: 0, result: 'correct' })
    expect(a.answers.f0.answeredAt.toMillis()).toBe(1)
    expect(a.answers.f1.result).toBe('wrong')
    expect(a.answers.f2).toMatchObject({ selectedIndex: null, result: 'unanswered' })
    expect(a.answers.f3).toEqual({ selectedIndex: null, answeredAt: null, result: 'unanswered' })
    expect(await getAttempt(q.quizId, 'b')).toMatchObject({
      correctCount: 1,
      wrongCount: 0,
      unansweredCount: 3,
    })
    for (const id of ['c', 'd', 'e'])
      expect((await getAttempt(q.quizId, id)).gradedAt).toBeUndefined()

    const log = (await db().collection('auditLog').where('quizId', '==', q.quizId).get()).docs
      .map((d) => d.data())
      .filter((d) => d.action === 'quiz_graded')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actorUid: q.owner.uid, after: { graded: 2 } })
  })

  it('grades a question that left the bank as unanswered and reports it once', async () => {
    const q = await seedQuiz()
    await putAttempt(q.quizId, 'a', {
      questionIds: ['f0', 'gone', 'gone2'],
      answers: { f0: { selectedIndex: 0 }, gone: { selectedIndex: 1 } },
    })
    await putAttempt(q.quizId, 'b', {
      questionIds: ['gone', 'f1'],
      answers: { f1: { selectedIndex: 1 } },
    })
    const r = await call('gradeQuiz', { quizId: q.quizId }, q.owner.token)
    expect(r.result!.graded).toBe(2)
    expect([...(r.result!.missingQuestionIds as string[])].sort()).toEqual(['gone', 'gone2'])
    expect(await getAttempt(q.quizId, 'a')).toMatchObject({
      correctCount: 1,
      wrongCount: 0,
      unansweredCount: 2,
    })
    expect((await getAttempt(q.quizId, 'a')).answers.gone.result).toBe('unanswered')
  })

  it('re-grades after an answer key change and is idempotent otherwise', async () => {
    const q = await seedQuiz()
    await putAttempt(q.quizId, 'a', { answers: { f0: { selectedIndex: 0 } } })
    await call('gradeQuiz', { quizId: q.quizId }, q.owner.token)
    const first = await getAttempt(q.quizId, 'a')
    expect(first.correctCount).toBe(1)

    const again = await call('gradeQuiz', { quizId: q.quizId }, q.owner.token)
    expect(again.result).toEqual({ graded: 1, missingQuestionIds: [] })
    expect(await getAttempt(q.quizId, 'a')).toEqual(first)

    await db().doc(`quizzes/${q.quizId}/questions/f0`).update({ correctIndex: 2 })
    await call('gradeQuiz', { quizId: q.quizId }, q.owner.token)
    expect(await getAttempt(q.quizId, 'a')).toMatchObject({ correctCount: 0, wrongCount: 1 })
    // inactive questions are still graded with their key
    await db().doc(`quizzes/${q.quizId}/questions/f0`).update({ active: false, correctIndex: 0 })
    await call('gradeQuiz', { quizId: q.quizId }, q.owner.token)
    expect(await getAttempt(q.quizId, 'a')).toMatchObject({ correctCount: 1, wrongCount: 0 })
  })

  it('first times out overdue attempts of this quiz only', async () => {
    const q = await seedQuiz()
    const other = await seedQuiz()
    const overdue = {
      status: 'in_progress',
      deadlineAt: ts(Date.now() - 60_000),
      durationSec: 1200,
    }
    await putAttempt(q.quizId, 'late', { ...overdue, answers: { f0: { selectedIndex: 0 } } })
    await putAttempt(q.quizId, 'live', { ...overdue, deadlineAt: ts(Date.now() + 600_000) })
    await putAttempt(other.quizId, 'late', overdue)
    const r = await call('gradeQuiz', { quizId: q.quizId }, q.owner.token)
    expect(r.result!.graded).toBe(1)
    expect(await getAttempt(q.quizId, 'late')).toMatchObject({
      status: 'timed_out',
      timeTakenSec: 1200,
      correctCount: 1,
    })
    expect((await getAttempt(q.quizId, 'live')).status).toBe('in_progress')
    expect((await getAttempt(other.quizId, 'late')).status).toBe('in_progress')
  })

  it('works with no attempts and with an empty bank', async () => {
    const q = await seedQuiz({ fiqh: 0, seerah: 0 })
    expect((await call('gradeQuiz', { quizId: q.quizId }, q.owner.token)).result).toEqual({
      graded: 0,
      missingQuestionIds: [],
    })
  })

  it('is owner-only and rejects malformed quiz ids', async () => {
    const q = await seedQuiz()
    const other = await seedQuiz()
    expect(errorOf(await call('gradeQuiz', { quizId: q.quizId }))).toMatchObject({
      status: 'UNAUTHENTICATED',
    })
    expect(errorOf(await call('gradeQuiz', { quizId: q.quizId }, other.owner.token))).toEqual({
      status: 'PERMISSION_DENIED',
      details: { code: 'not_owner' },
    })
    expect(errorOf(await call('gradeQuiz', { quizId: '..' }, q.owner.token)).details).toEqual({
      code: 'quiz_not_found',
    })
  })

  it('grades thousands of attempts in pages and batches', async () => {
    const q = await seedQuiz()
    await seedQuestion(q.quizId, 'x1', 'fiqh', 1)
    const writer = db().bulkWriter()
    const N = 1300
    for (let i = 0; i < N; i++) {
      const id = `${q.quizId}.n${String(i).padStart(5, '0')}`
      void writer.set(db().doc(`quizzes/${q.quizId}/attempts/${id}`), {
        candidateKey: `k${i}`,
        status: i % 2 ? 'submitted' : 'timed_out',
        questionIds: ['f0', 'f1', 'f2', 'f3', 'x1'],
        answers: { f0: { selectedIndex: i % 4 }, f1: { selectedIndex: 1 } },
        correctCount: 0,
        wrongCount: 0,
        unansweredCount: 0,
      })
    }
    await writer.close()
    const r = await call('gradeQuiz', { quizId: q.quizId }, q.owner.token)
    expect(r.result).toEqual({ graded: N, missingQuestionIds: [] })
    const all = await db().collection(`quizzes/${q.quizId}/attempts`).get()
    expect(all.size).toBe(N)
    for (const d of all.docs) {
      const a = d.data()
      expect(a.gradedAt).toBeDefined()
      const i = Number(d.id.split('.n')[1])
      const f0ok = i % 4 === correctOf(0)
      expect(a.correctCount).toBe(1 + (f0ok ? 1 : 0)) // f1 always right, f0 right when i % 4 === 0
      expect(a.correctCount + a.wrongCount + a.unansweredCount).toBe(5)
    }
  }, 120_000)
})
