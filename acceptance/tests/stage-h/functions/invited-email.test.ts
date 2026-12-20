/**
 * Stage H7: the invited email, not just any verified email (docs/contracts/stage-h-co-admins.md, H7).
 */
import { describe, expect, it } from 'vitest';
import {
  adminAuth,
  adminDb,
  callFn,
  expectCallError,
  expectOk,
  newUser,
  resetEmulators,
  sleep,
  type CallResult,
} from '../../harness/emulators';
import { seedQuiz } from '../../harness/fixtures';
import { newOwner, quizQConfig, type QuizSetup } from '../../stage-d/helpers';
import {
  adminUidsOf,
  completePasswordReset,
  freshCast,
  quizData,
  refreshIdToken,
  restGet,
  signIn,
  signUpWithRefresh,
  tokenClaims,
  updateAccount,
  verify,
  verifyEmailViaLink,
} from '../helpers';
import { ROWS } from '../rows';

type AddResult = { uid: string; email: string; created: boolean; verified: boolean };
let seq = 0;
const freshEmail = (p = 'h7') => `${p}-${Date.now()}-${++seq}@example.test`;

/**
 * Refused by a quiz-scoped callable. H7 expects not_owner; a revoked token may also be refused as
 * unauthenticated by a stricter token check. Success is never acceptable.
 */
function expectRefused(res: CallResult, label: string) {
  expect(res.result, `${label}: expected refusal, got ${JSON.stringify(res.result)}`).toBeUndefined();
  const pair = `${res.error?.status}/${res.error?.details?.code}`;
  expect(['PERMISSION_DENIED/not_owner', 'UNAUTHENTICATED/unauthenticated'], `${label}: got ${pair}`).toContain(pair);
}

/** Every callable refuses the token, and the quiz doc + a subcollection doc are not readable with it. */
async function expectLockedOut(q: QuizSetup, idToken: string, label: string, strictNotOwner = true) {
  for (const row of ROWS) {
    const res = await callFn(row.fn, await row.data(q), idToken);
    if (strictNotOwner) expectCallError(res, 'PERMISSION_DENIED', 'not_owner');
    else expectRefused(res, `${label} ${row.fn}`);
  }
  for (const p of [`quizzes/${q.quizId}`, `quizzes/${q.quizId}/questions/gk-1`, `quizzes/${q.quizId}/windows/none`]) {
    expect(await restGet(p, idToken), `${label} GET ${p}`).toBe(403);
  }
}

/** tokensValidAfterTime (ms) of an Auth user, 0 if unset. */
async function validAfterMs(uid: string): Promise<number> {
  const t = (await adminAuth().getUser(uid)).tokensValidAfterTime;
  return t ? Date.parse(t) : 0;
}

describe('H7 take the account back on invite', () => {
  it(
    'H7.1 email-change bypass: squatter is locked out, and no token with another email gets access',
    async () => {
      const { owner, q } = await freshCast({ coAdminSeeded: false });
      const victim = freshEmail('victim');

      // 1. squatter self-registers the victim's email
      const sq = await signUpWithRefresh(victim, 'squatter-pass');
      await sleep(1100); // token iat and revocation time are whole seconds
      const tAdd = Date.now();

      // 2. the owner adds it
      const r = expectOk(await callFn<AddResult>('addQuizAdmin', { quizId: q.quizId, email: victim }, owner.idToken));
      expect(r).toEqual({ uid: sq.uid, email: victim, created: false, verified: false });

      // 3. old password no longer signs in; refresh tokens were revoked
      await expect(signIn(victim, 'squatter-pass')).rejects.toThrow();
      expect(await validAfterMs(sq.uid)).toBeGreaterThanOrEqual(Math.floor(tAdd / 1000) * 1000);
      const refreshed = await refreshIdToken(sq.refreshToken);
      // Production refuses a revoked refresh token. The Auth emulator does not check revocation on refresh
      // (firebase-tools 15.16 grantToken), so a refreshed token may exist here: it must still be locked out.
      const tokens: { label: string; token: string }[] = [{ label: 'old ID token', token: sq.idToken }];
      if (refreshed.ok && refreshed.idToken) tokens.push({ label: 'refreshed ID token', token: refreshed.idToken });

      // 4. try to move the account to an inbox the squatter owns, and verify it
      const own = freshEmail('squatter-own');
      for (const t of [...tokens]) {
        const upd = await updateAccount(t.token, { email: own });
        if (!upd.ok || !upd.body?.idToken) continue;
        tokens.push({ label: `${t.label} -> email changed`, token: upd.body.idToken });
        const v = await verifyEmailViaLink(upd.body.idToken, own);
        if (v.ok && upd.body.refreshToken) {
          const again = await refreshIdToken(upd.body.refreshToken);
          if (again.ok && again.idToken) {
            const claims = tokenClaims(again.idToken);
            expect(claims.email).toBe(own);
            tokens.push({ label: `verified ${claims.email_verified ? 'true' : 'false'} other email`, token: again.idToken });
          }
        }
        break;
      }

      // end state: every token the squatter holds is refused everywhere
      for (const t of tokens) {
        // the revoked original token may be refused as unauthenticated; every other token must get not_owner
        await expectLockedOut(q, t.token, t.label, t.label !== 'old ID token');
      }
      // the quiz still lists the uid with the invited email only
      expect(await adminUidsOf(q.quizId)).toEqual([sq.uid]);
      expect((await quizData(q.quizId)).coAdmins[sq.uid].email).toBe(victim);
    },
    180_000,
  );

  it('H7.2 squatter path without an email change: after add the squatter has no password and no working token', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    const quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const email = freshEmail('victim');
    const sq = await signUpWithRefresh(email, 'squatter-pass');
    await sleep(1100);
    expectOk(await callFn('addQuizAdmin', { quizId, email }, owner.idToken));
    await expect(signIn(email, 'squatter-pass')).rejects.toThrow();
    expect((await adminAuth().getUser(sq.uid)).emailVerified).toBe(false);
    expectCallError(await callFn('gradeQuiz', { quizId }, sq.idToken), 'PERMISSION_DENIED', 'not_owner');
    // only the inbox owner gets back in
    await completePasswordReset(email, 'inbox-owner-pass');
    const token = await signIn(email, 'inbox-owner-pass');
    expectOk(await callFn('gradeQuiz', { quizId }, token));
  });

  it('H7.3 a real admin who self-registered unverified and is then added: created:false, verified:false, old password stops working', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    const quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const real = await newOwner('real'); // signed up (unverified) + admins doc
    const ownQuiz = await seedQuiz(adminDb(), real.uid, quizQConfig() as any);
    const before = (await adminDb().doc(`admins/${real.uid}`).get()).data()!;
    await sleep(1100);
    const tAdd = Date.now();

    expect(expectOk(await callFn<AddResult>('addQuizAdmin', { quizId, email: real.email }, owner.idToken))).toEqual({
      uid: real.uid,
      email: real.email,
      created: false,
      verified: false,
    });
    await expect(signIn(real.email)).rejects.toThrow();
    expect(await validAfterMs(real.uid)).toBeGreaterThanOrEqual(Math.floor(tAdd / 1000) * 1000);
    // their admins doc and their own quiz are untouched
    const after = (await adminDb().doc(`admins/${real.uid}`).get()).data()!;
    expect(after.name).toBe(before.name);
    expect((await quizData(ownQuiz)).ownerUid).toBe(real.uid);

    // the link in their own inbox gets them back, now with co-admin access too
    await completePasswordReset(real.email, 'new-pass-123');
    const token = await signIn(real.email, 'new-pass-123');
    expectOk(await callFn('gradeQuiz', { quizId }, token));
    expectOk(await callFn('gradeQuiz', { quizId: ownQuiz }, token));
  });

  it('H7.4 an existing verified account is not reset: password still works, tokens not revoked', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    const quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const ver = await verify(await newOwner('verified'));
    await sleep(1100);
    const validBefore = await validAfterMs(ver.uid);
    expect(expectOk(await callFn<AddResult>('addQuizAdmin', { quizId, email: ver.email }, owner.idToken))).toMatchObject({
      created: false,
      verified: true,
    });
    expect(await validAfterMs(ver.uid)).toBe(validBefore);
    const token = await signIn(ver.email);
    expectOk(await callFn('gradeQuiz', { quizId }, token));
    expectOk(await callFn('gradeQuiz', { quizId }, ver.idToken));
  });
});

describe('H7 token email must equal coAdmins[uid].email', () => {
  it('H7.5 coAdmins email a@x.com but verified account email b@x.com -> not_owner everywhere, reads denied', async () => {
    const { owner, co, q } = await freshCast();
    const b = `b-${Date.now()}-${++seq}@x.com`;
    await adminAuth().updateUser(co.uid, { email: b, emailVerified: true });
    const token = await signIn(b);
    expect(tokenClaims(token)).toMatchObject({ email: b, email_verified: true });
    await adminDb()
      .doc(`quizzes/${q.quizId}`)
      .update({ [`coAdmins.${co.uid}.email`]: `a-${seq}@x.com` });
    expect(await adminUidsOf(q.quizId)).toEqual([co.uid]);

    await expectLockedOut(q, token, 'mismatched email');
    expectCallError(await callFn('archiveQuiz', { quizId: q.quizId, archived: true }, token), 'PERMISSION_DENIED', 'not_owner');
    // the owner is unaffected
    expectOk(await callFn('gradeQuiz', { quizId: q.quizId }, owner.idToken));
  });

  it('H7.6 matching verified email: full access (callables and reads)', async () => {
    const { co, q } = await freshCast();
    const claims = tokenClaims(co.idToken);
    expect(claims.email_verified).toBe(true);
    expect((await quizData(q.quizId)).coAdmins[co.uid].email).toBe(String(claims.email).toLowerCase());
    for (const row of ROWS) expectOk(await callFn(row.fn, await row.data(q), co.idToken));
    for (const p of [`quizzes/${q.quizId}`, `quizzes/${q.quizId}/questions/gk-1`]) expect(await restGet(p, co.idToken)).toBe(200);
  });

  it('H7.7 co-admin added by addQuizAdmin, then their email changed and re-verified -> refused until re-invited', async () => {
    const { owner, q } = await freshCast({ coAdminSeeded: false });
    const u = await verify(await newUser('moving'));
    expectOk(await callFn('addQuizAdmin', { quizId: q.quizId, email: u.email }, owner.idToken));
    expectOk(await callFn('gradeQuiz', { quizId: q.quizId }, u.idToken));
    const moved = freshEmail('moved');
    await adminAuth().updateUser(u.uid, { email: moved, emailVerified: true });
    const token = await signIn(moved);
    expectCallError(await callFn('gradeQuiz', { quizId: q.quizId }, token), 'PERMISSION_DENIED', 'not_owner');
    expect(await restGet(`quizzes/${q.quizId}/questions/gk-1`, token)).toBe(403);
  });
});

describe('H7 racing adds and ensureAdmin', () => {
  it('H7.8 racing double add of a new email: the surviving co-admin uid still exists in Auth', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    for (let i = 0; i < 3; i++) {
      const quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
      const email = freshEmail(`race${i}`);
      const results = await Promise.all([0, 1].map(() => callFn<AddResult>('addQuizAdmin', { quizId, email }, owner.idToken)));
      for (const res of results) expect(res.error?.status, JSON.stringify(res.error)).not.toBe('INTERNAL');
      const uids = await adminUidsOf(quizId);
      expect(uids).toHaveLength(1);
      const user = await adminAuth().getUser(uids[0]!); // throws if the account was cleaned up
      expect(user.email).toBe(email);
      expect((await quizData(quizId)).coAdmins[uids[0]!].email).toBe(email);
      expect((await adminDb().doc(`admins/${uids[0]}`).get()).exists).toBe(true);
    }
  });

  it('H7.9 two quizzes add the same new email at once: both succeed with the same uid, which exists in Auth', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    const q1 = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const q2 = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const email = freshEmail('two-quizzes');
    const [a, b] = await Promise.all(
      [q1, q2].map((quizId) => callFn<AddResult>('addQuizAdmin', { quizId, email }, owner.idToken)),
    );
    const ra = expectOk(a!);
    const rb = expectOk(b!);
    expect(ra.uid).toBe(rb.uid);
    expect([ra.created, rb.created].filter(Boolean).length).toBeLessThanOrEqual(1);
    expect((await adminAuth().getUser(ra.uid)).email).toBe(email);
    expect(await adminUidsOf(q1)).toEqual([ra.uid]);
    expect(await adminUidsOf(q2)).toEqual([ra.uid]);
    const all = (await adminAuth().listUsers(1000)).users.filter((u) => u.email === email);
    expect(all).toHaveLength(1);
  });

  it('H7.10 ensureAdmin after removal does not recreate coAdmins[uid] (or adminUids)', async () => {
    const { owner, co, q } = await freshCast({ coAdminSeeded: false });
    expectOk(await callFn('addQuizAdmin', { quizId: q.quizId, email: co.email }, owner.idToken));
    expectOk(await callFn('ensureAdmin', { name: 'Co' }, co.idToken));
    expect((await quizData(q.quizId)).coAdmins[co.uid]).toBeDefined();
    expectOk(await callFn('removeQuizAdmin', { quizId: q.quizId, uid: co.uid }, owner.idToken));

    expectOk(await callFn('ensureAdmin', { name: 'Co' }, co.idToken));
    const fresh = await signIn(co.email);
    expectOk(await callFn('ensureAdmin', { name: 'Co' }, fresh));
    const d = await quizData(q.quizId);
    expect(d.coAdmins?.[co.uid]).toBeUndefined();
    expect(d.adminUids ?? []).not.toContain(co.uid);
    expectCallError(await callFn('gradeQuiz', { quizId: q.quizId }, fresh), 'PERMISSION_DENIED', 'not_owner');
  });

  it('H7.11 ensureAdmin racing removal never leaves a coAdmins entry without the uid in adminUids', async () => {
    const { owner, co, q } = await freshCast({ coAdminSeeded: false });
    expectOk(await callFn('addQuizAdmin', { quizId: q.quizId, email: co.email }, owner.idToken));
    await Promise.all([
      callFn('ensureAdmin', { name: 'Co' }, co.idToken),
      callFn('removeQuizAdmin', { quizId: q.quizId, uid: co.uid }, owner.idToken),
      callFn('ensureAdmin', { name: 'Co' }, co.idToken),
    ]);
    const d = await quizData(q.quizId);
    expect(d.adminUids ?? []).not.toContain(co.uid);
    expect(d.coAdmins?.[co.uid]).toBeUndefined();
  });
});
