#!/usr/bin/env node
// Seeds a load-test quiz through the Admin SDK and the real callables, then prints
// {"slug": "...", "quizId": "..."} as the LAST line of stdout (everything else goes to stderr).
//
//   Emulators (project demo-quiz):
//     FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 FIREBASE_AUTH_EMULATOR_HOST=127.0.0.1:9099 \
//       node load/seed.mjs
//   Staging (Application Default Credentials, e.g. `gcloud auth application-default login`):
//     FIREBASE_WEB_API_KEY=<web api key> node load/seed.mjs --project my-staging
//
// Options by env: QUESTIONS_PER_CANDIDATE (default 20), DURATION_MIN (default 30).
// FUNCTIONS_BASE overrides the callable base URL.
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'

// firebase-admin lives in functions/node_modules (pnpm workspace), not at the repo root.
const require = createRequire(new URL('../functions/package.json', import.meta.url))
const { initializeApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')

const REGION = 'asia-south1'
const log = (...a) => console.error('[seed]', ...a)

const { values } = parseArgs({ options: { project: { type: 'string' } } })
const staging = values.project !== undefined && values.project !== 'demo-quiz'
const project = values.project ?? 'demo-quiz'
const emulated = !staging
if (
  emulated &&
  (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)
) {
  console.error(
    'Set FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST (emulators), or pass --project <staging id>.',
  )
  process.exit(1)
}

const posInt = (name, fallback) => {
  const raw = process.env[name]?.trim()
  if (!raw) return fallback
  const n = Number(raw)
  if (!Number.isInteger(n) || n < 1) {
    console.error(`${name} must be a positive integer, got "${raw}"`)
    process.exit(1)
  }
  return n
}
const perCandidate = posInt('QUESTIONS_PER_CANDIDATE', 20)
const durationMin = posInt('DURATION_MIN', 30)
if (perCandidate < 2) {
  console.error('QUESTIONS_PER_CANDIDATE must be at least 2 (two categories)')
  process.exit(1)
}

const base =
  process.env.FUNCTIONS_BASE ??
  (emulated
    ? `http://${process.env.FUNCTIONS_EMULATOR_HOST ?? '127.0.0.1:5001'}/${project}/${REGION}`
    : `https://${REGION}-${project}.cloudfunctions.net`)

async function call(name, data, token) {
  const res = await fetch(`${base}/${name}`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify({ data }),
  })
  const body = await res.json().catch(() => ({}))
  if (!res.ok || body.error)
    throw new Error(`${name} failed: ${JSON.stringify(body.error ?? body)}`)
  return body.result
}

/** Creates an admin user with the Admin SDK and returns an ID token for the callables. */
async function adminToken() {
  initializeApp({ projectId: project })
  const auth = getAuth()
  const email = `load-admin-${Date.now()}@example.com`
  const password = `pw-${Math.random().toString(36).slice(2)}-Aa1`
  await auth.createUser({ email, password })
  const host = process.env.FIREBASE_AUTH_EMULATOR_HOST
  const endpoint = emulated
    ? `http://${host}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`
    : `https://identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=${process.env.FIREBASE_WEB_API_KEY ?? ''}`
  if (!emulated && !process.env.FIREBASE_WEB_API_KEY) {
    throw new Error(
      'FIREBASE_WEB_API_KEY is required with --project (Firebase console > Project settings)',
    )
  }
  // Password sign-in, not a custom token: minting a custom token needs a service-account key,
  // which user credentials (gcloud auth application-default login) do not have.
  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  })
  const body = await res.json()
  if (!res.ok || !body.idToken) throw new Error(`sign-in failed: ${JSON.stringify(body)}`)
  return body.idToken
}

const nonce = Date.now().toString(36)
const slug = `load-${nonce}`
// Two categories, roughly 60/40; every category has far more questions than one attempt needs.
const countA = Math.ceil(perCandidate * 0.6)
const countB = perCandidate - countA
const bankSize = (count) => Math.min(Math.max(count * 4, 30), 800)

const token = await adminToken()
log(`admin ready; calling ${base}`)
const created = await call(
  'createQuiz',
  {
    config: {
      title: `Load test ${nonce}`,
      slug,
      durationSec: durationMin * 60,
      questionsPerAttempt: perCandidate,
      categories: [
        { id: 'cat-a', name: 'Category A', count: countA },
        { id: 'cat-b', name: 'Category B', count: countB },
      ],
      languages: ['en'],
      marksPerQuestion: 1,
      negativeMarking: { enabled: false, penalty: 0.25 },
      rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
      display: {
        shuffleOptions: true,
        autoSubmitAfterSwitches: 0,
        tabWarningText: { en: 'Please come back' },
      },
    },
  },
  token,
)
const quizId = created.quizId

const bank = [
  ...Array.from({ length: bankSize(countA) }, (_, n) => ({ id: `a${n}`, cat: 'cat-a', n })),
  ...(countB > 0
    ? Array.from({ length: bankSize(countB) }, (_, n) => ({ id: `b${n}`, cat: 'cat-b', n }))
    : []),
]
const imported = await call(
  'importQuestions',
  {
    quizId,
    fileName: 'load.csv',
    mapping: {},
    rowsTotal: bank.length,
    problemCount: 0,
    onExisting: 'update',
    questions: bank.map((b, row) => ({
      externalId: b.id,
      categoryId: b.cat,
      text: { en: `Load question ${b.id}?` },
      options: { en: ['Option 1', 'Option 2', 'Option 3', 'Option 4'] },
      correctIndex: b.n % 4,
      image: null,
      active: true,
      sourceRow: row + 2,
    })),
  },
  token,
)
log(`imported ${imported.created} questions`)
await call('setManualState', { quizId, state: 'open' }, token)
log('quiz opened')
console.log(JSON.stringify({ slug, quizId }))
process.exit(0)
