/* eslint-disable @typescript-eslint/no-explicit-any */
import { FieldValue } from 'firebase-admin/firestore'
import { beforeEach, describe, expect, it } from 'vitest'
import type { QuizConfig } from '@quiz/shared'
import {
  call,
  clearFirestore,
  createUser,
  createVerifiedUser,
  db,
  validConfig,
  type TestUser,
} from './helpers.js'

// Stage H1/H2: every quiz-scoped admin callable accepts the owner or a co-admin and refuses
// everyone else with not_owner; archiveQuiz is owner only (owner_only for a co-admin).
// Co-admins are seeded straight into the quiz document here; addQuizAdmin has its own tests.

beforeEach(clearFirestore)

async function setup() {
  const owner = await createUser()
  const coAdmin = await createVerifiedUser()
  const stranger = await createUser()
  const config = validConfig()
  const r = await call('createQuiz', { config }, owner.token)
  const quizId = (r.result as { quizId: string }).quizId
  await makeCoAdmin(quizId, coAdmin)
  return { owner, coAdmin, stranger, quizId, config }
}

async function makeCoAdmin(quizId: string, u: TestUser) {
  await db()
    .doc(`quizzes/${quizId}`)
    .update({
      adminUids: FieldValue.arrayUnion(u.uid),
      [`coAdmins.${u.uid}`]: { email: u.email, addedAt: new Date(), addedBy: 'x' },
    })
}

const REFUSED = ['not_owner', 'owner_only']

/** Every callable that took the owner before, with arguments that pass the access check. */
const SHARED: [string, (quizId: string, config: QuizConfig) => Record<string, unknown>][] = [
  ['updateQuiz', (quizId, config) => ({ quizId, config: { ...config, title: 'Renamed' } })],
  ['duplicateQuiz', (quizId) => ({ quizId, slug: `copy-${quizId.toLowerCase()}` })],
  ['importQuestions', (quizId) => ({ quizId, questions: [] })],
  ['undoImportBatch', (quizId) => ({ quizId, batchId: 'nope' })],
  ['saveQuestion', (quizId) => ({ quizId, question: {} })],
  ['setQuestionActive', (quizId) => ({ quizId, questionId: 'nope', active: false })],
  [
    'saveWindow',
    (quizId) => ({
      quizId,
      window: { label: 'W', startAt: 1_800_000_000_000, endAt: 1_800_003_600_000 },
    }),
  ],
  ['deleteWindow', (quizId) => ({ quizId, windowId: 'nope' })],
  ['setManualState', (quizId) => ({ quizId, state: 'open' })],
  ['gradeQuiz', (quizId) => ({ quizId })],
  ['decidePending', (quizId) => ({ quizId, attemptId: 'nope', decision: 'approve' })],
  ['grantExtraAttempt', (quizId) => ({ quizId, candidateId: 'nope' })],
  ['voidAttempt', (quizId) => ({ quizId, attemptId: 'nope' })],
  ['setDisqualified', (quizId) => ({ quizId, attemptId: 'nope', disqualified: true })],
]

describe('co-admin access to quiz-scoped callables (H2)', () => {
  for (const [name, args] of SHARED) {
    it(`${name}: co-admin passes the access check, a stranger gets not_owner`, async () => {
      const { coAdmin, stranger, quizId, config } = await setup()
      const co = await call(name, args(quizId, config), coAdmin.token)
      expect(REFUSED).not.toContain((co.error?.details as any)?.code)
      const no = await call(name, args(quizId, config), stranger.token)
      expect(no.error?.status).toBe('PERMISSION_DENIED')
      expect(no.error?.details).toEqual({ code: 'not_owner' })
    })
  }

  it('updateQuiz by a co-admin works and audits the co-admin as the actor', async () => {
    const { coAdmin, quizId, config } = await setup()
    const r = await call(
      'updateQuiz',
      { quizId, config: { ...config, title: 'By co' } },
      coAdmin.token,
    )
    expect(r.error).toBeUndefined()
    expect((await db().doc(`quizzes/${quizId}`).get()).get('title')).toBe('By co')
    const log = await db().collection('auditLog').where('quizId', '==', quizId).get()
    const upd = log.docs.map((d) => d.data()).filter((d) => d.action === 'quiz_updated')
    expect(upd).toHaveLength(1)
    expect(upd[0]!.actorUid).toBe(coAdmin.uid)
  })

  it('updateQuiz ignores adminUids, coAdmins and ownerUid sent by a client', async () => {
    const { owner, coAdmin, stranger, quizId, config: base } = await setup()
    const config = {
      ...base,
      title: 'Sneaky',
      adminUids: [stranger.uid],
      coAdmins: {},
      ownerUid: coAdmin.uid,
    }
    const r = await call('updateQuiz', { quizId, config }, coAdmin.token)
    expect(r.error).toBeUndefined()
    const q = (await db().doc(`quizzes/${quizId}`).get()).data()!
    expect(q.ownerUid).toBe(owner.uid)
    expect(q.adminUids).toEqual([coAdmin.uid])
    expect(Object.keys(q.coAdmins)).toEqual([coAdmin.uid])
  })

  it('createQuiz stores empty co-admin fields and the caller email; client values are ignored', async () => {
    const u = await createUser()
    const config = {
      ...validConfig(),
      adminUids: ['x'],
      coAdmins: { x: {} },
      ownerEmail: 'evil@x.com',
    }
    const r = await call('createQuiz', { config }, u.token)
    const q = (
      await db()
        .doc(`quizzes/${(r.result as any).quizId}`)
        .get()
    ).data()!
    expect(q.adminUids).toEqual([])
    expect(q.coAdmins).toEqual({})
    expect(q.ownerEmail).toBe(u.email)
  })

  it('duplicateQuiz by a co-admin makes the co-admin the owner of a copy with no co-admins', async () => {
    const { coAdmin, quizId } = await setup()
    const r = await call('duplicateQuiz', { quizId, slug: 'the-copy' }, coAdmin.token)
    expect(r.error).toBeUndefined()
    const q = (
      await db()
        .doc(`quizzes/${(r.result as any).quizId}`)
        .get()
    ).data()!
    expect(q.ownerUid).toBe(coAdmin.uid)
    expect(q.ownerEmail).toBe(coAdmin.email)
    expect(q.adminUids).toEqual([])
    expect(q.coAdmins).toEqual({})
  })

  it('archiveQuiz is owner only: owner_only for a co-admin, not_owner for a stranger', async () => {
    const { owner, coAdmin, stranger, quizId } = await setup()
    const co = await call('archiveQuiz', { quizId, archived: true }, coAdmin.token)
    expect(co.error?.status).toBe('PERMISSION_DENIED')
    expect(co.error?.details).toEqual({ code: 'owner_only' })
    const no = await call('archiveQuiz', { quizId, archived: true }, stranger.token)
    expect(no.error?.details).toEqual({ code: 'not_owner' })
    expect((await db().doc(`quizzes/${quizId}`).get()).get('archived')).toBe(false)
    const ok = await call('archiveQuiz', { quizId, archived: true }, owner.token)
    expect(ok.error).toBeUndefined()
  })

  it('a quiz without adminUids (an old quiz) refuses everyone but the owner', async () => {
    const owner = await createUser()
    const other = await createUser()
    const cfg = validConfig()
    const r = await call('createQuiz', { config: cfg }, owner.token)
    const quizId = (r.result as any).quizId
    await db()
      .doc(`quizzes/${quizId}`)
      .update({ adminUids: FieldValue.delete(), coAdmins: FieldValue.delete() })
    const no = await call('updateQuiz', { quizId, config: cfg }, other.token)
    expect(no.error?.details).toEqual({ code: 'not_owner' })
    const ok = await call('updateQuiz', { quizId, config: cfg }, owner.token)
    expect(ok.error).toBeUndefined()
  })
})
