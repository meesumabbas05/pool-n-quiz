/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from 'vitest'
import { call, clearFirestore, db } from './helpers.js'
import { seedQuiz, setState } from './attempt-helpers.js'

beforeEach(clearFirestore)

describe('getQuizPublic (D2)', () => {
  it('returns only the public fields, no questions, and needs no sign-in', async () => {
    const q = await seedQuiz({ open: false })
    const r = await call('getQuizPublic', { slug: q.slug })
    expect(r.error).toBeUndefined()
    expect(r.result).toEqual({
      quizId: q.quizId,
      title: q.config.title,
      languages: ['ur', 'en'],
      open: false,
      windowLabel: null,
      durationSec: 1200,
      questionsPerAttempt: 4,
      tabWarningText: { ur: 'واپس آئیں' },
    })
  })

  it('reports an unknown, malformed or archived slug as quiz_not_found', async () => {
    const q = await seedQuiz()
    await call('archiveQuiz', { quizId: q.quizId, archived: true }, q.owner.token)
    for (const slug of ['nope-nope', q.slug, '', 5, null, undefined, 'a/b', 'x'.repeat(101), {}]) {
      const r = await call('getQuizPublic', { slug })
      expect(r.error?.status).toBe('NOT_FOUND')
      expect(r.error?.details).toEqual({ code: 'quiz_not_found' })
    }
    await call('archiveQuiz', { quizId: q.quizId, archived: false }, q.owner.token)
    expect((await call('getQuizPublic', { slug: q.slug })).error).toBeUndefined()
  })

  it('does not answer internal for odd request bodies', async () => {
    for (const data of [null, 'x', 5, [], { slug: ['a'] }]) {
      const r = await call('getQuizPublic', data)
      expect(r.error?.details).toEqual({ code: 'quiz_not_found' })
    }
  })

  it('follows the manual switch', async () => {
    const q = await seedQuiz({ open: false })
    expect(((await call('getQuizPublic', { slug: q.slug })).result as any).open).toBe(false)
    await setState(q.owner, q.quizId, 'open')
    const open = (await call('getQuizPublic', { slug: q.slug })).result as any
    expect(open.open).toBe(true)
    expect(open.windowLabel).toBeNull()
    await setState(q.owner, q.quizId, 'closed')
    expect(((await call('getQuizPublic', { slug: q.slug })).result as any).open).toBe(false)
  })

  it('opens and closes on the window schedule and names the current window', async () => {
    const q = await seedQuiz({ open: false })
    const now = Date.now()
    await call(
      'saveWindow',
      {
        quizId: q.quizId,
        window: { label: 'Hall A', startAt: now - 60_000, endAt: now + 3_600_000 },
      },
      q.owner.token,
    )
    await call(
      'saveWindow',
      {
        quizId: q.quizId,
        window: { label: 'Later', startAt: now + 7_200_000, endAt: now + 9_000_000 },
      },
      q.owner.token,
    )
    const r = (await call('getQuizPublic', { slug: q.slug })).result as any
    expect(r.open).toBe(true)
    expect(r.windowLabel).toBe('Hall A')
    // manual close overrides the running window until the next one starts
    await setState(q.owner, q.quizId, 'closed')
    const closed = (await call('getQuizPublic', { slug: q.slug })).result as any
    expect(closed.open).toBe(false)
    expect(closed.windowLabel).toBeNull()
  })

  it('a manual close-after-hours switch expires', async () => {
    const q = await seedQuiz({ open: false })
    await setState(q.owner, q.quizId, 'open', 1)
    expect(((await call('getQuizPublic', { slug: q.slug })).result as any).open).toBe(true)
    // pretend the switch was set two hours ago
    const ref = db().doc(`quizzes/${q.quizId}`)
    const m = (await ref.get()).data()!.manualState
    const back = (t: { toMillis(): number }) => t.toMillis() - 7_200_000
    const { Timestamp } = await import('firebase-admin/firestore')
    await ref.update({
      manualState: {
        state: 'open',
        setAt: Timestamp.fromMillis(back(m.setAt)),
        until: Timestamp.fromMillis(back(m.until)),
      },
    })
    expect(((await call('getQuizPublic', { slug: q.slug })).result as any).open).toBe(false)
  })
})
