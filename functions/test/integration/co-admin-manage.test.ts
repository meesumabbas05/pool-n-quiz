/* eslint-disable @typescript-eslint/no-explicit-any */
import { getAuth } from 'firebase-admin/auth'
import { beforeEach, describe, expect, it } from 'vitest'
import { call, clearFirestore, createUser, createVerifiedUser, db, validConfig } from './helpers.js'

// Stage H2: addQuizAdmin / removeQuizAdmin.

beforeEach(clearFirestore)

let n = 0
const newEmail = () => `invitee${Date.now()}-${n++}@example.com`

async function setup() {
  const owner = await createUser()
  const other = await createUser()
  const r = await call('createQuiz', { config: validConfig() }, owner.token)
  const quizId = (r.result as { quizId: string }).quizId
  return { owner, other, quizId }
}

const quiz = async (quizId: string) => (await db().doc(`quizzes/${quizId}`).get()).data()!
const audit = async (quizId: string, action: string) =>
  (await db().collection('auditLog').where('quizId', '==', quizId).get()).docs
    .map((d) => d.data())
    .filter((d) => d.action === action)

describe('addQuizAdmin', () => {
  it('requires sign-in and a usable quiz id', async () => {
    const { owner, quizId } = await setup()
    const a = await call('addQuizAdmin', { quizId, email: 'a@b.co' })
    expect(a.error?.status).toBe('UNAUTHENTICATED')
    expect(a.error?.details).toEqual({ code: 'unauthenticated' })
    for (const id of [undefined, 'nope', 5, 'a/b']) {
      const r = await call('addQuizAdmin', { quizId: id, email: 'a@b.co' }, owner.token)
      expect(r.error?.status).toBe('NOT_FOUND')
      expect(r.error?.details).toEqual({ code: 'quiz_not_found' })
    }
  })

  it('refuses a stranger with not_owner and a co-admin with owner_only', async () => {
    const { owner, other, quizId } = await setup()
    const co = await createVerifiedUser()
    expect(
      (await call('addQuizAdmin', { quizId, email: co.email }, owner.token)).error,
    ).toBeUndefined()
    const no = await call('addQuizAdmin', { quizId, email: 'x@y.co' }, other.token)
    expect(no.error?.status).toBe('PERMISSION_DENIED')
    expect(no.error?.details).toEqual({ code: 'not_owner' })
    const cw = await call('addQuizAdmin', { quizId, email: 'x@y.co' }, co.token)
    expect(cw.error?.status).toBe('PERMISSION_DENIED')
    expect(cw.error?.details).toEqual({ code: 'owner_only' })
  })

  it('adds an existing account without creating one, trims and lower-cases the email', async () => {
    const { owner, quizId } = await setup()
    const co = await createVerifiedUser()
    const r = await call(
      'addQuizAdmin',
      { quizId, email: `  ${co.email.toUpperCase()} ` },
      owner.token,
    )
    expect(r.error).toBeUndefined()
    expect(r.result).toEqual({ uid: co.uid, email: co.email, created: false, verified: true })
    const q = await quiz(quizId)
    expect(q.adminUids).toEqual([co.uid])
    expect(q.coAdmins[co.uid]).toMatchObject({ email: co.email, addedBy: owner.uid })
    expect(q.coAdmins[co.uid].addedAt.toDate).toBeTypeOf('function')
    expect(q.ownerUid).toBe(owner.uid)
    const log = await audit(quizId, 'quiz_admin_added')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actorUid: owner.uid, after: { uid: co.uid, email: co.email } })
  })

  it('creates an account with no password for an unknown email, plus admins/{uid}', async () => {
    const { owner, quizId } = await setup()
    const email = newEmail()
    const r = await call('addQuizAdmin', { quizId, email }, owner.token)
    expect(r.error).toBeUndefined()
    expect(r.result).toMatchObject({ email, created: true, verified: false })
    const uid = (r.result as any).uid
    const user = await getAuth().getUser(uid)
    expect(user.email).toBe(email)
    expect(user.emailVerified).toBe(false)
    expect(user.passwordHash).toBeFalsy()
    const admin = (await db().doc(`admins/${uid}`).get()).data()!
    expect(admin).toMatchObject({ name: email, email, role: 'creator' })
    expect((await quiz(quizId)).adminUids).toEqual([uid])
  })

  it('keeps an existing admins/{uid} document as it is', async () => {
    const { owner, quizId } = await setup()
    const co = await createVerifiedUser()
    await db().doc(`admins/${co.uid}`).set({ name: 'Real Name', email: co.email, role: 'creator' })
    await call('addQuizAdmin', { quizId, email: co.email }, owner.token)
    expect((await db().doc(`admins/${co.uid}`).get()).get('name')).toBe('Real Name')
  })

  it('rejects malformed emails with email_invalid and changes nothing', async () => {
    const { owner, quizId } = await setup()
    const bad = [
      '',
      'plain',
      'a@b',
      '@b.co',
      'a@@b.co',
      'a b@c.co',
      'a@b .co',
      5,
      null,
      `${'a'.repeat(250)}@b.co`,
    ]
    for (const email of bad) {
      const r = await call('addQuizAdmin', { quizId, email }, owner.token)
      expect(r.error?.status, String(email)).toBe('INVALID_ARGUMENT')
      expect(r.error?.details).toEqual({
        code: 'validation_failed',
        errors: [{ field: 'email', code: 'email_invalid' }],
      })
    }
    expect((await quiz(quizId)).adminUids).toEqual([])
  })

  it('refuses the owner by email (any case) with already_owner', async () => {
    const { owner, quizId } = await setup()
    const r = await call('addQuizAdmin', { quizId, email: owner.email.toUpperCase() }, owner.token)
    expect(r.error?.details).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'email', code: 'already_owner' }],
    })
    expect((await quiz(quizId)).adminUids).toEqual([])
  })

  it('refuses a second add of the same email with already_admin', async () => {
    const { owner, quizId } = await setup()
    const co = await createVerifiedUser()
    await call('addQuizAdmin', { quizId, email: co.email }, owner.token)
    const r = await call('addQuizAdmin', { quizId, email: co.email }, owner.token)
    expect(r.error?.details).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'email', code: 'already_admin' }],
    })
    expect((await quiz(quizId)).adminUids).toEqual([co.uid])
    expect(await audit(quizId, 'quiz_admin_added')).toHaveLength(1)
  })

  it('allows 20 co-admins and refuses the 21st with too_many_admins', async () => {
    const { owner, quizId } = await setup()
    const fake = Array.from({ length: 20 }, (_, i) => `uid${i}`)
    await db()
      .doc(`quizzes/${quizId}`)
      .update({
        adminUids: fake,
        coAdmins: Object.fromEntries(
          fake.map((u) => [u, { email: `${u}@x.co`, addedAt: new Date(), addedBy: owner.uid }]),
        ),
      })
    const r = await call('addQuizAdmin', { quizId, email: newEmail() }, owner.token)
    expect(r.error?.status).toBe('FAILED_PRECONDITION')
    expect(r.error?.details).toEqual({ code: 'too_many_admins' })
    await db()
      .doc(`quizzes/${quizId}`)
      .update({ adminUids: fake.slice(1) })
    const ok = await call('addQuizAdmin', { quizId, email: newEmail() }, owner.token)
    expect(ok.error).toBeUndefined()
  })

  it('works on an archived quiz', async () => {
    const { owner, quizId } = await setup()
    await call('archiveQuiz', { quizId, archived: true }, owner.token)
    const r = await call('addQuizAdmin', { quizId, email: newEmail() }, owner.token)
    expect(r.error).toBeUndefined()
  })

  it('works on an old quiz document without adminUids', async () => {
    const { owner, quizId } = await setup()
    const { FieldValue } = await import('firebase-admin/firestore')
    await db()
      .doc(`quizzes/${quizId}`)
      .update({ adminUids: FieldValue.delete(), coAdmins: FieldValue.delete() })
    const r = await call('addQuizAdmin', { quizId, email: newEmail() }, owner.token)
    expect(r.error).toBeUndefined()
    expect((await quiz(quizId)).adminUids).toHaveLength(1)
  })

  it('gives the new co-admin access at once', async () => {
    const { owner, quizId } = await setup()
    const co = await createVerifiedUser()
    const before = await call('setManualState', { quizId, state: 'open' }, co.token)
    expect(before.error?.details).toEqual({ code: 'not_owner' })
    await call('addQuizAdmin', { quizId, email: co.email }, owner.token)
    const after = await call('setManualState', { quizId, state: 'open' }, co.token)
    expect(after.error).toBeUndefined()
  })
})

describe('removeQuizAdmin', () => {
  async function withCo() {
    const s = await setup()
    const co = await createVerifiedUser()
    await call('addQuizAdmin', { quizId: s.quizId, email: co.email }, s.owner.token)
    return { ...s, co }
  }

  it('requires sign-in, a quiz, and the owner', async () => {
    const { owner, other, co, quizId } = await withCo()
    expect((await call('removeQuizAdmin', { quizId, uid: co.uid })).error?.status).toBe(
      'UNAUTHENTICATED',
    )
    const nf = await call('removeQuizAdmin', { quizId: 'nope', uid: co.uid }, owner.token)
    expect(nf.error?.details).toEqual({ code: 'quiz_not_found' })
    const no = await call('removeQuizAdmin', { quizId, uid: co.uid }, other.token)
    expect(no.error?.details).toEqual({ code: 'not_owner' })
    const cw = await call('removeQuizAdmin', { quizId, uid: co.uid }, co.token)
    expect(cw.error?.status).toBe('PERMISSION_DENIED')
    expect(cw.error?.details).toEqual({ code: 'owner_only' })
    expect((await quiz(quizId)).adminUids).toEqual([co.uid])
  })

  it('removes access at once, keeps the account and admins doc, and audits', async () => {
    const { owner, co, quizId } = await withCo()
    const r = await call('removeQuizAdmin', { quizId, uid: co.uid }, owner.token)
    expect(r.result).toEqual({ ok: true })
    const q = await quiz(quizId)
    expect(q.adminUids).toEqual([])
    expect(q.coAdmins).toEqual({})
    const refused = await call('setManualState', { quizId, state: 'open' }, co.token)
    expect(refused.error?.details).toEqual({ code: 'not_owner' })
    expect((await getAuth().getUser(co.uid)).uid).toBe(co.uid)
    const log = await audit(quizId, 'quiz_admin_removed')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({
      actorUid: owner.uid,
      before: { uid: co.uid, email: co.email },
    })
  })

  it('answers admin_not_found for the owner, strangers, bad ids and a repeated removal', async () => {
    const { owner, other, co, quizId } = await withCo()
    for (const uid of [owner.uid, other.uid, 'nope', 5, undefined, 'a/b']) {
      const r = await call('removeQuizAdmin', { quizId, uid }, owner.token)
      expect(r.error?.status, String(uid)).toBe('NOT_FOUND')
      expect(r.error?.details).toEqual({ code: 'admin_not_found' })
    }
    await call('removeQuizAdmin', { quizId, uid: co.uid }, owner.token)
    const again = await call('removeQuizAdmin', { quizId, uid: co.uid }, owner.token)
    expect(again.error?.details).toEqual({ code: 'admin_not_found' })
    expect((await quiz(quizId)).ownerUid).toBe(owner.uid)
  })

  it('lets the removed person be added again', async () => {
    const { owner, co, quizId } = await withCo()
    await call('removeQuizAdmin', { quizId, uid: co.uid }, owner.token)
    const r = await call('addQuizAdmin', { quizId, email: co.email }, owner.token)
    expect(r.result).toEqual({ uid: co.uid, email: co.email, created: false, verified: true })
  })
})
