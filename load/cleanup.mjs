#!/usr/bin/env node
// Removes what load/seed.mjs created: the quiz (with all its subcollections), its slug
// reservation, its audit entries and, when the owner owns no other quiz, the owner's admins/{uid}
// document and Auth user (the throwaway load-admin-<ts>@example.com account).
//
//   node load/cleanup.mjs <quizId> [--project <id>]
//
// Emulators (project demo-quiz): same env vars as seed.mjs (FIRESTORE_EMULATOR_HOST and
// FIREBASE_AUTH_EMULATOR_HOST). A real project needs --project <id>, user credentials
// (`gcloud auth application-default login`) and GOOGLE_CLOUD_QUOTA_PROJECT=<id>.
// Refuses unless the quiz's slug starts with "load-", so a real quiz cannot be deleted by mistake.
import { createRequire } from 'node:module'
import { parseArgs } from 'node:util'

// firebase-admin lives in functions/node_modules (pnpm workspace), not at the repo root.
const require = createRequire(new URL('../functions/package.json', import.meta.url))
const { initializeApp } = require('firebase-admin/app')
const { getAuth } = require('firebase-admin/auth')
const { getFirestore } = require('firebase-admin/firestore')

const log = (...a) => console.error('[cleanup]', ...a)
const die = (msg) => {
  console.error(msg)
  process.exit(1)
}

const { values, positionals } = parseArgs({
  options: { project: { type: 'string' } },
  allowPositionals: true,
})
const quizId = positionals[0]
if (!quizId || positionals.length > 1) die('Usage: node load/cleanup.mjs <quizId> [--project <id>]')
// A quiz id is a single Firestore document id, never a path.
if (quizId.includes('/')) die('The quiz id must not contain "/".')

const real = values.project !== undefined && values.project !== 'demo-quiz'
const project = values.project ?? 'demo-quiz'
if (!real && (!process.env.FIRESTORE_EMULATOR_HOST || !process.env.FIREBASE_AUTH_EMULATOR_HOST)) {
  die(
    'Set FIRESTORE_EMULATOR_HOST and FIREBASE_AUTH_EMULATOR_HOST (emulators), or pass --project <id>.',
  )
}

initializeApp({ projectId: project })
const db = getFirestore()
const auth = getAuth()

const quizRef = db.doc(`quizzes/${quizId}`)
const quizSnap = await quizRef.get()
if (!quizSnap.exists) die(`No quiz ${quizId} in project ${project}.`)
const slug = quizSnap.get('slug')
const ownerUid = quizSnap.get('ownerUid')
if (typeof slug !== 'string' || !slug.startsWith('load-')) {
  die(`Refusing: the slug of quiz ${quizId} is "${slug}", not a load-test slug ("load-...").`)
}

await db.recursiveDelete(quizRef)
log(`deleted quizzes/${quizId} and its subcollections`)

const slugRef = db.doc(`slugs/${slug}`)
const slugSnap = await slugRef.get()
if (slugSnap.exists && slugSnap.get('quizId') === quizId) {
  await slugRef.delete()
  log(`deleted slugs/${slug}`)
}

const audit = await db.collection('auditLog').where('quizId', '==', quizId).get()
if (!audit.empty) {
  const writer = db.bulkWriter()
  for (const d of audit.docs) writer.delete(d.ref)
  await writer.close()
}
log(`deleted ${audit.size} auditLog entries`)

if (typeof ownerUid === 'string' && ownerUid !== '') {
  const others = await db.collection('quizzes').where('ownerUid', '==', ownerUid).limit(1).get()
  if (others.empty) {
    await db.doc(`admins/${ownerUid}`).delete()
    try {
      await auth.deleteUser(ownerUid)
      log(`deleted admins/${ownerUid} and the Auth user`)
    } catch (err) {
      if (err?.code !== 'auth/user-not-found') throw err
      log(`deleted admins/${ownerUid}; the Auth user was already gone`)
    }
  } else {
    log(`kept owner ${ownerUid}: they own another quiz`)
  }
}
process.exit(0)
