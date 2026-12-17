/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from 'vitest'
import { call, clearFirestore, createUser, db, validConfig } from './helpers.js'

beforeEach(clearFirestore)

async function setup() {
  const owner = await createUser()
  const r = await call('createQuiz', { config: validConfig() }, owner.token)
  return { owner, quizId: (r.result as { quizId: string }).quizId }
}

async function audit(quizId: string, action: string) {
  const s = await db().collection('auditLog').where('quizId', '==', quizId).get()
  return s.docs.map((d) => d.data()).filter((d) => d.action === action)
}

const win = { label: 'Hall A', startAt: 1_800_000_000_000, endAt: 1_800_003_600_000 }

describe('saveWindow (D1)', () => {
  it('requires sign-in, ownership and an existing quiz', async () => {
    const { owner, quizId } = await setup()
    const other = await createUser()
    expect((await call('saveWindow', { quizId, window: win })).error?.details).toEqual({
      code: 'unauthenticated',
    })
    const notOwner = await call('saveWindow', { quizId, window: win }, other.token)
    expect(notOwner.error?.status).toBe('PERMISSION_DENIED')
    expect(notOwner.error?.details).toEqual({ code: 'not_owner' })
    const missing = await call('saveWindow', { quizId: 'nope', window: win }, owner.token)
    expect(missing.error?.status).toBe('NOT_FOUND')
    expect(missing.error?.details).toEqual({ code: 'quiz_not_found' })
    expect((await db().collection(`quizzes/${quizId}/windows`).get()).size).toBe(0)
  })

  it('creates a window with a generated id, stores Timestamps and audits window_saved', async () => {
    const { owner, quizId } = await setup()
    const r = await call('saveWindow', { quizId, window: win }, owner.token)
    const { windowId } = r.result as { windowId: string }
    expect(windowId).toBeTypeOf('string')
    const d = (await db().doc(`quizzes/${quizId}/windows/${windowId}`).get()).data()!
    expect(d.label).toBe('Hall A')
    expect(d.startAt.toMillis()).toBe(win.startAt)
    expect(d.endAt.toMillis()).toBe(win.endAt)
    const log = await audit(quizId, 'window_saved')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actorUid: owner.uid, before: null })
    expect(log[0]!.after).toMatchObject({
      id: windowId,
      label: 'Hall A',
      ...{ startAt: win.startAt },
    })
  })

  it('stores label null when absent and overwrites an existing id', async () => {
    const { owner, quizId } = await setup()
    const first = await call(
      'saveWindow',
      { quizId, window: { startAt: 1000, endAt: 2000 } },
      owner.token,
    )
    const { windowId } = first.result as { windowId: string }
    expect((await db().doc(`quizzes/${quizId}/windows/${windowId}`).get()).data()!.label).toBeNull()
    const again = await call(
      'saveWindow',
      { quizId, window: { id: windowId, label: 'Moved', startAt: 3000, endAt: 4000 } },
      owner.token,
    )
    expect(again.result).toEqual({ windowId })
    const all = await db().collection(`quizzes/${quizId}/windows`).get()
    expect(all.size).toBe(1)
    expect(all.docs[0]!.data().label).toBe('Moved')
    const log = await audit(quizId, 'window_saved')
    expect(log).toHaveLength(2)
    expect(log.find((l) => l.before !== null)!.before).toMatchObject({
      id: windowId,
      startAt: 1000,
    })
  })

  it('creates at a caller-supplied id that does not exist yet', async () => {
    const { owner, quizId } = await setup()
    const r = await call('saveWindow', { quizId, window: { id: 'hall-1', ...win } }, owner.token)
    expect(r.result).toEqual({ windowId: 'hall-1' })
    expect((await db().doc(`quizzes/${quizId}/windows/hall-1`).get()).exists).toBe(true)
  })

  it('rejects endAt <= startAt with window_invalid and writes nothing', async () => {
    const { owner, quizId } = await setup()
    for (const w of [
      { startAt: 2000, endAt: 2000 },
      { startAt: 2000, endAt: 1000 },
    ]) {
      const r = await call('saveWindow', { quizId, window: w }, owner.token)
      expect(r.error?.status).toBe('INVALID_ARGUMENT')
      expect(r.error?.details).toEqual({
        code: 'validation_failed',
        errors: [{ field: 'window', code: 'window_invalid' }],
      })
    }
    expect((await db().collection(`quizzes/${quizId}/windows`).get()).size).toBe(0)
    expect(await audit(quizId, 'window_saved')).toHaveLength(0)
  })

  it('checks the type and size of every field and never answers internal', async () => {
    const { owner, quizId } = await setup()
    const errorsOf = async (window: unknown) => {
      const r = await call('saveWindow', { quizId, window }, owner.token)
      expect(r.error?.status).toBe('INVALID_ARGUMENT')
      return (r.error!.details as any).errors
    }
    expect(await errorsOf(undefined)).toEqual([{ field: 'window', code: 'type_invalid' }])
    expect(await errorsOf([1])).toEqual([{ field: 'window', code: 'type_invalid' }])
    expect(await errorsOf({ ...win, startAt: '1' })).toEqual([
      { field: 'window.startAt', code: 'type_invalid' },
    ])
    expect(await errorsOf({ ...win, endAt: null })).toEqual([
      { field: 'window.endAt', code: 'type_invalid' },
    ])
    expect(await errorsOf({ ...win, label: 5 })).toEqual([
      { field: 'window.label', code: 'type_invalid' },
    ])
    expect(await errorsOf({ ...win, label: 'x'.repeat(101) })).toEqual([
      { field: 'window.label', code: 'label_too_long' },
    ])
    expect(await errorsOf({ ...win, id: 5 })).toEqual([
      { field: 'window.id', code: 'type_invalid' },
    ])
    expect(await errorsOf({ ...win, id: 'a/b' })).toEqual([
      { field: 'window.id', code: 'id_invalid' },
    ])
    // beyond what a Timestamp can hold
    expect(await errorsOf({ startAt: 0, endAt: 1e16 })).toEqual([
      { field: 'window', code: 'window_invalid' },
    ])
    // a label of exactly 100 characters is fine
    const ok = await call(
      'saveWindow',
      { quizId, window: { ...win, label: 'x'.repeat(100) } },
      owner.token,
    )
    expect(ok.error).toBeUndefined()
  })
})

describe('deleteWindow (D1)', () => {
  it('deletes the window and audits window_deleted', async () => {
    const { owner, quizId } = await setup()
    const { windowId } = (await call('saveWindow', { quizId, window: win }, owner.token))
      .result as {
      windowId: string
    }
    const r = await call('deleteWindow', { quizId, windowId }, owner.token)
    expect(r.result).toEqual({ ok: true })
    expect((await db().doc(`quizzes/${quizId}/windows/${windowId}`).get()).exists).toBe(false)
    const log = await audit(quizId, 'window_deleted')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actorUid: owner.uid, after: null })
    expect(log[0]!.before).toMatchObject({ id: windowId, label: 'Hall A' })
  })

  it('refuses non-owners and unknown windows, and audits nothing', async () => {
    const { owner, quizId } = await setup()
    const other = await createUser()
    const { windowId } = (await call('saveWindow', { quizId, window: win }, owner.token))
      .result as {
      windowId: string
    }
    expect((await call('deleteWindow', { quizId, windowId })).error?.details).toEqual({
      code: 'unauthenticated',
    })
    const no = await call('deleteWindow', { quizId, windowId }, other.token)
    expect(no.error?.details).toEqual({ code: 'not_owner' })
    for (const bad of ['missing', 5, '', 'a/b']) {
      const r = await call('deleteWindow', { quizId, windowId: bad }, owner.token)
      expect(r.error?.status).toBe('NOT_FOUND')
      expect(r.error?.details).toEqual({ code: 'window_not_found' })
    }
    expect((await db().doc(`quizzes/${quizId}/windows/${windowId}`).get()).exists).toBe(true)
    expect(await audit(quizId, 'window_deleted')).toHaveLength(0)
  })
})

describe('setManualState (D1)', () => {
  const stored = async (quizId: string) =>
    (await db().doc(`quizzes/${quizId}`).get()).data()!.manualState

  it('requires sign-in and ownership', async () => {
    const { quizId } = await setup()
    const other = await createUser()
    expect((await call('setManualState', { quizId, state: 'open' })).error?.details).toEqual({
      code: 'unauthenticated',
    })
    expect(
      (await call('setManualState', { quizId, state: 'open' }, other.token)).error?.details,
    ).toEqual({
      code: 'not_owner',
    })
  })

  it('opens now with no end and audits quiz_opened', async () => {
    const { owner, quizId } = await setup()
    const before = Date.now()
    const r = await call('setManualState', { quizId, state: 'open' }, owner.token)
    const m = (r.result as any).manualState
    expect(m.state).toBe('open')
    expect(m.until).toBeNull()
    expect(m.setAt).toBeGreaterThanOrEqual(before - 2000)
    expect(m.setAt).toBeLessThanOrEqual(Date.now() + 2000)
    const s = await stored(quizId)
    expect(s.state).toBe('open')
    expect(s.until).toBeNull()
    expect(s.setAt.toMillis()).toBe(m.setAt)
    const log = await audit(quizId, 'quiz_opened')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({
      actorUid: owner.uid,
      before: { state: null, until: null, setAt: null },
    })
    expect(log[0]!.after).toEqual(m)
  })

  it('open with closeAfterHours sets until = setAt + hours', async () => {
    const { owner, quizId } = await setup()
    const r = await call(
      'setManualState',
      { quizId, state: 'open', closeAfterHours: 2.5 },
      owner.token,
    )
    const m = (r.result as any).manualState
    expect(m.until - m.setAt).toBe(2.5 * 3_600_000)
    expect((await stored(quizId)).until.toMillis()).toBe(m.until)
  })

  it('closed ignores closeAfterHours for until, and audits quiz_closed', async () => {
    const { owner, quizId } = await setup()
    const r = await call(
      'setManualState',
      { quizId, state: 'closed', closeAfterHours: 3 },
      owner.token,
    )
    const m = (r.result as any).manualState
    expect(m).toMatchObject({ state: 'closed', until: null })
    expect(await audit(quizId, 'quiz_closed')).toHaveLength(1)
  })

  it('null clears all three fields and audits manual_cleared', async () => {
    const { owner, quizId } = await setup()
    await call('setManualState', { quizId, state: 'open', closeAfterHours: 1 }, owner.token)
    const r = await call('setManualState', { quizId, state: null }, owner.token)
    expect((r.result as any).manualState).toEqual({ state: null, until: null, setAt: null })
    expect(await stored(quizId)).toEqual({ state: null, until: null, setAt: null })
    expect(await audit(quizId, 'manual_cleared')).toHaveLength(1)
  })

  it('rejects a bad closeAfterHours with close_after_invalid and changes nothing', async () => {
    const { owner, quizId } = await setup()
    for (const hours of [0, -1, '2', true, {}, [], 721, 1e9]) {
      const r = await call(
        'setManualState',
        { quizId, state: 'open', closeAfterHours: hours },
        owner.token,
      )
      expect(r.error?.status).toBe('INVALID_ARGUMENT')
      expect(r.error?.details).toEqual({
        code: 'validation_failed',
        errors: [{ field: 'closeAfterHours', code: 'close_after_invalid' }],
      })
    }
    expect(await stored(quizId)).toEqual({ state: null, until: null, setAt: null })
    expect(await audit(quizId, 'quiz_opened')).toHaveLength(0)
    // 720 is the largest allowed
    const ok = await call(
      'setManualState',
      { quizId, state: 'open', closeAfterHours: 720 },
      owner.token,
    )
    expect(ok.error).toBeUndefined()
  })

  it('rejects an unknown state', async () => {
    const { owner, quizId } = await setup()
    for (const state of ['maybe', 1, undefined, {}]) {
      const r = await call('setManualState', { quizId, state }, owner.token)
      expect(r.error?.details).toEqual({
        code: 'validation_failed',
        errors: [{ field: 'state', code: 'state_invalid' }],
      })
    }
  })
})
