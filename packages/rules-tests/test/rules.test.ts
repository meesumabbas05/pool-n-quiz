import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, it } from 'vitest'
import {
  assertFails,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing'
import { doc, getDoc, setDoc, deleteDoc, getDocs, collection } from 'firebase/firestore'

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
  // Seed a document with rules bypassed so read denial is meaningful.
  await env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(doc(ctx.firestore(), 'quizzes/q1'), { title: 'Seed', ownerUid: 'owner' })
  })
})

afterAll(async () => {
  await env?.cleanup()
})

describe('deny-all firestore rules', () => {
  it.each([
    ['anonymous', () => env.unauthenticatedContext()],
    ['signed-in', () => env.authenticatedContext('owner')],
  ])('%s user cannot read a document', async (_label, ctx) => {
    await assertFails(getDoc(doc(ctx().firestore(), 'quizzes/q1')))
  })

  it('cannot list a collection', async () => {
    await assertFails(getDocs(collection(env.authenticatedContext('owner').firestore(), 'quizzes')))
  })

  it('cannot write or delete, even as the owner', async () => {
    const db = env.authenticatedContext('owner').firestore()
    await assertFails(setDoc(doc(db, 'quizzes/q2'), { title: 'x', ownerUid: 'owner' }))
    await assertFails(setDoc(doc(db, 'quizzes/q1'), { title: 'changed' }))
    await assertFails(deleteDoc(doc(db, 'quizzes/q1')))
  })

  it('denies nested subcollections and top-level collections alike', async () => {
    const db = env.authenticatedContext('owner').firestore()
    await assertFails(getDoc(doc(db, 'quizzes/q1/questions/x')))
    await assertFails(setDoc(doc(db, 'admins/owner'), { name: 'a' }))
  })
})
