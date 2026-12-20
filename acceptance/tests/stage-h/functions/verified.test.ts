/**
 * Stage H6: a verified email is required for co-admin access (docs/contracts/stage-h-co-admins.md, H6).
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
  signUp,
  type TestUser,
} from '../../harness/emulators';
import { seedQuiz } from '../../harness/fixtures';
import { newOwner, quizQConfig } from '../../stage-d/helpers';
import {
  adminUidsOf,
  completePasswordReset,
  freshCast,
  quizData,
  restGet,
  restListCoAdminQuizzes,
  seedCoAdmins,
  signIn,
  tokenClaims,
  verify,
} from '../helpers';
import { ROWS } from '../rows';

type AddResult = { uid: string; email: string; created: boolean; verified: boolean };
let seq = 0;
const freshEmail = (p = 'h6') => `${p}-${Date.now()}-${++seq}@example.test`;

/** Fresh cast plus an unverified co-admin `unv` (signed up, admins doc, in adminUids, token without email_verified). */
async function castWithUnverified() {
  const cast = await freshCast();
  const unv = await newOwner('unverified');
  expect(tokenClaims(unv.idToken).email_verified ?? false).toBe(false);
  await seedCoAdmins(cast.q.quizId, cast.owner.uid, [cast.co, unv]);
  return { ...cast, unv };
}

describe('H6 unverified co-admin is treated like a stranger', () => {
  it.each(ROWS.map((r) => [r.fn, r] as const))('H6.1 %s: unverified co-admin -> not_owner; verified co-admin ok', async (_fn, row) => {
    const { co, unv, q } = await castWithUnverified();
    expectCallError(await callFn(row.fn, await row.data(q), unv.idToken), 'PERMISSION_DENIED', 'not_owner');
    expectOk(await callFn(row.fn, await row.data(q), co.idToken));
  });

  it('H6.2 archiveQuiz, addQuizAdmin, removeQuizAdmin: unverified co-admin -> not_owner (not owner_only)', async () => {
    const { co, unv, q } = await castWithUnverified();
    expectCallError(await callFn('archiveQuiz', { quizId: q.quizId, archived: true }, unv.idToken), 'PERMISSION_DENIED', 'not_owner');
    expectCallError(await callFn('addQuizAdmin', { quizId: q.quizId, email: freshEmail() }, unv.idToken), 'PERMISSION_DENIED', 'not_owner');
    expectCallError(await callFn('removeQuizAdmin', { quizId: q.quizId, uid: co.uid }, unv.idToken), 'PERMISSION_DENIED', 'not_owner');
    // the verified co-admin still gets owner_only
    expectCallError(await callFn('archiveQuiz', { quizId: q.quizId, archived: true }, co.idToken), 'PERMISSION_DENIED', 'owner_only');
    expect((await quizData(q.quizId)).archived).toBe(false);
  });

  it('H6.3 rules (app rules in the emulator): unverified co-admin reads nothing and lists nothing', async () => {
    const { co, unv, q } = await castWithUnverified();
    const paths = [`quizzes/${q.quizId}`, `quizzes/${q.quizId}/questions/gk-1`];
    for (const p of paths) expect(await restGet(p, unv.idToken), p).toBe(403);
    for (const p of paths) expect(await restGet(p, co.idToken), p).toBe(200);
    const list = await restListCoAdminQuizzes(unv.uid, unv.idToken);
    expect(list.ids).toEqual([]);
    expect((await restListCoAdminQuizzes(co.uid, co.idToken)).ids).toEqual([q.quizId]);
  });

  it('H6.4 verifying later and signing in again grants access (no change to the quiz needed)', async () => {
    const { unv, q } = await castWithUnverified();
    expectCallError(await callFn('gradeQuiz', { quizId: q.quizId }, unv.idToken), 'PERMISSION_DENIED', 'not_owner');
    await verify(unv);
    expectOk(await callFn('gradeQuiz', { quizId: q.quizId }, unv.idToken));
    expect(await restGet(`quizzes/${q.quizId}`, unv.idToken)).toBe(200);
  });
});

describe('H6 the owner branch needs no verified email', () => {
  it('H6.5 an owner with an unverified email can do everything, including archive and co-admin management', async () => {
    const { owner, q } = await freshCast({ coAdminSeeded: false });
    expect(tokenClaims(owner.idToken).email_verified ?? false).toBe(false);
    for (const row of ROWS) expectOk(await callFn(row.fn, await row.data(q), owner.idToken));
    expectOk(await callFn('archiveQuiz', { quizId: q.quizId, archived: true }, owner.idToken));
    expectOk(await callFn('archiveQuiz', { quizId: q.quizId, archived: false }, owner.idToken));
    const r = expectOk(await callFn<AddResult>('addQuizAdmin', { quizId: q.quizId, email: freshEmail() }, owner.idToken));
    expect(expectOk(await callFn('removeQuizAdmin', { quizId: q.quizId, uid: r.uid }, owner.idToken))).toEqual({ ok: true });
    for (const p of [`quizzes/${q.quizId}`, `quizzes/${q.quizId}/questions/gk-1`]) expect(await restGet(p, owner.idToken)).toBe(200);
  });
});

describe('H6 addQuizAdmin returns verified', () => {
  it('H6.6 new account -> created:true verified:false; existing unverified -> verified:false; existing verified -> verified:true', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    const quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const add = (email: string) => callFn<AddResult>('addQuizAdmin', { quizId, email }, owner.idToken);

    const email = freshEmail('new');
    const a = expectOk(await add(email));
    expect(a).toMatchObject({ email, created: true, verified: false });

    const unv = await newUser('unv');
    expect(expectOk(await add(unv.email))).toEqual({ uid: unv.uid, email: unv.email, created: false, verified: false });

    const ver = await verify(await newUser('ver'));
    expect(expectOk(await add(ver.email))).toEqual({ uid: ver.uid, email: ver.email, created: false, verified: true });

    const quiz = await quizData(quizId);
    expect(quiz.coAdmins[a.uid].verified ?? false).toBe(false);
    expect(quiz.coAdmins[unv.uid].verified ?? false).toBe(false);
    expect(quiz.coAdmins[ver.uid].verified).toBe(true);
  });

  it('H6.7 ensureAdmin after verification refreshes coAdmins[uid].verified to true (display only)', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    const quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const other = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const u = await newOwner('later');
    for (const id of [quizId, other]) expectOk(await callFn('addQuizAdmin', { quizId: id, email: u.email }, owner.idToken));
    expect((await quizData(quizId)).coAdmins[u.uid].verified ?? false).toBe(false);
    // H7: adding an unverified account resets its password, so the person verifies via the set-password link
    await completePasswordReset(u.email, 'password123');
    u.idToken = await signIn(u.email);
    expect(tokenClaims(u.idToken).email_verified).toBe(true);
    expectOk(await callFn('ensureAdmin', { name: 'Later' }, u.idToken));
    for (const id of [quizId, other]) expect((await quizData(id)).coAdmins[u.uid].verified).toBe(true);
  });
});

describe('H6 squatter', () => {
  it('H6.8 a self-registered squatter is refused; after the real inbox owner sets the password they get in, the squatter token is refused', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    const quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const email = freshEmail('target');

    // squatter registers the email first (unverified)
    const squatter: TestUser = await signUp(email, 'squatter-pass');
    const r = expectOk(await callFn<AddResult>('addQuizAdmin', { quizId, email }, owner.idToken));
    expect(r).toEqual({ uid: squatter.uid, email, created: false, verified: false });
    expect(await adminUidsOf(quizId)).toEqual([squatter.uid]);

    {
      // H7 revokes this token's session on add; a stricter token check may refuse it as unauthenticated
      const res = await callFn('gradeQuiz', { quizId }, squatter.idToken);
      expect(res.result).toBeUndefined();
      expect(['PERMISSION_DENIED/not_owner', 'UNAUTHENTICATED/unauthenticated']).toContain(`${res.error?.status}/${res.error?.details?.code}`);
    }
    expect(await restGet(`quizzes/${quizId}`, squatter.idToken)).toBe(403);
    expect((await restListCoAdminQuizzes(squatter.uid, squatter.idToken)).ids).toEqual([]);

    // the real inbox owner completes the set-password link
    await completePasswordReset(email, 'real-owner-pass');
    expect((await adminAuth().getUserByEmail(email)).emailVerified).toBe(true);
    const realToken = await signIn(email, 'real-owner-pass');
    expect(tokenClaims(realToken).email_verified).toBe(true);
    expectOk(await callFn('gradeQuiz', { quizId }, realToken));
    expect(await restGet(`quizzes/${quizId}`, realToken)).toBe(200);
    expect((await restListCoAdminQuizzes(squatter.uid, realToken)).ids).toEqual([quizId]);

    // the squatter's old token still says email_verified false -> refused; their password no longer works
    expect(tokenClaims(squatter.idToken).email_verified ?? false).toBe(false);
    {
      // H7 revokes this token's session on add; a stricter token check may refuse it as unauthenticated
      const res = await callFn('gradeQuiz', { quizId }, squatter.idToken);
      expect(res.result).toBeUndefined();
      expect(['PERMISSION_DENIED/not_owner', 'UNAUTHENTICATED/unauthenticated']).toContain(`${res.error?.status}/${res.error?.details?.code}`);
    }
    expect(await restGet(`quizzes/${quizId}`, squatter.idToken)).toBe(403);
    await expect(signIn(email, 'squatter-pass')).rejects.toThrow();
  });

  it('H6.9 a new account created by addQuizAdmin gets access only after the set-password link', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    const quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
    const email = freshEmail('invite');
    const r = expectOk(await callFn<AddResult>('addQuizAdmin', { quizId, email }, owner.idToken));
    expect(r).toMatchObject({ created: true, verified: false });
    await completePasswordReset(email, 'invitee-pass');
    const token = await signIn(email, 'invitee-pass');
    expect(tokenClaims(token).sub).toBe(r.uid);
    expectOk(await callFn('gradeQuiz', { quizId }, token));
    expect(await restGet(`quizzes/${quizId}`, token)).toBe(200);
    expectCallError(await callFn('archiveQuiz', { quizId, archived: true }, token), 'PERMISSION_DENIED', 'owner_only');
  });
});

describe('H6 racing adds', () => {
  it('H6.10 two parallel adds of the same new email: one ok, the other already_admin, never internal; one Auth account', async () => {
    await resetEmulators();
    const owner = await newOwner('owner');
    for (let i = 0; i < 3; i++) {
      const quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
      const email = freshEmail(`race${i}`);
      const results = await Promise.all(
        [0, 1].map(() => callFn<AddResult>('addQuizAdmin', { quizId, email }, owner.idToken)),
      );
      for (const res of results) expect(res.error?.status, JSON.stringify(res.error)).not.toBe('INTERNAL');
      const ok = results.filter((res) => res.result !== undefined);
      const failed = results.filter((res) => res.error !== undefined);
      expect(ok, JSON.stringify(results.map((x) => x.error ?? x.result))).toHaveLength(1);
      expect(failed).toHaveLength(1);
      const e = failed[0]!.error!;
      expect(e.status).toBe('INVALID_ARGUMENT');
      expect(e.details?.code).toBe('validation_failed');
      expect(e.details?.errors).toContainEqual({ field: 'email', code: 'already_admin' });

      const users = (await adminAuth().listUsers(1000)).users.filter((u) => u.email === email);
      expect(users).toHaveLength(1);
      expect(users[0]!.uid).toBe(ok[0]!.result!.uid);
      expect(await adminUidsOf(quizId)).toEqual([users[0]!.uid]);
      expect((await adminDb().doc(`admins/${users[0]!.uid}`).get()).exists).toBe(true);
    }
  });
});
