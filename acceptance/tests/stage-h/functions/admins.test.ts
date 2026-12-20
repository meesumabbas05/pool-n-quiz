/**
 * Stage H2: addQuizAdmin / removeQuizAdmin (docs/contracts/stage-h-co-admins.md).
 */
import { Timestamp } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  adminAuth,
  adminDb,
  auditLogs,
  callFn,
  expectCallError,
  expectOk,
  newUser,
  resetEmulators,
  type TestUser,
} from '../../harness/emulators';
import { pickConfig, seedQuiz } from '../../harness/fixtures';
import { newOwner, quizQConfig } from '../../stage-d/helpers';
import {
  adminUidsOf,
  auditCount,
  expectFieldError,
  quizData,
  restGet,
  restListCoAdminQuizzes,
  seedCoAdmins,
  verify,
} from '../helpers';

type AddResult = { uid: string; email: string; created: boolean; verified: boolean };

let owner: TestUser;
let co: TestUser; // an existing user, made a co-admin in some tests
let stranger: TestUser;
let quizId: string;
let seq = 0;

const add = (email: unknown, who: TestUser | null = owner, id: unknown = quizId) =>
  callFn<AddResult>('addQuizAdmin', { quizId: id, email }, who?.idToken);
const remove = (uid: unknown, who: TestUser | null = owner, id: unknown = quizId) =>
  callFn<{ ok: true }>('removeQuizAdmin', { quizId: id, uid }, who?.idToken);
const freshEmail = (p = 'invitee') => `${p}-${Date.now()}-${++seq}@example.test`;

beforeEach(async () => {
  await resetEmulators();
  owner = await newOwner('owner');
  co = await verify(await newOwner('co'));
  stranger = await verify(await newOwner('stranger'));
  quizId = await seedQuiz(adminDb(), owner.uid, quizQConfig() as any);
});

describe('H2 addQuizAdmin: success', () => {
  it('H2.1 new email -> created:true; Auth user with no password and emailVerified false; admins doc created', async () => {
    const email = freshEmail();
    const t0 = Date.now();
    const r = expectOk(await add(email));
    expect(r.created).toBe(true);
    expect(r.verified).toBe(false);
    expect(r.email).toBe(email);
    expect(typeof r.uid).toBe('string');
    expect(r.uid.length).toBeGreaterThan(0);

    const user = await adminAuth().getUserByEmail(email);
    expect(user.uid).toBe(r.uid);
    expect(user.emailVerified).toBe(false);
    expect(user.passwordHash ?? null).toBeNull();
    expect(user.disabled).toBe(false);

    const a = (await adminDb().doc(`admins/${r.uid}`).get()).data();
    expect(a).toBeDefined();
    expect(a).toMatchObject({ name: email, email, role: 'creator' });
    expect(a!.createdAt).toBeInstanceOf(Timestamp);

    const quiz = await quizData(quizId);
    expect(quiz.adminUids).toEqual([r.uid]);
    expect(quiz.coAdmins[r.uid]).toMatchObject({ email, addedBy: owner.uid });
    expect(quiz.coAdmins[r.uid].verified ?? false).toBe(false); // H6: display-only status
    expect(quiz.coAdmins[r.uid].addedAt).toBeInstanceOf(Timestamp);
    expect(Math.abs(quiz.coAdmins[r.uid].addedAt.toMillis() - t0)).toBeLessThan(30_000);
    expect(quiz.ownerUid).toBe(owner.uid);
  });

  it('H2.2 existing user -> created:false, same uid, existing admins doc not overwritten', async () => {
    const before = (await adminDb().doc(`admins/${co.uid}`).get()).data()!;
    const r = expectOk(await add(co.email));
    expect(r).toEqual({ uid: co.uid, email: co.email.toLowerCase(), created: false, verified: true });
    expect((await quizData(quizId)).coAdmins[co.uid].verified).toBe(true);
    const after = (await adminDb().doc(`admins/${co.uid}`).get()).data()!;
    expect(after.name).toBe(before.name);
    expect(after.name).toBe('Admin');
    expect((after.createdAt as Timestamp).toMillis()).toBe((before.createdAt as Timestamp).toMillis());
    expect(await adminUidsOf(quizId)).toEqual([co.uid]);
    // the existing account still has its password
    expect((await adminAuth().getUser(co.uid)).passwordHash).toBeTruthy();
  });

  it('H2.3 existing Auth user without an admins doc -> created:false and admins doc is created', async () => {
    const bare = await newUser('bare'); // no admins doc
    const r = expectOk(await add(bare.email));
    expect(r.created).toBe(false);
    expect(r.verified).toBe(false);
    expect(r.uid).toBe(bare.uid);
    const a = (await adminDb().doc(`admins/${bare.uid}`).get()).data();
    expect(a).toMatchObject({ name: bare.email, email: bare.email, role: 'creator' });
    expect(a!.createdAt).toBeInstanceOf(Timestamp);
  });

  it('H2.4 email is trimmed and lower-cased (result, coAdmins entry and created account)', async () => {
    const r1 = expectOk(await add(`  ${co.email.toUpperCase()}  `));
    expect(r1).toEqual({ uid: co.uid, email: co.email, created: false, verified: true });
    expect((await quizData(quizId)).coAdmins[co.uid].email).toBe(co.email);

    const email = freshEmail('mixed');
    const r2 = expectOk(await add(`\t${email.replace('mixed', 'MiXeD').replace('example', 'EXAMPLE')} `));
    expect(r2.email).toBe(email);
    expect(r2.created).toBe(true);
    expect((await adminAuth().getUserByEmail(email)).uid).toBe(r2.uid);
    expect((await quizData(quizId)).coAdmins[r2.uid].email).toBe(email);
    expect(await adminUidsOf(quizId)).toEqual([co.uid, r2.uid]);
  });

  it('H2.5 audit quiz_admin_added with actor owner and after {uid,email}', async () => {
    const r = expectOk(await add(co.email));
    const logs = await auditLogs({ action: 'quiz_admin_added' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ quizId, actorUid: owner.uid, action: 'quiz_admin_added', after: { uid: r.uid, email: co.email } });
  });

  it('H2.6 an archived quiz may still have co-admins added', async () => {
    expectOk(await callFn('archiveQuiz', { quizId, archived: true }, owner.idToken));
    expectOk(await add(co.email));
    expect(await adminUidsOf(quizId)).toEqual([co.uid]);
  });

  it('H2.7 the 20th co-admin is accepted, the 21st -> FAILED_PRECONDITION / too_many_admins, nothing written', async () => {
    const fakes = Array.from({ length: 19 }, (_, i) => ({ uid: `fake-${i}`, email: `fake-${i}@example.test` }));
    await seedCoAdmins(quizId, owner.uid, fakes);
    expectOk(await add(co.email));
    expect(await adminUidsOf(quizId)).toHaveLength(20);
    const n = await auditCount();
    const email = freshEmail('extra');
    expectCallError(await add(email), 'FAILED_PRECONDITION', 'too_many_admins');
    expectCallError(await add(stranger.email), 'FAILED_PRECONDITION', 'too_many_admins');
    expect(await adminUidsOf(quizId)).toHaveLength(20);
    expect(await adminUidsOf(quizId)).not.toContain(stranger.uid);
    expect(await auditCount()).toBe(n);
  });
});

describe('H2 addQuizAdmin: errors', () => {
  it('H2.8 no token -> UNAUTHENTICATED / unauthenticated', async () => {
    expectCallError(await add(co.email, null), 'UNAUTHENTICATED', 'unauthenticated');
  });

  it('H2.9 missing or unknown quizId -> NOT_FOUND / quiz_not_found', async () => {
    expectCallError(await add(co.email, owner, 'no-such-quiz'), 'NOT_FOUND', 'quiz_not_found');
    expectCallError(await callFn('addQuizAdmin', { email: co.email }, owner.idToken), 'NOT_FOUND', 'quiz_not_found');
    expectCallError(await add(co.email, owner, ''), 'NOT_FOUND', 'quiz_not_found');
  });

  it('H2.10 a stranger -> PERMISSION_DENIED / not_owner', async () => {
    expectCallError(await add(freshEmail(), stranger), 'PERMISSION_DENIED', 'not_owner');
    expectCallError(await add(stranger.email, stranger), 'PERMISSION_DENIED', 'not_owner');
    expect(await adminUidsOf(quizId)).toEqual([]);
  });

  it('H2.11 a co-admin -> PERMISSION_DENIED / owner_only', async () => {
    await seedCoAdmins(quizId, owner.uid, [co]);
    expectCallError(await add(stranger.email, co), 'PERMISSION_DENIED', 'owner_only');
    expectCallError(await add(freshEmail(), co), 'PERMISSION_DENIED', 'owner_only');
    expect(await adminUidsOf(quizId)).toEqual([co.uid]);
  });

  it.each([
    ['no @', 'plainaddress.example.test'],
    ['two @', 'a@b@example.test'],
    ['empty local part', '@example.test'],
    ['domain without a dot', 'someone@localhost'],
    ['empty domain', 'someone@'],
    ['space inside', 'some one@example.test'],
    ['space in domain', 'someone@exa mple.test'],
    ['empty', ''],
    ['only spaces', '   '],
    ['255 characters', `${'a'.repeat(242)}@example.test`],
  ])('H2.12 email %s -> validation_failed email_invalid', async (_label, email) => {
    expectFieldError(await add(email), 'email', 'email_invalid');
  });

  it('H2.12 non-string or missing email -> validation_failed email_invalid', async () => {
    for (const email of [123, null, ['a@example.test'], { email: 'a@example.test' }]) {
      expectFieldError(await add(email), 'email', 'email_invalid');
    }
    expectFieldError(await callFn('addQuizAdmin', { quizId }, owner.idToken), 'email', 'email_invalid');
  });

  it('H2.12 invalid emails create no Auth account and write nothing', async () => {
    const n = await auditCount();
    expectFieldError(await add('nobody@nowhere'), 'email', 'email_invalid');
    await expect(adminAuth().getUserByEmail('nobody@nowhere')).rejects.toThrow();
    expect(await adminUidsOf(quizId)).toEqual([]);
    expect(await auditCount()).toBe(n);
  });

  it("H2.13 the owner's own email (any case/spacing) -> validation_failed already_owner", async () => {
    expectFieldError(await add(owner.email), 'email', 'already_owner');
    expectFieldError(await add(`  ${owner.email.toUpperCase()} `), 'email', 'already_owner');
    expect(await adminUidsOf(quizId)).toEqual([]);
    expect(await auditLogs({ action: 'quiz_admin_added' })).toHaveLength(0);
  });

  it('H2.14 already a co-admin (any case) -> validation_failed already_admin; no second entry', async () => {
    expectOk(await add(co.email));
    expectFieldError(await add(co.email), 'email', 'already_admin');
    expectFieldError(await add(` ${co.email.toUpperCase()}`), 'email', 'already_admin');
    expect(await adminUidsOf(quizId)).toEqual([co.uid]);
    expect(await auditLogs({ action: 'quiz_admin_added' })).toHaveLength(1);
  });

  it('H2.14 adding a newly created account twice -> second is already_admin, still one Auth user', async () => {
    const email = freshEmail();
    const r = expectOk(await add(email));
    expectFieldError(await add(email), 'email', 'already_admin');
    expect((await adminAuth().getUserByEmail(email)).uid).toBe(r.uid);
    expect(await adminUidsOf(quizId)).toEqual([r.uid]);
  });

  it('H2.15 co-admins are per quiz: being co-admin of one quiz gives nothing on another', async () => {
    const other = await seedQuiz(adminDb(), stranger.uid, quizQConfig() as any);
    expectOk(await add(co.email));
    expectCallError(await add(freshEmail(), co, other), 'PERMISSION_DENIED', 'not_owner');
    expectCallError(await callFn('updateQuiz', { quizId: other, config: quizQConfig() }, co.idToken), 'PERMISSION_DENIED', 'not_owner');
  });
});

describe('H2 removeQuizAdmin', () => {
  it('H2.16 owner removes a co-admin -> {ok:true}; adminUids and coAdmins cleared; audit quiz_admin_removed', async () => {
    expectOk(await add(co.email));
    expectOk(await add(stranger.email));
    expect(expectOk(await remove(co.uid))).toEqual({ ok: true });
    const quiz = await quizData(quizId);
    expect(quiz.adminUids).toEqual([stranger.uid]);
    expect(quiz.coAdmins[co.uid]).toBeUndefined();
    expect(quiz.coAdmins[stranger.uid]).toBeDefined();
    const logs = await auditLogs({ action: 'quiz_admin_removed' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ quizId, actorUid: owner.uid, before: { uid: co.uid, email: co.email } });
  });

  it('H2.17 removal never deletes the Auth account or admins/{uid}', async () => {
    const email = freshEmail();
    const r = expectOk(await add(email));
    expectOk(await remove(r.uid));
    expect((await adminAuth().getUser(r.uid)).email).toBe(email);
    expect((await adminDb().doc(`admins/${r.uid}`).get()).exists).toBe(true);
    expectOk(await add(co.email));
    expectOk(await remove(co.uid));
    expect((await adminAuth().getUser(co.uid)).email).toBe(co.email);
    expect((await adminDb().doc(`admins/${co.uid}`).get()).exists).toBe(true);
  });

  it('H2.18 no token -> unauthenticated; unknown quiz -> quiz_not_found', async () => {
    await seedCoAdmins(quizId, owner.uid, [co]);
    expectCallError(await remove(co.uid, null), 'UNAUTHENTICATED', 'unauthenticated');
    expectCallError(await remove(co.uid, owner, 'no-such-quiz'), 'NOT_FOUND', 'quiz_not_found');
    expect(await adminUidsOf(quizId)).toEqual([co.uid]);
  });

  it('H2.19 a co-admin cannot remove the owner, another co-admin or themselves -> owner_only', async () => {
    await seedCoAdmins(quizId, owner.uid, [co, stranger]);
    expectCallError(await remove(owner.uid, co), 'PERMISSION_DENIED', 'owner_only');
    expectCallError(await remove(stranger.uid, co), 'PERMISSION_DENIED', 'owner_only');
    expectCallError(await remove(co.uid, co), 'PERMISSION_DENIED', 'owner_only');
    expect(await adminUidsOf(quizId)).toEqual([co.uid, stranger.uid]);
    expect((await quizData(quizId)).ownerUid).toBe(owner.uid);
  });

  it('H2.20 a stranger -> PERMISSION_DENIED / not_owner', async () => {
    await seedCoAdmins(quizId, owner.uid, [co]);
    expectCallError(await remove(co.uid, stranger), 'PERMISSION_DENIED', 'not_owner');
    expect(await adminUidsOf(quizId)).toEqual([co.uid]);
  });

  it('H2.21 a uid that is not a current co-admin -> NOT_FOUND / admin_not_found', async () => {
    await seedCoAdmins(quizId, owner.uid, [co]);
    const n = await auditCount();
    expectCallError(await remove(stranger.uid), 'NOT_FOUND', 'admin_not_found');
    expectCallError(await remove(owner.uid), 'NOT_FOUND', 'admin_not_found');
    expectCallError(await remove('no-such-uid'), 'NOT_FOUND', 'admin_not_found');
    expectOk(await remove(co.uid));
    expectCallError(await remove(co.uid), 'NOT_FOUND', 'admin_not_found'); // already removed
    expect(await auditCount()).toBe(n + 1);
  });

  it('H2.22 the owner can re-add a removed co-admin', async () => {
    expectOk(await add(co.email));
    expectOk(await remove(co.uid));
    expect(expectOk(await add(co.email))).toEqual({ uid: co.uid, email: co.email, created: false, verified: true });
    expect(await adminUidsOf(quizId)).toEqual([co.uid]);
  });
});

describe('H2 end to end: added co-admin gets access, removed co-admin loses it at once', () => {
  it('H2.23 callables: refused before add, allowed while co-admin, refused right after removal', async () => {
    const config = pickConfig(await quizData(quizId));
    const call = (title: string) => callFn('updateQuiz', { quizId, config: { ...config, title } }, co.idToken);
    expectCallError(await call('Before'), 'PERMISSION_DENIED', 'not_owner');
    expectOk(await add(co.email));
    expect(expectOk(await call('During'))).toEqual({ ok: true });
    expect((await quizData(quizId)).title).toBe('During');
    expectOk(await remove(co.uid));
    expectCallError(await call('After'), 'PERMISSION_DENIED', 'not_owner');
    expectCallError(await callFn('gradeQuiz', { quizId }, co.idToken), 'PERMISSION_DENIED', 'not_owner');
    expect((await quizData(quizId)).title).toBe('During');
  });

  it('H2.24 rules (app firestore.rules in the emulator): co-admin reads quiz and subdocs only while a co-admin', async () => {
    await adminDb().doc(`quizzes/${quizId}/questions/q1`).set({ categoryId: 'gk', active: true });
    const paths = [`quizzes/${quizId}`, `quizzes/${quizId}/questions/q1`];
    // baseline: the owner reads (passes before Stage H too)
    for (const p of paths) expect(await restGet(p, owner.idToken)).toBe(200);
    for (const p of paths) expect(await restGet(p, co.idToken)).toBe(403);

    expectOk(await add(co.email));
    for (const p of paths) expect(await restGet(p, co.idToken), p).toBe(200);
    const list = await restListCoAdminQuizzes(co.uid, co.idToken);
    expect(list.status).toBe(200);
    expect(list.ids).toEqual([quizId]);

    expectOk(await remove(co.uid));
    for (const p of paths) expect(await restGet(p, co.idToken), p).toBe(403);
    const after = await restListCoAdminQuizzes(co.uid, co.idToken);
    expect(after.ids).toEqual([]);
  });
});
