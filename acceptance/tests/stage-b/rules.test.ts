import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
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
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, it } from 'vitest';
import { HOSTS, PROJECT_ID } from '../harness/emulators';

// QUIZ_RULES_PATH can override the rules file (used only to self-check this test).
const RULES =
  process.env.QUIZ_RULES_PATH ?? fileURLToPath(new URL('../../../firestore.rules', import.meta.url));

const U1 = 'U1';
const U2 = 'U2';
const QUIZ = 'quiz1';
const SUBDOCS = [`quizzes/${QUIZ}/questions/q1`, `quizzes/${QUIZ}/attempts/a1`, `quizzes/${QUIZ}/windows/w1`];
const QUIZ_PATHS = [`quizzes/${QUIZ}`, ...SUBDOCS];

let env: RulesTestEnvironment;

beforeAll(async () => {
  const [host, port] = HOSTS.firestore.split(':');
  env = await initializeTestEnvironment({
    projectId: PROJECT_ID,
    firestore: { rules: readFileSync(RULES, 'utf8'), host, port: Number(port) },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    await setDoc(doc(db, `quizzes/${QUIZ}`), { title: 'Test', slug: 'test-quiz', ownerUid: U1, archived: false });
    await setDoc(doc(db, 'quizzes/quiz2'), { title: 'Other', slug: 'other-quiz', ownerUid: U2, archived: false });
    await setDoc(doc(db, SUBDOCS[0]), { categoryId: 'a', active: true });
    await setDoc(doc(db, SUBDOCS[1]), { status: 'submitted' });
    await setDoc(doc(db, SUBDOCS[2]), { startAt: 1000, endAt: 2000 });
    await setDoc(doc(db, `admins/${U1}`), { name: 'Ali', role: 'creator' });
    await setDoc(doc(db, `admins/${U2}`), { name: 'Bilal', role: 'creator' });
    await setDoc(doc(db, 'slugs/x'), { quizId: QUIZ });
    await setDoc(doc(db, 'auditLog/x'), { action: 'quiz_created', actorUid: U1 });
  });
});

const as = (uid: string | null) => (uid ? env.authenticatedContext(uid) : env.unauthenticatedContext()).firestore();

describe('B3 Firestore rules', () => {
  it.each(QUIZ_PATHS)('B3.1 owner U1 can read %s', async (path) => {
    await assertSucceeds(getDoc(doc(as(U1), path)));
  });

  it.each(QUIZ_PATHS)("B3.2 U2 cannot read U1's %s", async (path) => {
    await assertFails(getDoc(doc(as(U2), path)));
  });

  it.each([...QUIZ_PATHS, 'quizzes/quiz2', 'admins/U1'])('B3.3 unauthenticated cannot read %s', async (path) => {
    await assertFails(getDoc(doc(as(null), path)));
  });

  it.each(QUIZ_PATHS)('B3.4 owner U1 cannot update or delete %s', async (path) => {
    const db = as(U1);
    await assertFails(updateDoc(doc(db, path), { hacked: true }));
    await assertFails(setDoc(doc(db, path), { ownerUid: U1, hacked: true }));
    await assertFails(deleteDoc(doc(db, path)));
  });

  it('B3.4 owner U1 cannot create quiz or subcollection docs', async () => {
    const db = as(U1);
    await assertFails(setDoc(doc(db, 'quizzes/newQuiz'), { title: 'X', slug: 'x-quiz', ownerUid: U1 }));
    await assertFails(setDoc(doc(db, `quizzes/${QUIZ}/questions/qNew`), { categoryId: 'a', active: true }));
    await assertFails(setDoc(doc(db, `quizzes/${QUIZ}/attempts/aNew`), { status: 'submitted' }));
    await assertFails(setDoc(doc(db, `quizzes/${QUIZ}/windows/wNew`), { startAt: 1, endAt: 2 }));
  });

  it('B3.5 U1 can read admins/U1 but not admins/U2', async () => {
    await assertSucceeds(getDoc(doc(as(U1), `admins/${U1}`)));
    await assertFails(getDoc(doc(as(U1), `admins/${U2}`)));
  });

  it('B3.5 U1 cannot write admins/U1', async () => {
    const db = as(U1);
    await assertFails(updateDoc(doc(db, `admins/${U1}`), { role: 'superadmin' }));
    await assertFails(setDoc(doc(db, `admins/${U1}`), { name: 'Ali', role: 'superadmin' }));
    await assertFails(deleteDoc(doc(db, `admins/${U1}`)));
  });

  it.each(['slugs/x', 'auditLog/x'])('B3.6 nobody can read %s', async (path) => {
    for (const uid of [U1, U2, null]) {
      await assertFails(getDoc(doc(as(uid), path)));
    }
  });

  it('B3.7 list quizzes where ownerUid == U1 as U1 succeeds; unfiltered list is denied', async () => {
    const db = as(U1);
    await assertSucceeds(getDocs(query(collection(db, 'quizzes'), where('ownerUid', '==', U1))));
    await assertFails(getDocs(collection(db, 'quizzes')));
  });
});
