/* eslint-disable @typescript-eslint/no-explicit-any */
import { getAuth } from 'firebase-admin/auth'
import { FieldValue } from 'firebase-admin/firestore'
import { beforeEach, describe, expect, it } from 'vitest'
import {
  call,
  clearFirestore,
  createUser,
  createVerifiedUser,
  db,
  signIn,
  validConfig,
} from './helpers.js'

// Stage H6 (review H-1): a co-admin needs a verified email on their token. Completing the
// set-password link proves inbox ownership and marks the email verified.

beforeEach(clearFirestore)

const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'
let n = 0
const newEmail = () => `h6-${Date.now()}-${n++}@example.com`

async function setup() {
  const owner = await createUser()
  const r = await call('createQuiz', { config: validConfig() }, owner.token)
  return { owner, quizId: (r.result as { quizId: string }).quizId }
}
const quiz = async (quizId: string) => (await db().doc(`quizzes/${quizId}`).get()).data()!

/** What the Firebase "set your password" email does, driven through the Auth emulator. */
async function completePasswordReset(email: string, newPassword: string) {
  const base = `http://${AUTH}`
  await fetch(`${base}/identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=fake`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ requestType: 'PASSWORD_RESET', email }),
  })
  const codes = (await (await fetch(`${base}/emulator/v1/projects/demo-quiz/oobCodes`)).json()) as {
    oobCodes: { email: string; requestType: string; oobCode: string }[]
  }
  const mine = codes.oobCodes.filter((c) => c.email === email && c.requestType === 'PASSWORD_RESET')
  const oobCode = mine[mine.length - 1]!.oobCode
  const r = await fetch(
    `${base}/identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=fake`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ oobCode, newPassword }),
    },
  )
  expect(r.status).toBe(200)
}

describe('verified email is required for co-admin access (H6)', () => {
  it('addQuizAdmin reports verified and stores it on the co-admin entry', async () => {
    const { owner, quizId } = await setup()
    const ok = await createVerifiedUser()
    const bare = await createUser()
    const a = await call('addQuizAdmin', { quizId, email: ok.email }, owner.token)
    const b = await call('addQuizAdmin', { quizId, email: bare.email }, owner.token)
    expect(a.result).toEqual({ uid: ok.uid, email: ok.email, created: false, verified: true })
    expect(b.result).toEqual({ uid: bare.uid, email: bare.email, created: false, verified: false })
    const q = await quiz(quizId)
    expect(q.coAdmins[ok.uid].verified).toBe(true)
    expect(q.coAdmins[bare.uid].verified).toBe(false)
  })

  it('a self-registered (squatter) account gets no access after being added', async () => {
    const { owner, quizId } = await setup()
    const squatter = await createUser() // registered the invitee's email before they did
    await call('addQuizAdmin', { quizId, email: squatter.email }, owner.token)
    for (const [name, args] of [
      ['updateQuiz', { quizId, config: validConfig() }],
      ['setManualState', { quizId, state: 'open' }],
      ['gradeQuiz', { quizId }],
      ['saveWindow', { quizId, window: { startAt: 1, endAt: 2 } }],
      ['duplicateQuiz', { quizId, slug: 'squat-copy' }],
    ] as const) {
      const r = await call(name, args, squatter.token)
      expect(r.error?.status, name).toBe('PERMISSION_DENIED')
      expect(r.error?.details, name).toEqual({ code: 'not_owner' })
    }
    // an unverified co-admin is a stranger: owner-only callables say not_owner, not owner_only
    const arch = await call('archiveQuiz', { quizId, archived: true }, squatter.token)
    expect(arch.error?.details).toEqual({ code: 'not_owner' })
    const add = await call('addQuizAdmin', { quizId, email: newEmail() }, squatter.token)
    expect(add.error?.details).toEqual({ code: 'not_owner' })
    expect((await quiz(quizId)).archived).toBe(false)
  })

  it('the owner never needs a verified email', async () => {
    const { owner, quizId } = await setup()
    expect((await getAuth().getUser(owner.uid)).emailVerified).toBe(false)
    const r = await call('setManualState', { quizId, state: 'open' }, owner.token)
    expect(r.error).toBeUndefined()
  })

  it('end to end: invite, refused while unverified, reset completed, fresh sign-in has access', async () => {
    const { owner, quizId } = await setup()
    const email = newEmail()
    const added = await call('addQuizAdmin', { quizId, email }, owner.token)
    expect(added.result).toMatchObject({ email, created: true, verified: false })
    const uid = (added.result as any).uid
    expect((await getAuth().getUser(uid)).emailVerified).toBe(false)

    // The invitee follows the set-password link.
    await completePasswordReset(email, 'brand-new-pass')
    const user = await getAuth().getUser(uid)
    expect(user.emailVerified).toBe(true) // finding: the emulator marks it verified on reset

    const co = await signIn(email, 'brand-new-pass')
    expect(co.uid).toBe(uid)
    const ok = await call('setManualState', { quizId, state: 'open' }, co.token)
    expect(ok.error).toBeUndefined()
    const arch = await call('archiveQuiz', { quizId, archived: true }, co.token)
    expect(arch.error?.details).toEqual({ code: 'owner_only' })
  })

  it('ensureAdmin refreshes coAdmins[uid].verified for a verified caller only', async () => {
    const { owner, quizId } = await setup()
    const email = newEmail()
    const added = await call('addQuizAdmin', { quizId, email }, owner.token)
    const uid = (added.result as any).uid
    expect((await quiz(quizId)).coAdmins[uid].verified).toBe(false)
    await completePasswordReset(email, 'brand-new-pass')
    const co = await signIn(email, 'brand-new-pass')
    expect((await call('ensureAdmin', { name: 'Co' }, co.token)).error).toBeUndefined()
    expect((await quiz(quizId)).coAdmins[uid].verified).toBe(true)

    // an unverified caller leaves other quizzes' flags alone
    const bare = await createUser()
    await call('addQuizAdmin', { quizId, email: bare.email }, owner.token)
    await call('ensureAdmin', { name: 'Bare' }, bare.token)
    expect((await quiz(quizId)).coAdmins[bare.uid].verified).toBe(false)
  })

  it('two racing adds of the same new email do not fail with an internal error', async () => {
    const { owner, quizId } = await setup()
    const email = newEmail()
    const [a, b] = await Promise.all([
      call('addQuizAdmin', { quizId, email }, owner.token),
      call('addQuizAdmin', { quizId, email }, owner.token),
    ])
    const results = [a, b]
    expect(results.filter((r) => r.error === undefined)).toHaveLength(1)
    const failed = results.find((r) => r.error)!
    expect(failed.error?.details).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'email', code: 'already_admin' }],
    })
    expect((await quiz(quizId)).adminUids).toHaveLength(1)
  })

  it('an account created by an add that the transaction then refuses is deleted again', async () => {
    const { owner, quizId } = await setup()
    const fake = Array.from({ length: 19 }, (_, i) => `uid${i}`)
    await db()
      .doc(`quizzes/${quizId}`)
      .update({
        adminUids: FieldValue.arrayUnion(...fake),
        coAdmins: Object.fromEntries(
          fake.map((u) => [u, { email: `${u}@x.co`, addedAt: new Date(), addedBy: owner.uid }]),
        ),
      })
    const e1 = newEmail()
    const e2 = newEmail()
    const [a, b] = await Promise.all([
      call('addQuizAdmin', { quizId, email: e1 }, owner.token),
      call('addQuizAdmin', { quizId, email: e2 }, owner.token),
    ])
    const refused = [a, b].filter((r) => r.error)
    expect(refused).toHaveLength(1)
    expect(refused[0]!.error?.details).toEqual({ code: 'too_many_admins' })
    const exists = async (email: string) =>
      getAuth()
        .getUserByEmail(email)
        .then(() => true)
        .catch(() => false)
    const present = [await exists(e1), await exists(e2)].filter(Boolean)
    expect(present).toHaveLength(1)
    expect((await quiz(quizId)).adminUids).toHaveLength(20)
  })
})

describe('the invited email, not just any verified email (H7)', () => {
  it('a verified co-admin whose email was changed to another verified email is refused', async () => {
    const { owner, quizId } = await setup()
    const co = await createVerifiedUser()
    await call('addQuizAdmin', { quizId, email: co.email }, owner.token)
    expect(
      (await call('setManualState', { quizId, state: 'open' }, co.token)).error,
    ).toBeUndefined()
    const changed = `moved-${Date.now()}@example.com`
    await getAuth().updateUser(co.uid, { email: changed, emailVerified: true })
    const moved = await signIn(changed)
    expect(moved.uid).toBe(co.uid)
    const r = await call('setManualState', { quizId, state: 'open' }, moved.token)
    expect(r.error?.status).toBe('PERMISSION_DENIED')
    expect(r.error?.details).toEqual({ code: 'not_owner' })
  })

  it('inviting an existing unverified account takes it back: new random password, sessions revoked', async () => {
    const { owner, quizId } = await setup()
    const squatter = await createUser()
    const before = await getAuth().getUser(squatter.uid)
    await new Promise((r) => setTimeout(r, 1100))
    const added = await call('addQuizAdmin', { quizId, email: squatter.email }, owner.token)
    expect(added.result).toEqual({
      uid: squatter.uid,
      email: squatter.email,
      created: false,
      verified: false,
    })
    const after = await getAuth().getUser(squatter.uid)
    expect(after.passwordHash).not.toBe(before.passwordHash)
    expect(Date.parse(after.tokensValidAfterTime!)).toBeGreaterThan(
      Date.parse(before.tokensValidAfterTime!),
    )
    const again = await signIn(squatter.email, 'secret123')
    expect(again.token).toBeUndefined() // the squatter's password no longer works
  })

  it('a verified existing account keeps its password and sessions', async () => {
    const { owner, quizId } = await setup()
    const co = await createVerifiedUser()
    await call('addQuizAdmin', { quizId, email: co.email }, owner.token)
    expect((await signIn(co.email, 'secret123')).token).toBeTypeOf('string')
  })

  it('email-change bypass: squatter registers, owner adds, squatter changes the email and verifies it, no access', async () => {
    const { owner, quizId } = await setup()
    const squatter = await createUser() // registered the invitee's email first
    await call('addQuizAdmin', { quizId, email: squatter.email }, owner.token)

    const base = `http://${AUTH}/identitytoolkit.googleapis.com/v1`
    const post = async (path: string, body: unknown) => {
      const r = await fetch(`${base}/${path}?key=fake`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      return (await r.json()) as Record<string, any>
    }
    const mine = `squat-inbox-${Date.now()}@example.com`
    // The attack with the session the squatter already holds: change the email, verify it.
    const changed = await post('accounts:update', {
      idToken: squatter.token,
      email: mine,
      returnSecureToken: true,
    })
    const token: string | undefined = changed.idToken
    if (token) {
      await post('accounts:sendOobCode', { requestType: 'VERIFY_EMAIL', idToken: token })
      const codes = (await (
        await fetch(`http://${AUTH}/emulator/v1/projects/demo-quiz/oobCodes`)
      ).json()) as {
        oobCodes: { email: string; requestType: string; oobCode: string }[]
      }
      const code = codes.oobCodes
        .filter((c) => c.email === mine && c.requestType === 'VERIFY_EMAIL')
        .pop()
      if (code) await post('accounts:update', { oobCode: code.oobCode })
    }
    // Whatever the emulator allowed above, the squatter has no way into the quiz.
    const candidates: (string | undefined)[] = [squatter.token, token]
    const fresh = await signIn(mine, 'secret123')
    candidates.push(fresh.token)
    for (const t of candidates.filter((x): x is string => !!x)) {
      for (const [name, args] of [
        ['setManualState', { quizId, state: 'open' }],
        ['updateQuiz', { quizId, config: validConfig() }],
      ] as const) {
        const r = await call(name, args, t)
        expect(r.error?.details, name).toEqual({ code: 'not_owner' })
      }
    }
  })

  it('cleanup keeps a created account that is already used by a co-admin entry or an admins doc', async () => {
    const { owner, quizId } = await setup()
    // a racing winner already added the invitee, so the loser's add is refused with already_admin
    const email = newEmail()
    const [a, b] = await Promise.all([
      call('addQuizAdmin', { quizId, email }, owner.token),
      call('addQuizAdmin', { quizId, email }, owner.token),
    ])
    expect([a, b].filter((r) => r.error)).toHaveLength(1)
    const user = await getAuth().getUserByEmail(email)
    expect(user.email).toBe(email)
    expect((await quiz(quizId)).adminUids).toEqual([user.uid])
    expect((await db().doc(`admins/${user.uid}`).get()).exists).toBe(true)
  })

  it('ensureAdmin does not re-add the verified flag after the co-admin was removed', async () => {
    const { owner, quizId } = await setup()
    const co = await createVerifiedUser()
    await call('addQuizAdmin', { quizId, email: co.email }, owner.token)
    await call('removeQuizAdmin', { quizId, uid: co.uid }, owner.token)
    await call('ensureAdmin', { name: 'Co' }, co.token)
    const q = await quiz(quizId)
    expect(q.adminUids).toEqual([])
    expect(q.coAdmins).toEqual({})
  })
})

describe('parallel adds of the same new email never fail with INTERNAL', () => {
  it.each([2, 3, 4])(
    '%i parallel adds, several rounds: one wins, the rest get already_admin',
    async (parallel) => {
      const { owner, quizId } = await setup()
      for (let round = 0; round < 3; round++) {
        const email = newEmail()
        const results = await Promise.all(
          Array.from({ length: parallel }, () =>
            call('addQuizAdmin', { quizId, email }, owner.token),
          ),
        )
        const ok = results.filter((r) => !r.error)
        expect(ok, JSON.stringify(results)).toHaveLength(1)
        for (const r of results.filter((x) => x.error)) {
          expect(r.error?.details).toEqual({
            code: 'validation_failed',
            errors: [{ field: 'email', code: 'already_admin' }],
          })
        }
        const uid = (ok[0]!.result as any).uid
        // exactly one Auth user for the email, and it is the one that was added
        expect((await getAuth().getUserByEmail(email)).uid).toBe(uid)
        expect((await getAuth().getUser(uid)).email).toBe(email)
        const q = await quiz(quizId)
        expect(q.adminUids.filter((u: string) => u === uid)).toHaveLength(1)
        expect(q.coAdmins[uid].email).toBe(email)
        expect((await db().doc(`admins/${uid}`).get()).exists).toBe(true)
      }
    },
    90_000,
  )
})
