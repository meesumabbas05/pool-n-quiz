import { Timestamp } from 'firebase-admin/firestore'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearFirestore, db } from './helpers.js'
import { attemptDoc, identity, seedQuiz, start } from './attempt-helpers.js'
import { expireOverdueAttempts } from '../../src/index.js'

beforeEach(clearFirestore)

describe('expireOverdueAttempts (D6)', () => {
  it('is exported by name from the functions entry point', async () => {
    const mod = await import('../../src/index.js')
    expect(mod.expireOverdueAttempts).toBeTypeOf('function')
    expect(mod.expireAttempts).toBeDefined()
  })

  it('times out in-progress attempts more than 10 s past their deadline, in every quiz', async () => {
    const a = await seedQuiz()
    const b = await seedQuiz({ config: { durationSec: 600 } })
    const overdue = [await start(a.slug, identity()), await start(b.slug, identity())]
    const inGrace = await start(a.slug, identity())
    const running = await start(a.slug, identity())
    const finished = await start(a.slug, identity())
    const deadline = Timestamp.fromMillis(Date.now() - 30_000)
    const ref = (qid: string, id: string) => db().doc(`quizzes/${qid}/attempts/${id}`)
    await ref(a.quizId, overdue[0]!.attemptId).update({ deadlineAt: deadline })
    await ref(b.quizId, overdue[1]!.attemptId).update({ deadlineAt: deadline })
    await ref(a.quizId, inGrace.attemptId).update({
      deadlineAt: Timestamp.fromMillis(Date.now() - 4000),
    })
    await ref(a.quizId, finished.attemptId).update({ status: 'submitted', deadlineAt: deadline })

    expect(await expireOverdueAttempts(Date.now())).toBe(2)

    const first = (await attemptDoc(a.quizId, overdue[0]!.attemptId))!
    expect(first.status).toBe('timed_out')
    expect(first.submittedAt.toMillis()).toBe(deadline.toMillis())
    expect(first.timeTakenSec).toBe(1200)
    const second = (await attemptDoc(b.quizId, overdue[1]!.attemptId))!
    expect(second.status).toBe('timed_out')
    expect(second.timeTakenSec).toBe(600)
    expect((await attemptDoc(a.quizId, inGrace.attemptId))!.status).toBe('in_progress')
    expect((await attemptDoc(a.quizId, running.attemptId))!.status).toBe('in_progress')
    expect((await attemptDoc(a.quizId, finished.attemptId))!.status).toBe('submitted')
    // nothing left to do the second time
    expect(await expireOverdueAttempts(Date.now())).toBe(0)
  })

  it('uses the given time, not the clock', async () => {
    const q = await seedQuiz()
    const s = await start(q.slug, identity())
    expect(await expireOverdueAttempts(Date.now())).toBe(0)
    expect(await expireOverdueAttempts(s.deadlineAt + 10_000)).toBe(0)
    expect(await expireOverdueAttempts(s.deadlineAt + 10_001)).toBe(1)
    expect((await attemptDoc(q.quizId, s.attemptId))!.status).toBe('timed_out')
  })

  it('does not touch pending, approved or void attempts, and handles many', async () => {
    const q = await seedQuiz({ fiqh: 12, seerah: 4 })
    const past = Timestamp.fromMillis(Date.now() - 60_000)
    const ids: string[] = []
    for (let i = 0; i < 25; i++) {
      const s = await start(q.slug, identity())
      ids.push(s.attemptId)
      await db().doc(`quizzes/${q.quizId}/attempts/${s.attemptId}`).update({ deadlineAt: past })
    }
    await db().doc(`quizzes/${q.quizId}/attempts/${ids[0]}`).update({ status: 'void' })
    await db().doc(`quizzes/${q.quizId}/attempts/${ids[1]}`).update({ status: 'pending' })
    expect(await expireOverdueAttempts(Date.now())).toBe(23)
    expect((await attemptDoc(q.quizId, ids[0]!))!.status).toBe('void')
    expect((await attemptDoc(q.quizId, ids[1]!))!.status).toBe('pending')
  })

  it('removes expired rate-limit counters and keeps live ones', async () => {
    await db()
      .doc('rateLimits/old')
      .set({ count: 3, expireAt: Timestamp.fromMillis(Date.now() - 1000) })
    await db()
      .doc('rateLimits/live')
      .set({ count: 3, expireAt: Timestamp.fromMillis(Date.now() + 3_600_000) })
    await expireOverdueAttempts(Date.now())
    expect((await db().doc('rateLimits/old').get()).exists).toBe(false)
    expect((await db().doc('rateLimits/live').get()).exists).toBe(true)
  })
})
