import { beforeEach, describe, expect, it } from 'vitest'
import { call, clearFirestore, createUser, db } from './helpers.js'

beforeEach(clearFirestore)

describe('ensureAdmin (B1)', () => {
  it('rejects unauthenticated callers', async () => {
    const r = await call('ensureAdmin', { name: 'Ali' })
    expect(r.error?.status).toBe('UNAUTHENTICATED')
    expect(r.error?.details).toEqual({ code: 'unauthenticated' })
  })

  it('creates admins/{uid} on first call and writes admin_registered once', async () => {
    const u = await createUser()
    const r = await call('ensureAdmin', { name: 'Ali' }, u.token)
    expect(r.result).toEqual({ uid: u.uid })
    const snap = await db().doc(`admins/${u.uid}`).get()
    expect(snap.data()).toMatchObject({ name: 'Ali', email: u.email, role: 'creator' })
    expect(snap.data()!.createdAt.toDate).toBeTypeOf('function')
    const log = await db().collection('auditLog').where('actorUid', '==', u.uid).get()
    expect(log.size).toBe(1)
    expect(log.docs[0]!.data()).toMatchObject({
      action: 'admin_registered',
      quizId: null,
      before: null,
    })
    expect(log.docs[0]!.data().at.toDate).toBeTypeOf('function')
  })

  it('is idempotent: keeps createdAt, updates a non-empty name, no second audit entry', async () => {
    const u = await createUser()
    await call('ensureAdmin', { name: 'Ali' }, u.token)
    const first = (await db().doc(`admins/${u.uid}`).get()).data()!
    await call('ensureAdmin', { name: 'Ali Khan' }, u.token)
    await call('ensureAdmin', { name: '   ' }, u.token)
    const second = (await db().doc(`admins/${u.uid}`).get()).data()!
    expect(second.name).toBe('Ali Khan')
    expect(second.createdAt.isEqual(first.createdAt)).toBe(true)
    const log = await db().collection('auditLog').where('actorUid', '==', u.uid).get()
    expect(log.size).toBe(1)
  })

  it('requires a name on the first call', async () => {
    const u = await createUser()
    for (const data of [{ name: '' }, { name: '  ' }, {}]) {
      const r = await call('ensureAdmin', data, u.token)
      expect(r.error?.status).toBe('INVALID_ARGUMENT')
      expect(r.error?.details).toEqual({
        code: 'validation_failed',
        errors: [{ field: 'name', code: 'name_required' }],
      })
    }
    expect((await db().doc(`admins/${u.uid}`).get()).exists).toBe(false)
  })
})
