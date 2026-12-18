import { execFile } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'
import { getAuth } from 'firebase-admin/auth'
import { beforeEach, describe, expect, it } from 'vitest'
import { clearFirestore, createUser, db } from './helpers.js'

beforeEach(clearFirestore)

const script = fileURLToPath(new URL('../../../load/cleanup.mjs', import.meta.url))
const run = promisify(execFile)

async function cleanup(quizId: string) {
  try {
    const r = await run('node', [script, quizId], { env: process.env })
    return { code: 0, stderr: r.stderr }
  } catch (e) {
    const err = e as { code: number; stderr: string }
    return { code: err.code, stderr: err.stderr }
  }
}

async function seedQuiz(uid: string, id: string, slug: string) {
  await db().doc(`quizzes/${id}`).set({ slug, ownerUid: uid })
  await db().doc(`quizzes/${id}/questions/q1`).set({ text: 'x' })
  await db().doc(`quizzes/${id}/attempts/a1/answers/1`).set({ x: 1 })
  await db().doc(`slugs/${slug}`).set({ quizId: id })
  await db().collection('auditLog').add({ quizId: id, action: 'quiz_created' })
  await db().doc(`admins/${uid}`).set({ name: 'x' })
}

describe('load/cleanup.mjs', () => {
  it('deletes the quiz tree, slug, audit entries, admin doc and Auth user', async () => {
    const u = await createUser()
    await seedQuiz(u.uid, 'qa', 'load-abc')
    await db().collection('auditLog').add({ quizId: 'other', action: 'keep' })
    const r = await cleanup('qa')
    expect(r.code).toBe(0)
    expect((await db().doc('quizzes/qa').get()).exists).toBe(false)
    expect((await db().doc('quizzes/qa/attempts/a1/answers/1').get()).exists).toBe(false)
    expect((await db().doc('slugs/load-abc').get()).exists).toBe(false)
    expect((await db().collection('auditLog').where('quizId', '==', 'qa').get()).size).toBe(0)
    expect((await db().collection('auditLog').where('quizId', '==', 'other').get()).size).toBe(1)
    expect((await db().doc(`admins/${u.uid}`).get()).exists).toBe(false)
    await expect(getAuth().getUser(u.uid)).rejects.toMatchObject({ code: 'auth/user-not-found' })
  })

  it('refuses a quiz whose slug does not start with load-, and deletes nothing', async () => {
    const u = await createUser()
    await seedQuiz(u.uid, 'qr', 'real-quiz')
    const r = await cleanup('qr')
    expect(r.code).toBe(1)
    expect(r.stderr).toMatch(/Refusing/)
    expect((await db().doc('quizzes/qr').get()).exists).toBe(true)
    expect((await db().doc('slugs/real-quiz').get()).exists).toBe(true)
    expect((await getAuth().getUser(u.uid)).uid).toBe(u.uid)
  })

  it('keeps the owner when they own another quiz', async () => {
    const u = await createUser()
    await seedQuiz(u.uid, 'qa', 'load-abc')
    await db().doc('quizzes/qb').set({ slug: 'real-quiz', ownerUid: u.uid })
    expect((await cleanup('qa')).code).toBe(0)
    expect((await db().doc('quizzes/qa').get()).exists).toBe(false)
    expect((await db().doc(`admins/${u.uid}`).get()).exists).toBe(true)
    expect((await getAuth().getUser(u.uid)).uid).toBe(u.uid)
  })

  it('fails on a missing quiz', async () => {
    expect((await cleanup('nope')).code).toBe(1)
  })
})
