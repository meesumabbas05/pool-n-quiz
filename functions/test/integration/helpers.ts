import { getAuth } from 'firebase-admin/auth'
import { getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'
import type { QuizConfig } from '@quiz/shared'

const PROJECT = 'demo-quiz'
const AUTH = process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'
const FS = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080'
const FUNCTIONS = process.env.FUNCTIONS_EMULATOR_HOST ?? '127.0.0.1:5001'

export function db() {
  if (getApps().length === 0) initializeApp({ projectId: PROJECT })
  return getFirestore()
}

export async function clearFirestore() {
  await fetch(`http://${FS}/emulator/v1/projects/${PROJECT}/databases/(default)/documents`, {
    method: 'DELETE',
  })
}

let counter = 0
export type TestUser = { uid: string; token: string; email: string }

/** Creates a user in the Auth emulator and returns its ID token. */
export async function createUser(): Promise<TestUser> {
  const email = `user${Date.now()}-${counter++}@example.com`
  const res = await fetch(
    `http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: 'secret123', returnSecureToken: true }),
    },
  )
  const body = (await res.json()) as { localId: string; idToken: string }
  return { uid: body.localId, token: body.idToken, email }
}

/** Signs an existing Auth-emulator user in again, so the token carries the account's current claims. */
export async function signIn(email: string, password = 'secret123'): Promise<TestUser> {
  const res = await fetch(
    `http://${AUTH}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`,
    {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email, password, returnSecureToken: true }),
    },
  )
  const body = (await res.json()) as { localId: string; idToken: string }
  return { uid: body.localId, token: body.idToken, email }
}

/** A user whose email is verified (what a co-admin has after setting their password via the link). */
export async function createVerifiedUser(): Promise<TestUser> {
  const u = await createUser()
  db() // makes sure the default admin app exists
  await getAuth().updateUser(u.uid, { emailVerified: true })
  return signIn(u.email)
}

export type CallResult = {
  status: number
  result?: Record<string, unknown>
  error?: { status: string; message: string; details?: Record<string, unknown> }
}

/** Calls a callable function over the emulator's HTTP endpoint. */
export async function call(name: string, data: unknown, token?: string): Promise<CallResult> {
  const res = await fetch(`http://${FUNCTIONS}/${PROJECT}/asia-south1/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ data }),
  })
  const body = (await res.json()) as Omit<CallResult, 'status'>
  return { status: res.status, ...body }
}

export function validConfig(overrides: Partial<QuizConfig> = {}): QuizConfig {
  return {
    title: 'Ramzan audition',
    slug: `quiz-${Date.now().toString(36)}-${counter++}`,
    durationSec: 1200,
    questionsPerAttempt: 4,
    categories: [
      { id: 'fiqh', name: 'Fiqh', count: 3 },
      { id: 'seerah', name: 'Seerah', count: 1 },
    ],
    languages: ['ur', 'en'],
    marksPerQuestion: 1,
    negativeMarking: { enabled: false, penalty: 0.25 },
    rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
    display: {
      shuffleOptions: true,
      autoSubmitAfterSwitches: 0,
      tabWarningText: { ur: 'واپس آئیں' },
    },
    ...overrides,
  }
}
