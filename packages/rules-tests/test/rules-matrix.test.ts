import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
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

// Stage G1 (+H3): every collection and subcollection path the app uses, checked for seven roles.
//   signedOut : no auth at all
//   nonOwner  : signed in as 'other', looking at data that belongs to 'owner'
//   owner     : signed in as 'owner', the creator the data belongs to
//   coAdmin   : signed in as 'co' with a verified email, listed in quizzes/q1 adminUids (never in q2)
//   unverified: signed in as 'unv', listed in adminUids but the token's email is not verified (H6)
//   mismatched: 'mis', verified, listed in adminUids, but the token's email is not the invited one (H7)
//   removed   : signed in as 'gone', a former co-admin of q1 (no longer in adminUids)
// Expectations are explicit per row: `read` is a single-document get, `list` a collection query
// (the quiz list uses the ownerUid filter the web app really sends). Browsers never write
// Firestore (the web app only uses onSnapshot/getDoc/getDocs), so every write is denied for
// every role; owners change data only through callables (Admin SDK bypasses the rules).

type Allow = {
  signedOut: boolean
  nonOwner: boolean
  owner: boolean
  coAdmin: boolean
  unverified: boolean
  mismatched: boolean
  removed: boolean
}
type Row = {
  /** Document path, seeded as {a: 1} (quizzes/q1 and admins/owner carry the owner uid). */
  path: string
  /** The match pattern in firestore.rules that governs it. */
  rule: string
  read: Allow
  list: Allow
}

// Creator and co-admin of the quiz (the quiz subtree and the quiz document itself).
const admins: Allow = {
  signedOut: false,
  nonOwner: false,
  owner: true,
  coAdmin: true,
  unverified: false,
  mismatched: false,
  removed: false,
}
// The creator's own admins/{uid} data: a co-admin has no access to someone else's profile.
const ownerOnly: Allow = { ...admins, coAdmin: false }
const nobody: Allow = { ...ownerOnly, owner: false }

const row = (path: string, read: Allow, list: Allow, rule?: string): Row => ({
  path,
  rule: rule ?? '',
  read,
  list,
})

// Quiz subtree: owner of the parent quiz may read and list; nobody may write.
const quizSub = (p: string): Row =>
  row(`quizzes/q1/${p}`, admins, admins, '/quizzes/{quizId}/{path=**}')

const MATRIX: Row[] = [
  // A list query cannot check one document's invited email, so a verified uid in adminUids can
  // list the quiz document itself (but never get it, and never anything beneath it): see H7.
  row('quizzes/q1', admins, { ...admins, mismatched: true }, '/quizzes/{quizId}'),
  quizSub('windows/w1'),
  quizSub('questions/x'),
  quizSub('importBatches/b1'),
  quizSub('importBatches/b1/previous/x'),
  quizSub('attempts/a1'),
  quizSub('attempts/a1/answers/b'),
  quizSub('candidates/c1'),
  quizSub('phones/923001234567'),
  quizSub('redoRequests/r1'),
  row('admins/owner', ownerOnly, nobody, '/admins/{uid}'),
  row('admins/owner/mappingPresets/p1', ownerOnly, ownerOnly, '/admins/{uid}/{path=**}'),
  row('slugs/my-quiz', nobody, nobody, '/{document=**}'),
  row('auditLog/e1', nobody, nobody, '/{document=**}'),
  row('rateLimits/start_abc_1', nobody, nobody, '/{document=**}'),
  row('somethingelse/x', nobody, nobody, '/{document=**}'),
]

// Every match path that exists in firestore.rules, fully composed. The guard test below fails
// if the rules gain or lose one of these without this list (and the matrix) being updated.
const KNOWN_RULE_PATHS = [
  '/databases/{database}/documents',
  '/databases/{database}/documents/quizzes/{quizId}',
  '/databases/{database}/documents/quizzes/{quizId}/{path=**}',
  '/databases/{database}/documents/admins/{uid}',
  '/databases/{database}/documents/admins/{uid}/{path=**}',
  '/databases/{database}/documents/{document=**}',
]

const rulesText = readFileSync(resolve(__dirname, '../../../firestore.rules'), 'utf8')

/** Composed `match` paths of the rules file, found by tracking brace nesting. */
export function parseMatchPaths(text: string): string[] {
  const src = text.replace(/\/\/.*$/gm, '')
  const stack: string[] = []
  const found: string[] = []
  const re = /match\s+(\/[^{]*(?:\{[^}]*\}[^{\s]*)*)\s*\{|\{|\}/g
  let m: RegExpExecArray | null
  const kinds: (string | null)[] = []
  while ((m = re.exec(src))) {
    if (m[0] === '{') kinds.push(null)
    else if (m[0] === '}') {
      const k = kinds.pop()
      if (k) stack.pop()
    } else {
      const p = m[1]!.trim()
      stack.push(p)
      kinds.push(p)
      found.push(stack.join(''))
    }
  }
  return found
}

let env: RulesTestEnvironment

beforeAll(async () => {
  const [host, port] = (process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080').split(':')
  env = await initializeTestEnvironment({
    projectId: 'demo-quiz',
    firestore: { host, port: Number(port), rules: rulesText },
  })
  await env.clearFirestore()
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore()
    for (const r of MATRIX) await setDoc(doc(db, r.path), { a: 1 })
    await setDoc(doc(db, 'quizzes/q1'), {
      title: 'Mine',
      ownerUid: 'owner',
      adminUids: ['co', 'unv', 'mis'],
      coAdmins: {
        co: { email: 'co@x.co' },
        unv: { email: 'unv@x.co' },
        mis: { email: 'mis@x.co' },
      },
    })
    await setDoc(doc(db, 'admins/owner'), { name: 'Owner', role: 'creator' })
    await setDoc(doc(db, 'admins/other'), { name: 'Other', role: 'creator' })
    await setDoc(doc(db, 'quizzes/q2'), { title: 'Theirs', ownerUid: 'other' })
  })
})

afterAll(async () => {
  await env?.clearFirestore()
  await env?.cleanup()
})

const ROLES = [
  'signedOut',
  'nonOwner',
  'owner',
  'coAdmin',
  'unverified',
  'mismatched',
  'removed',
] as const
type Role = (typeof ROLES)[number]
const UID: Record<Exclude<Role, 'signedOut'>, string> = {
  nonOwner: 'other',
  owner: 'owner',
  coAdmin: 'co',
  unverified: 'unv',
  mismatched: 'mis',
  removed: 'gone',
}
const CLAIMS: Partial<Record<Role, Record<string, unknown>>> = {
  coAdmin: { email_verified: true, email: 'co@x.co' },
  mismatched: { email_verified: true, email: 'someone-else@x.co' },
}
const dbFor = (role: Role) =>
  role === 'signedOut'
    ? env.unauthenticatedContext().firestore()
    : env.authenticatedContext(UID[role], CLAIMS[role] ?? {}).firestore()

const check = (allowed: boolean, p: Promise<unknown>) =>
  allowed ? assertSucceeds(p) : assertFails(p)

const cases = MATRIX.flatMap((r) => ROLES.map((role) => [r.path, role, r] as const))

describe('G1 matrix: read of one document', () => {
  it.each(cases)('%s as %s', async (path, role, r) => {
    await check(r.read[role], getDoc(doc(dbFor(role), path)))
  })
})

describe('G1 matrix: list of the parent collection', () => {
  it.each(cases)('%s as %s', async (path, role, r) => {
    const segs = path.split('/')
    const colPath = segs.slice(0, -1).join('/')
    const db = dbFor(role)
    // quizzes is only listable with the filters the web app sends: ownerUid == uid, and
    // adminUids array-contains uid. A role filtering on someone else's uid is refused because
    // the rule compares with their own uid. Co-admins use the second query.
    const q =
      colPath === 'quizzes'
        ? role === 'coAdmin' || role === 'unverified' || role === 'mismatched' || role === 'removed'
          ? query(collection(db, colPath), where('adminUids', 'array-contains', UID[role]))
          : query(collection(db, colPath), where('ownerUid', '==', 'owner'))
        : collection(db, colPath)
    await check(r.list[role], getDocs(q))
  })
})

describe('G1 matrix: writes are denied to every role (no browser write path exists)', () => {
  it.each(cases)('create/update/delete %s as %s', async (path, role) => {
    const db = dbFor(role)
    await assertFails(setDoc(doc(db, `${path}-new`), { a: 1, ownerUid: 'owner' }))
    await assertFails(setDoc(doc(db, path), { a: 2 }))
    await assertFails(updateDoc(doc(db, path), { a: 3 }))
    await assertFails(deleteDoc(doc(db, path)))
  })

  it('creating a quiz or admin doc for oneself is denied too', async () => {
    const db = dbFor('owner')
    await assertFails(setDoc(doc(db, 'quizzes/mine'), { ownerUid: 'owner' }))
    await assertFails(setDoc(doc(db, 'admins/owner'), { role: 'superadmin' }))
    await assertFails(setDoc(doc(db, 'admins/new'), { role: 'creator' }))
  })
})

describe('G1 matrix: collection-level access', () => {
  it('quizzes collection: unfiltered and other-owner queries fail for everyone', async () => {
    for (const role of ROLES) {
      await assertFails(getDocs(collection(dbFor(role), 'quizzes')))
    }
    await assertFails(
      getDocs(query(collection(dbFor('nonOwner'), 'quizzes'), where('ownerUid', '==', 'owner'))),
    )
    await assertFails(
      getDocs(query(collection(dbFor('signedOut'), 'quizzes'), where('ownerUid', '==', 'owner'))),
    )
    await assertSucceeds(
      getDocs(query(collection(dbFor('owner'), 'quizzes'), where('ownerUid', '==', 'owner'))),
    )
  })

  it('admins collection cannot be listed by anyone', async () => {
    for (const role of ROLES) await assertFails(getDocs(collection(dbFor(role), 'admins')))
  })

  it('co-admin: lists the quizzes they were added to, sees nothing of other quizzes', async () => {
    const db = dbFor('coAdmin')
    const mine = await assertSucceeds(
      getDocs(query(collection(db, 'quizzes'), where('adminUids', 'array-contains', 'co'))),
    )
    expect(mine.docs.map((d) => d.id)).toEqual(['q1'])
    await assertFails(getDoc(doc(db, 'quizzes/q2')))
    await assertFails(getDoc(doc(db, 'quizzes/q2/questions/x')))
    await assertFails(getDocs(collection(db, 'quizzes')))
    await assertFails(
      getDocs(query(collection(db, 'quizzes'), where('adminUids', 'array-contains', 'owner'))),
    )
    await assertFails(getDoc(doc(db, 'admins/owner')))
  })

  it('co-admin of a quiz with no adminUids field gets no rules error and no access', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'quizzes/old'), { title: 'Old', ownerUid: 'other' })
      await setDoc(doc(ctx.firestore(), 'quizzes/old/questions/x'), { a: 1 })
    })
    await assertFails(getDoc(doc(dbFor('coAdmin'), 'quizzes/old')))
    await assertFails(getDoc(doc(dbFor('coAdmin'), 'quizzes/old/questions/x')))
    // the owner of a quiz without the field still reads it
    await assertSucceeds(getDoc(doc(dbFor('nonOwner'), 'quizzes/old')))
    await assertSucceeds(getDoc(doc(dbFor('nonOwner'), 'quizzes/old/questions/x')))
  })

  it('an unverified co-admin is refused everywhere, a verified token is accepted (H6)', async () => {
    const unv = dbFor('unverified')
    for (const path of [
      'quizzes/q1',
      'quizzes/q1/questions/x',
      'quizzes/q1/attempts/a1/answers/b',
    ]) {
      await assertFails(getDoc(doc(unv, path)))
    }
    // the same uid with email_verified true would be accepted: only the token differs
    const asVerified = env
      .authenticatedContext('unv', { email_verified: true, email: 'unv@x.co' })
      .firestore()
    await assertSucceeds(getDoc(doc(asVerified, 'quizzes/q1')))
    // an explicit email_verified: false is refused too
    const explicit = env.authenticatedContext('co', { email_verified: false }).firestore()
    await assertFails(getDoc(doc(explicit, 'quizzes/q1/questions/x')))
    // the owner needs no verified email
    await assertSucceeds(getDoc(doc(dbFor('owner'), 'quizzes/q1')))
  })

  it('a verified co-admin with another email is refused on get and every subcollection (H7)', async () => {
    const mis = dbFor('mismatched')
    for (const path of [
      'quizzes/q1',
      'quizzes/q1/questions/x',
      'quizzes/q1/attempts/a1/answers/b',
    ]) {
      await assertFails(getDoc(doc(mis, path)))
    }
    for (const col of ['quizzes/q1/windows', 'quizzes/q1/attempts', 'quizzes/q1/candidates']) {
      await assertFails(getDocs(collection(mis, col)))
    }
    // the same uid with the invited email is accepted: only the token's email differs
    const invited = env
      .authenticatedContext('mis', { email_verified: true, email: 'Mis@X.co' })
      .firestore()
    await assertSucceeds(getDoc(doc(invited, 'quizzes/q1')))
    await assertSucceeds(getDoc(doc(invited, 'quizzes/q1/questions/x')))
    // a token without an email claim is refused too
    const noEmail = env.authenticatedContext('co', { email_verified: true }).firestore()
    await assertFails(getDoc(doc(noEmail, 'quizzes/q1')))
  })

  it('a removed co-admin is refused on their next read, and can be added again', async () => {
    const db = dbFor('coAdmin')
    await assertSucceeds(getDoc(doc(db, 'quizzes/q1/questions/x')))
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'quizzes/q1'), { adminUids: [] })
    })
    await assertFails(getDoc(doc(db, 'quizzes/q1')))
    await assertFails(getDoc(doc(db, 'quizzes/q1/questions/x')))
    await assertFails(getDoc(doc(db, 'quizzes/q1/attempts/a1/answers/b')))
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'quizzes/q1'), {
        adminUids: ['co', 'unv', 'mis'],
        coAdmins: {
          co: { email: 'co@x.co' },
          unv: { email: 'unv@x.co' },
          mis: { email: 'mis@x.co' },
        },
      })
    })
    await assertSucceeds(getDoc(doc(db, 'quizzes/q1')))
  })

  it('a quiz that does not exist exposes nothing, even under its would-be id', async () => {
    for (const role of ROLES) {
      await assertFails(getDoc(doc(dbFor(role), 'quizzes/nope/questions/x')))
    }
  })

  it('a quiz owned by someone else is invisible to the owner of q1', async () => {
    const db = dbFor('owner')
    await assertFails(getDoc(doc(db, 'quizzes/q2')))
    await assertFails(getDoc(doc(db, 'quizzes/q2/questions/x')))
  })

  it('a quiz with no ownerUid is readable by nobody', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await setDoc(doc(ctx.firestore(), 'quizzes/orphan'), { title: 'x' })
      await setDoc(doc(ctx.firestore(), 'quizzes/orphan/questions/x'), { a: 1 })
    })
    for (const role of ROLES) {
      await assertFails(getDoc(doc(dbFor(role), 'quizzes/orphan')))
      await assertFails(getDoc(doc(dbFor(role), 'quizzes/orphan/questions/x')))
    }
  })
})

describe('G1 guard: every match path in firestore.rules is covered by the matrix', () => {
  const parsed = parseMatchPaths(rulesText)

  it('parses the expected match paths', () => {
    expect(parsed.length).toBeGreaterThan(0)
  })

  it('no match path exists that is not in KNOWN_RULE_PATHS (add it, and matrix rows for it)', () => {
    const unknown = parsed.filter((p) => !KNOWN_RULE_PATHS.includes(p))
    expect(unknown, 'new rules path without a matrix entry').toEqual([])
  })

  it('every known path is still in the rules (remove stale entries)', () => {
    expect(KNOWN_RULE_PATHS.filter((p) => !parsed.includes(p))).toEqual([])
  })

  it('every matrix row names a rule that is in the rules file', () => {
    const short = parsed.map((p) => p.replace('/databases/{database}/documents', ''))
    for (const r of MATRIX) expect(short, r.path).toContain(r.rule)
  })

  it('the parser itself sees an added path (self-test)', () => {
    const extra = rulesText.replace(
      'match /admins/{uid} {',
      'match /extra/{id} {\n allow read: if true;\n }\n    match /admins/{uid} {',
    )
    expect(parseMatchPaths(extra)).toContain('/databases/{database}/documents/extra/{id}')
  })
})
