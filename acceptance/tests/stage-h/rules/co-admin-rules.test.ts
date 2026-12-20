/**
 * Stage H3: Firestore rules with co-admins (app's firestore.rules on the firestore emulator).
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import {
  assertFails,
  assertSucceeds,
  initializeTestEnvironment,
  type RulesTestEnvironment,
} from '@firebase/rules-unit-testing';
import {
  arrayUnion,
  collection,
  collectionGroup,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  query,
  setDoc,
  updateDoc,
  where,
} from 'firebase/firestore';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

// QUIZ_RULES_PATH can override the rules file (used only to self-check this test).
const RULES =
  process.env.QUIZ_RULES_PATH ?? fileURLToPath(new URL('../../../../firestore.rules', import.meta.url));
const FIRESTORE = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080';

const OWNER = 'owner1';
const CO = 'co1'; // co-admin of quiz1 (and quiz4)
const CO2 = 'co2'; // second co-admin of quiz1, removed in some tests
const STRANGER = 'stranger1';
const OWNER2 = 'owner2';

const SUBS = (q: string) => [
  `quizzes/${q}/questions/q1`,
  `quizzes/${q}/windows/w1`,
  `quizzes/${q}/attempts/a1`,
  `quizzes/${q}/candidates/c1`,
  `quizzes/${q}/phones/p1`,
  `quizzes/${q}/importBatches/b1`,
  `quizzes/${q}/importBatches/b1/previous/p1`,
];
const ALL = (q: string) => [`quizzes/${q}`, ...SUBS(q)];

let env: RulesTestEnvironment;

beforeAll(async () => {
  const [host, port] = FIRESTORE.replace(/^https?:\/\//, '').split(':');
  env = await initializeTestEnvironment({
    projectId: 'demo-quiz',
    firestore: { rules: readFileSync(RULES, 'utf8'), host, port: Number(port) },
  });
});

afterAll(async () => {
  await env?.cleanup();
});

const coAdmins = (...uids: string[]) =>
  Object.fromEntries(uids.map((u) => [u, { email: `${u}@example.test`, addedAt: new Date(0), addedBy: OWNER }]));

beforeEach(async () => {
  await env.clearFirestore();
  await env.withSecurityRulesDisabled(async (ctx) => {
    const db = ctx.firestore();
    const quiz = (ownerUid: string, extra: Record<string, unknown>) => ({
      title: 'T',
      slug: `s-${ownerUid}`,
      ownerUid,
      archived: false,
      ...extra,
    });
    await setDoc(doc(db, 'quizzes/quiz1'), quiz(OWNER, { adminUids: [CO, CO2], coAdmins: coAdmins(CO, CO2), ownerEmail: 'o@example.test' }));
    await setDoc(doc(db, 'quizzes/quiz2'), quiz(OWNER2, { adminUids: [STRANGER], coAdmins: coAdmins(STRANGER) }));
    await setDoc(doc(db, 'quizzes/quiz3'), quiz(OWNER, {})); // legacy: no adminUids / coAdmins
    await setDoc(doc(db, 'quizzes/quiz4'), quiz(OWNER2, { adminUids: [CO], coAdmins: coAdmins(CO) }));
    await setDoc(doc(db, 'quizzes/quiz5'), quiz(OWNER2, { adminUids: [], coAdmins: {} }));
    for (const q of ['quiz1', 'quiz2', 'quiz3', 'quiz4']) {
      for (const p of SUBS(q)) await setDoc(doc(db, p), { x: 1 });
    }
    for (const u of [OWNER, CO, CO2, STRANGER, OWNER2]) await setDoc(doc(db, `admins/${u}`), { name: u, role: 'creator' });
    await setDoc(doc(db, 'slugs/s-owner1'), { quizId: 'quiz1' });
    await setDoc(doc(db, 'auditLog/x'), { action: 'quiz_admin_added', actorUid: OWNER, quizId: 'quiz1' });
    await setDoc(doc(db, 'rateLimits/x'), { n: 1 });
  });
});

/**
 * H6/H7: signed-in non-owners carry email_verified: true and an `email` equal to their seeded
 * coAdmins email (`<uid>@example.test`), so co-admin access is tested on its own; the owner branch needs
 * neither, so owners get no claims at all. `asUnverified` drops or falsifies email_verified (email kept).
 */
const OWNERS = new Set([OWNER, OWNER2]);
const emailOf = (uid: string) => `${uid}@example.test`;
const as = (uid: string | null) =>
  (uid
    ? OWNERS.has(uid)
      ? env.authenticatedContext(uid)
      : env.authenticatedContext(uid, { email_verified: true, email: emailOf(uid) })
    : env.unauthenticatedContext()
  ).firestore();
const asUnverified = (uid: string, claim: 'missing' | 'false') =>
  (claim === 'missing'
    ? env.authenticatedContext(uid, { email: emailOf(uid) })
    : env.authenticatedContext(uid, { email_verified: false, email: emailOf(uid) })
  ).firestore();
/** H7: a verified token whose email is not the one recorded in coAdmins (or has no email at all). */
const asOtherEmail = (uid: string, email: string | null) =>
  env.authenticatedContext(uid, email === null ? { email_verified: true } : { email_verified: true, email }).firestore();
const removeCo2 = () =>
  env.withSecurityRulesDisabled(async (ctx) => {
    await setDoc(
      doc(ctx.firestore(), 'quizzes/quiz1'),
      { title: 'T', slug: 's-owner1', ownerUid: OWNER, archived: false, adminUids: [CO], coAdmins: coAdmins(CO) },
    );
  });

describe('H3 reads', () => {
  it.each(ALL('quiz1'))('H3.1 co-admin reads %s', async (path) => {
    await assertSucceeds(getDoc(doc(as(CO), path)));
    await assertSucceeds(getDoc(doc(as(CO2), path)));
  });

  it.each(ALL('quiz1'))('H3.2 owner still reads %s (baseline)', async (path) => {
    await assertSucceeds(getDoc(doc(as(OWNER), path)));
  });

  it.each(ALL('quiz1'))('H3.3 stranger, other owner and unauthenticated cannot read %s', async (path) => {
    for (const uid of [STRANGER, OWNER2, null]) await assertFails(getDoc(doc(as(uid), path)));
  });

  it.each(ALL('quiz2'))("H3.4 co-admin of quiz1 cannot read another quiz's %s", async (path) => {
    await assertFails(getDoc(doc(as(CO), path)));
    await assertFails(getDoc(doc(as(OWNER), path)));
  });

  it.each(ALL('quiz1'))('H3.5 removed co-admin cannot read %s; the remaining co-admin still can', async (path) => {
    await assertSucceeds(getDoc(doc(as(CO2), path)));
    await removeCo2();
    await assertFails(getDoc(doc(as(CO2), path)));
    await assertSucceeds(getDoc(doc(as(CO), path)));
  });

  it('H3.5 a uid present only in coAdmins (not in adminUids) is refused', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'quizzes/quiz5'), { coAdmins: coAdmins(STRANGER) });
    });
    await assertFails(getDoc(doc(as(STRANGER), 'quizzes/quiz5')));
  });

  it.each(ALL('quiz3'))('H3.6 legacy quiz (no adminUids): owner reads %s, others refused', async (path) => {
    await assertSucceeds(getDoc(doc(as(OWNER), path)));
    for (const uid of [CO, STRANGER, OWNER2, null]) await assertFails(getDoc(doc(as(uid), path)));
  });

  it('H3.6 legacy quiz: the owner lists their quizzes (including the legacy one)', async () => {
    const snap = await assertSucceeds(getDocs(query(collection(as(OWNER), 'quizzes'), where('ownerUid', '==', OWNER))));
    expect(snap.docs.map((d) => d.id).sort()).toEqual(['quiz1', 'quiz3']);
  });

  it('H3.7 admins/{uid}: own doc only; slugs, auditLog and rateLimits closed to co-admins', async () => {
    await assertSucceeds(getDoc(doc(as(CO), `admins/${CO}`)));
    await assertFails(getDoc(doc(as(CO), `admins/${OWNER}`)));
    await assertFails(getDoc(doc(as(OWNER), `admins/${CO}`)));
    for (const p of ['slugs/s-owner1', 'auditLog/x', 'rateLimits/x']) {
      for (const uid of [OWNER, CO]) await assertFails(getDoc(doc(as(uid), p)));
    }
  });
});

describe('H3 list queries', () => {
  it('H3.8 co-admin lists where adminUids array-contains own uid -> exactly their co-admin quizzes', async () => {
    const snap = await assertSucceeds(getDocs(query(collection(as(CO), 'quizzes'), where('adminUids', 'array-contains', CO))));
    expect(snap.docs.map((d) => d.id).sort()).toEqual(['quiz1', 'quiz4']);
  });

  it('H3.9 a verified user with no co-admin quizzes gets an empty list (not an error; H6: unverified accounts skip this query)', async () => {
    const snap = await assertSucceeds(
      getDocs(query(collection(as('nobody-h39'), 'quizzes'), where('adminUids', 'array-contains', 'nobody-h39'))),
    );
    expect(snap.size).toBe(0);
  });

  it("H3.10 querying for someone else's uid fails or returns only allowed docs", async () => {
    let ids: string[] = [];
    try {
      const snap = await getDocs(query(collection(as(STRANGER), 'quizzes'), where('adminUids', 'array-contains', CO)));
      ids = snap.docs.map((d) => d.id);
    } catch (e: any) {
      expect(String(e?.code ?? e)).toMatch(/permission-denied/i);
    }
    expect(ids).toEqual([]);
  });

  it('H3.11 after removal the co-admin list query no longer returns the quiz', async () => {
    await removeCo2();
    const snap = await assertSucceeds(getDocs(query(collection(as(CO2), 'quizzes'), where('adminUids', 'array-contains', CO2))));
    expect(snap.size).toBe(0);
  });

  it('H3.12 unfiltered list and owner list for someone else stay denied', async () => {
    await assertFails(getDocs(collection(as(CO), 'quizzes')));
    await assertFails(getDocs(query(collection(as(CO), 'quizzes'), where('ownerUid', '==', OWNER))));
    await assertFails(getDocs(collectionGroup(as(CO), 'attempts')));
  });

  it('H3.13 co-admin lists a subcollection of their quiz but not of another', async () => {
    await assertSucceeds(getDocs(collection(as(CO), 'quizzes/quiz1/attempts')));
    await assertSucceeds(getDocs(collection(as(CO), 'quizzes/quiz1/questions')));
    await assertFails(getDocs(collection(as(CO), 'quizzes/quiz2/attempts')));
    await assertFails(getDocs(collection(as(STRANGER), 'quizzes/quiz1/candidates')));
  });
});

describe('H3 no client writes', () => {
  it.each(ALL('quiz1'))('H3.14 neither owner nor co-admin can update, set or delete %s', async (path) => {
    for (const uid of [OWNER, CO]) {
      const db = as(uid);
      await assertFails(updateDoc(doc(db, path), { hacked: true }));
      await assertFails(setDoc(doc(db, path), { ownerUid: uid, hacked: true }));
      await assertFails(deleteDoc(doc(db, path)));
    }
  });

  it('H3.15 nobody can change adminUids / coAdmins / ownerUid from the client', async () => {
    await assertFails(updateDoc(doc(as(STRANGER), 'quizzes/quiz1'), { adminUids: arrayUnion(STRANGER) }));
    await assertFails(updateDoc(doc(as(CO), 'quizzes/quiz1'), { adminUids: arrayUnion(STRANGER) }));
    await assertFails(updateDoc(doc(as(OWNER), 'quizzes/quiz1'), { adminUids: arrayUnion(STRANGER) }));
    await assertFails(updateDoc(doc(as(CO), 'quizzes/quiz1'), { ownerUid: CO }));
    await assertFails(updateDoc(doc(as(CO), 'quizzes/quiz1'), { [`coAdmins.${STRANGER}`]: { email: 'x@example.test' } }));
    await assertFails(updateDoc(doc(as(STRANGER), 'quizzes/quiz3'), { adminUids: [STRANGER] }));
  });

  it('H3.16 nobody can create quizzes, subdocs, admins or other docs', async () => {
    for (const uid of [OWNER, CO, STRANGER]) {
      const db = as(uid);
      await assertFails(setDoc(doc(db, `quizzes/new-${uid}`), { title: 'X', ownerUid: uid, adminUids: [uid] }));
      await assertFails(setDoc(doc(db, `quizzes/new-${uid}`), { title: 'X', ownerUid: OWNER, adminUids: [uid] }));
      await assertFails(setDoc(doc(db, 'quizzes/quiz1/questions/new'), { x: 1 }));
      await assertFails(setDoc(doc(db, 'quizzes/quiz1/candidates/new'), { x: 1 }));
      await assertFails(setDoc(doc(db, `admins/${uid}`), { name: 'x', role: 'creator' }));
      await assertFails(setDoc(doc(db, 'auditLog/new'), { action: 'x' }));
    }
  });
});

describe('H6 verified email required for co-admins (rules)', () => {
  it.each(ALL('quiz1'))('H6.R1 unverified co-admin (claim missing or false) cannot read %s', async (path) => {
    for (const uid of [CO, CO2]) {
      await assertFails(getDoc(doc(asUnverified(uid, 'missing'), path)));
      await assertFails(getDoc(doc(asUnverified(uid, 'false'), path)));
    }
    await assertSucceeds(getDoc(doc(as(CO), path)));
  });

  it('H6.R2 unverified co-admin list query fails or returns nothing; subcollection lists denied', async () => {
    for (const claim of ['missing', 'false'] as const) {
      let ids: string[] = [];
      try {
        const snap = await getDocs(query(collection(asUnverified(CO, claim), 'quizzes'), where('adminUids', 'array-contains', CO)));
        ids = snap.docs.map((d) => d.id);
      } catch (e: any) {
        expect(String(e?.code ?? e)).toMatch(/permission-denied/i);
      }
      expect(ids).toEqual([]);
      await assertFails(getDocs(collection(asUnverified(CO, claim), 'quizzes/quiz1/attempts')));
    }
  });

  it.each(ALL('quiz1'))('H6.R3 owner with email_verified false or missing still reads %s', async (path) => {
    await assertSucceeds(getDoc(doc(asUnverified(OWNER, 'missing'), path)));
    await assertSucceeds(getDoc(doc(asUnverified(OWNER, 'false'), path)));
  });

  it('H6.R4 owner with email_verified false still lists own quizzes (legacy included)', async () => {
    const snap = await assertSucceeds(
      getDocs(query(collection(asUnverified(OWNER, 'false'), 'quizzes'), where('ownerUid', '==', OWNER))),
    );
    expect(snap.docs.map((d) => d.id).sort()).toEqual(['quiz1', 'quiz3']);
  });

  it('H6.R5 a verified stranger still reads nothing of quiz1 or legacy quiz3', async () => {
    for (const path of [...ALL('quiz1'), ...ALL('quiz3')]) await assertFails(getDoc(doc(as(STRANGER), path)));
  });
});

describe('H7 the co-admin token email must equal coAdmins[uid].email (rules)', () => {
  it.each(ALL('quiz1'))('H7.R1 verified co-admin with a different token email cannot read %s', async (path) => {
    await assertFails(getDoc(doc(asOtherEmail(CO, 'attacker@example.test'), path)));
    await assertFails(getDoc(doc(asOtherEmail(CO, 'b@x.com'), path)));
    await assertSucceeds(getDoc(doc(as(CO), path)));
  });

  it.each(ALL('quiz1'))('H7.R2 verified co-admin with no email claim cannot read %s', async (path) => {
    await assertFails(getDoc(doc(asOtherEmail(CO, null), path)));
  });

  it('H7.R3 seeded coAdmins email a@x.com vs verified token email b@x.com: subcollection lists and gets denied', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'quizzes/quiz1'), { [`coAdmins.${CO}.email`]: 'a@x.com' });
    });
    const db = asOtherEmail(CO, 'b@x.com');
    for (const path of ALL('quiz1')) await assertFails(getDoc(doc(db, path)));
    await assertFails(getDocs(collection(db, 'quizzes/quiz1/attempts')));
    await assertFails(getDocs(collection(db, 'quizzes/quiz1/questions')));
    // the same uid with the recorded email reads again
    const ok = asOtherEmail(CO, 'a@x.com');
    await assertSucceeds(getDoc(doc(ok, 'quizzes/quiz1')));
    await assertSucceeds(getDoc(doc(ok, 'quizzes/quiz1/attempts/a1')));
  });

  it('H7.R4 the token email is checked per quiz: matching on quiz4 does not help on quiz1', async () => {
    await env.withSecurityRulesDisabled(async (ctx) => {
      await updateDoc(doc(ctx.firestore(), 'quizzes/quiz4'), { [`coAdmins.${CO}.email`]: 'other@example.test' });
    });
    await assertSucceeds(getDoc(doc(as(CO), 'quizzes/quiz1/questions/q1')));
    await assertFails(getDoc(doc(as(CO), 'quizzes/quiz4/questions/q1')));
    await assertFails(getDoc(doc(as(CO), 'quizzes/quiz4')));
    await assertSucceeds(getDoc(doc(asOtherEmail(CO, 'other@example.test'), 'quizzes/quiz4')));
  });

  it('H7.R5 matching verified email: full read access and the array-contains list still works', async () => {
    for (const path of ALL('quiz1')) await assertSucceeds(getDoc(doc(as(CO), path)));
    await assertSucceeds(getDocs(collection(as(CO), 'quizzes/quiz1/candidates')));
    const snap = await assertSucceeds(getDocs(query(collection(as(CO), 'quizzes'), where('adminUids', 'array-contains', CO))));
    expect(snap.docs.map((d) => d.id).sort()).toEqual(['quiz1', 'quiz4']);
  });

  it('H7.R6 the owner branch needs no email claim at all (and ignores a mismatched one)', async () => {
    for (const path of ALL('quiz1')) {
      await assertSucceeds(getDoc(doc(as(OWNER), path)));
      await assertSucceeds(getDoc(doc(asOtherEmail(OWNER, 'someone-else@example.test'), path)));
    }
  });
});
