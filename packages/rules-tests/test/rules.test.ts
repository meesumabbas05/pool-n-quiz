import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, it } from 'vitest'
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore'

let env: RulesTestEnvironment

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':')
  env = await initializeTestEnvironment({
    projectId: 'demo-quiz',
    firestore: {
      host,
      port: Number(port),
      rules: readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8'),
    },
  })
  // Seed with rules bypassed so read denial is meaningful.
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    await setDoc(doc(db, 'quizzes/q1'), { title: 'Mine', ownerUid: 'owner' })
    await setDoc(doc(db, 'quizzes/q2'), { title: 'Theirs', ownerUid: 'other' })
    for (const q of ['q1', 'q2']) {
      await setDoc(doc(db, `quizzes/${q}/questions/x`), { correctIndex: 1 })
      await setDoc(doc(db, `quizzes/${q}/attempts/a1/answers/b`), { selectedIndex: 0 })
      await setDoc(doc(db, `quizzes/${q}/candidates/c1`), { name: 'n' })
      await setDoc(doc(db, `quizzes/${q}/importBatches/b1`), { fileName: 'f.csv', undone: false })
      await setDoc(doc(db, `quizzes/${q}/importBatches/b1/previous/x`), { correctIndex: 0 })
    }
    for (const q of ['q1', 'q2']) {
      await setDoc(doc(db, `quizzes/${q}/attempts/a1`), {
        status: 'in_progress',
        candidateKey: 'k1',
        phoneNorm: '923001234567',
        attemptTokenHash: 'h',
        questionIds: ['x'],
        answers: { x: { selectedIndex: 1 } },
      })
      await setDoc(doc(db, `quizzes/${q}/phones/923001234567`), { candidateKeys: ['k1'] })
      await setDoc(doc(db, `quizzes/${q}/windows/w1`), { label: 'Hall', startAt: 1, endAt: 2 })
    }
    await setDoc(doc(db, 'rateLimits/start_abc_1'), { count: 1 })
    await setDoc(doc(db, 'admins/owner'), { name: 'Owner', role: 'creator' })
    await setDoc(doc(db, 'admins/owner/mappingPresets/p1'), { name: 'preset' })
    await setDoc(doc(db, 'admins/other'), { name: 'Other', role: 'creator' })
    await setDoc(doc(db, 'slugs/my-quiz'), { quizId: 'q1' })
    await setDoc(doc(db, 'auditLog/e1'), { actorUid: 'owner', action: 'quiz_created' })
  })
})

afterAll(async () => {
  await env?.cleanup()
})

const owner = () => env.authenticatedContext('owner').firestore()
const anon = () => env.unauthenticatedContext().firestore()

describe('owner-only reads (B3)', () => {
  it('owner reads own quiz and every nested document', async () => {
    await assertSucceeds(getDoc(doc(owner(), 'quizzes/q1')))
    await assertSucceeds(getDoc(doc(owner(), 'quizzes/q1/questions/x')))
    await assertSucceeds(getDoc(doc(owner(), 'quizzes/q1/attempts/a1/answers/b')))
    await assertSucceeds(getDocs(collection(owner(), 'quizzes/q1/candidates')))
  })

  it('owner can list own quizzes with an ownerUid filter, but not unfiltered', async () => {
    await assertSucceeds(
      getDocs(query(collection(owner(), 'quizzes'), where('ownerUid', '==', 'owner'))),
    )
    await assertFails(getDocs(collection(owner(), 'quizzes')))
    await assertFails(
      getDocs(query(collection(owner(), 'quizzes'), where('ownerUid', '==', 'other'))),
    )
  })

  it("a signed-in non-owner cannot read another's quiz or subcollections", async () => {
    await assertFails(getDoc(doc(owner(), 'quizzes/q2')))
    await assertFails(getDoc(doc(owner(), 'quizzes/q2/questions/x')))
    await assertFails(getDoc(doc(owner(), 'quizzes/q2/attempts/a1/answers/b')))
    await assertFails(getDocs(collection(owner(), 'quizzes/q2/candidates')))
  })

  it('a missing quiz or its subdocuments are unreadable', async () => {
    await assertFails(getDoc(doc(owner(), 'quizzes/nope/questions/x')))
  })

  it('unauthenticated clients read nothing', async () => {
    for (const path of [
      'quizzes/q1',
      'quizzes/q1/questions/x',
      'admins/owner',
      'slugs/my-quiz',
      'auditLog/e1',
    ]) {
      await assertFails(getDoc(doc(anon(), path)))
    }
  })
})

describe('question bank paths (Stage C)', () => {
  const paths = ['questions/x', 'importBatches/b1', 'importBatches/b1/previous/x']

  it.each(paths)('owner reads own quizzes/q1/%s', async (p) => {
    await assertSucceeds(getDoc(doc(owner(), `quizzes/q1/${p}`)))
  })
  it('owner lists own questions, import batches and previous versions', async () => {
    await assertSucceeds(getDocs(collection(owner(), 'quizzes/q1/questions')))
    await assertSucceeds(getDocs(collection(owner(), 'quizzes/q1/importBatches')))
    await assertSucceeds(getDocs(collection(owner(), 'quizzes/q1/importBatches/b1/previous')))
  })
  it.each(paths)('a non-owner cannot read quizzes/q2/%s', async (p) => {
    await assertFails(getDoc(doc(owner(), `quizzes/q2/${p}`)))
  })
  it('a non-owner cannot list another quiz question bank or batches', async () => {
    await assertFails(getDocs(collection(owner(), 'quizzes/q2/questions')))
    await assertFails(getDocs(collection(owner(), 'quizzes/q2/importBatches')))
  })
  it.each(paths)('anonymous cannot read quizzes/q1/%s', async (p) => {
    await assertFails(getDoc(doc(anon(), `quizzes/q1/${p}`)))
  })
  it.each(paths)('nobody, owner included, can write quizzes/q1/%s', async (p) => {
    await assertFails(setDoc(doc(owner(), `quizzes/q1/${p}`), { a: 1 }))
    await assertFails(updateDoc(doc(owner(), `quizzes/q1/${p}`), { a: 1 }))
    await assertFails(deleteDoc(doc(owner(), `quizzes/q1/${p}`)))
    await assertFails(setDoc(doc(anon(), `quizzes/q1/${p}`), { a: 1 }))
  })
})

describe('admins (B3)', () => {
  it('a user reads only their own admin doc and its subcollections', async () => {
    await assertSucceeds(getDoc(doc(owner(), 'admins/owner')))
    await assertSucceeds(getDoc(doc(owner(), 'admins/owner/mappingPresets/p1')))
    await assertFails(getDoc(doc(owner(), 'admins/other')))
    await assertFails(getDocs(collection(owner(), 'admins')))
  })
})

describe('no client reads of slugs, auditLog or anything else', () => {
  it.each(['slugs/my-quiz', 'auditLog/e1', 'somethingelse/x'])('denies %s', async (path) => {
    await assertFails(getDoc(doc(owner(), path)))
  })
})

describe('no client writes at all', () => {
  const attempts: [string, (db: ReturnType<typeof owner>) => Promise<unknown>][] = [
    ['create own quiz', (db) => setDoc(doc(db, 'quizzes/new'), { title: 'x', ownerUid: 'owner' })],
    ['update own quiz', (db) => updateDoc(doc(db, 'quizzes/q1'), { title: 'changed' })],
    ['delete own quiz', (db) => deleteDoc(doc(db, 'quizzes/q1'))],
    ['write own subcollection', (db) => setDoc(doc(db, 'quizzes/q1/questions/y'), { a: 1 })],
    ['update own subcollection', (db) => updateDoc(doc(db, 'quizzes/q1/questions/x'), { a: 1 })],
    ['write own admin doc', (db) => setDoc(doc(db, 'admins/owner'), { name: 'a', role: 'admin' })],
    ['write slugs', (db) => setDoc(doc(db, 'slugs/new-slug'), { quizId: 'q1' })],
    ['write auditLog', (db) => setDoc(doc(db, 'auditLog/e2'), { a: 1 })],
  ]
  it.each(attempts)('owner cannot %s', async (_label, run) => {
    await assertFails(run(owner()))
  })
  it.each(attempts)('anonymous cannot %s', async (_label, run) => {
    await assertFails(run(anon()))
  })
})

describe('attempt engine paths (Stage D)', () => {
  const paths = ['attempts/a1', 'candidates/c1', 'phones/923001234567', 'windows/w1']
  const candidate = () => env.authenticatedContext('some-candidate').firestore()

  it.each(paths)('the owner reads own quizzes/q1/%s', async (p) => {
    await assertSucceeds(getDoc(doc(owner(), `quizzes/q1/${p}`)))
  })
  it('the owner lists own attempts, candidates, phones and windows', async () => {
    for (const c of ['attempts', 'candidates', 'phones', 'windows']) {
      await assertSucceeds(getDocs(collection(owner(), `quizzes/q1/${c}`)))
    }
    await assertSucceeds(
      getDocs(
        query(collection(owner(), 'quizzes/q1/attempts'), where('status', '==', 'in_progress')),
      ),
    )
  })
  it.each(paths)('another signed-in user cannot read quizzes/q2/%s', async (p) => {
    await assertFails(getDoc(doc(owner(), `quizzes/q2/${p}`)))
  })
  it.each(paths)('candidates (signed in or not) have no access to quizzes/q1/%s', async (p) => {
    await assertFails(getDoc(doc(candidate(), `quizzes/q1/${p}`)))
    await assertFails(getDoc(doc(anon(), `quizzes/q1/${p}`)))
  })
  it('candidates cannot list attempts, phones or windows either', async () => {
    for (const c of ['attempts', 'candidates', 'phones', 'windows']) {
      await assertFails(getDocs(collection(candidate(), `quizzes/q1/${c}`)))
      await assertFails(getDocs(collection(anon(), `quizzes/q1/${c}`)))
    }
  })
  it.each(paths)('nobody can write quizzes/q1/%s', async (p) => {
    for (const db of [owner(), candidate(), anon()]) {
      await assertFails(setDoc(doc(db, `quizzes/q1/${p}`), { a: 1 }))
      await assertFails(updateDoc(doc(db, `quizzes/q1/${p}`), { a: 1 }))
      await assertFails(deleteDoc(doc(db, `quizzes/q1/${p}`)))
    }
  })
  it('nobody can write an answer or the attempt status from the client', async () => {
    for (const db of [owner(), candidate(), anon()]) {
      await assertFails(updateDoc(doc(db, 'quizzes/q1/attempts/a1'), { status: 'submitted' }))
      await assertFails(
        updateDoc(doc(db, 'quizzes/q1/attempts/a1'), { 'answers.x.selectedIndex': 0 }),
      )
      await assertFails(setDoc(doc(db, 'quizzes/q1/attempts/new'), { status: 'in_progress' }))
    }
  })
  it('rateLimits are closed to every client', async () => {
    for (const db of [owner(), candidate(), anon()]) {
      await assertFails(getDoc(doc(db, 'rateLimits/start_abc_1')))
      await assertFails(getDocs(collection(db, 'rateLimits')))
      await assertFails(setDoc(doc(db, 'rateLimits/start_abc_1'), { count: 0 }))
      await assertFails(deleteDoc(doc(db, 'rateLimits/start_abc_1')))
    }
  })
})
