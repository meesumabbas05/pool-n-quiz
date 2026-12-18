import { Timestamp } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  adminDb,
  auditLogs,
  callFn,
  expectCallError,
  expectOk,
  newUser,
  resetEmulators,
  sleep,
  type TestUser,
} from '../harness/emulators';
import { pickConfig, uniqueSlug, validConfig } from '../harness/fixtures';

let U1: TestUser;
let U2: TestUser;

beforeEach(async () => {
  await resetEmulators();
  U1 = await newUser('u1');
  U2 = await newUser('u2');
});

async function registerAdmins() {
  expectOk(await callFn('ensureAdmin', { name: 'Ali' }, U1.idToken));
  expectOk(await callFn('ensureAdmin', { name: 'Bilal' }, U2.idToken));
}

async function createQuiz(user: TestUser, config = validConfig()): Promise<string> {
  const res = expectOk(await callFn<{ quizId: string }>('createQuiz', { config }, user.idToken));
  expect(typeof res.quizId).toBe('string');
  return res.quizId;
}

const quizDoc = async (id: string) => (await adminDb().doc(`quizzes/${id}`).get()).data();

describe('B1 ensureAdmin', () => {
  it('B1.1 no token -> UNAUTHENTICATED / unauthenticated', async () => {
    expectCallError(await callFn('ensureAdmin', { name: 'Ali' }), 'UNAUTHENTICATED', 'unauthenticated');
  });

  it('B1.2 first call creates admins/{uid} and logs admin_registered', async () => {
    const res = expectOk(await callFn('ensureAdmin', { name: 'Ali' }, U1.idToken));
    expect(res).toEqual({ uid: U1.uid });
    const doc = (await adminDb().doc(`admins/${U1.uid}`).get()).data();
    expect(doc).toBeDefined();
    expect(doc).toMatchObject({ name: 'Ali', email: U1.email, role: 'creator' });
    expect(doc!.createdAt).toBeInstanceOf(Timestamp);
    const logs = await auditLogs({ action: 'admin_registered' });
    expect(logs).toHaveLength(1);
    expect(logs[0].actorUid).toBe(U1.uid);
    expect(logs[0].at).toBeInstanceOf(Timestamp);
  });

  it('B1.3 second call updates name, keeps createdAt, no second admin_registered', async () => {
    expectOk(await callFn('ensureAdmin', { name: 'Ali' }, U1.idToken));
    const before = (await adminDb().doc(`admins/${U1.uid}`).get()).data()!;
    await sleep(20);
    const res = expectOk(await callFn('ensureAdmin', { name: 'Ali K' }, U1.idToken));
    expect(res).toEqual({ uid: U1.uid });
    const after = (await adminDb().doc(`admins/${U1.uid}`).get()).data()!;
    expect(after.name).toBe('Ali K');
    expect((after.createdAt as Timestamp).isEqual(before.createdAt as Timestamp)).toBe(true);
    expect(await auditLogs({ action: 'admin_registered' })).toHaveLength(1);
  });

  it('B1.4 empty name on first call -> validation_failed name_required', async () => {
    const err = expectCallError(await callFn('ensureAdmin', { name: '' }, U1.idToken), 'INVALID_ARGUMENT', 'validation_failed');
    expect(err.details.errors).toContainEqual({ field: 'name', code: 'name_required' });
    expect((await adminDb().doc(`admins/${U1.uid}`).get()).exists).toBe(false);
  });
});

describe('B2 createQuiz', () => {
  beforeEach(registerAdmins);

  it('B2.1 creates quiz doc, slug reservation and quiz_created audit entry', async () => {
    const config = validConfig(uniqueSlug('b21'));
    const quizId = await createQuiz(U1, config);
    const doc = await quizDoc(quizId);
    expect(doc).toBeDefined();
    expect(pickConfig(doc!)).toEqual(config);
    expect(doc!.ownerUid).toBe(U1.uid);
    expect(doc!.archived).toBe(false);
    expect(doc!.lockedAt).toBeNull();
    expect(doc!.manualState).toEqual({ state: null, until: null, setAt: null });
    expect(doc!.createdAt).toBeInstanceOf(Timestamp);
    expect(doc!.updatedAt).toBeInstanceOf(Timestamp);

    const slug = (await adminDb().doc(`slugs/${config.slug}`).get()).data();
    expect(slug?.quizId).toBe(quizId);

    const logs = await auditLogs({ action: 'quiz_created' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorUid: U1.uid, quizId, action: 'quiz_created' });
  });

  it('B2.2 invalid config -> validation_failed with all errors; nothing written', async () => {
    const config = validConfig(uniqueSlug('b22'));
    config.title = '';
    config.categories[1].count = 3; // 6 + 3 != 10
    const err = expectCallError(await callFn('createQuiz', { config }, U1.idToken), 'INVALID_ARGUMENT', 'validation_failed');
    const codes = (err.details.errors as { field: string; code: string }[]).map((e) => e.code);
    expect(codes).toContain('categories_sum_mismatch');
    expect(codes).toContain('title_required');
    expect(err.details.errors).toContainEqual({ field: 'categories', code: 'categories_sum_mismatch' });
    expect(err.details.errors).toContainEqual({ field: 'title', code: 'title_required' });
    expect((await adminDb().collection('quizzes').get()).size).toBe(0);
    expect((await adminDb().doc(`slugs/${config.slug}`).get()).exists).toBe(false);
  });

  it('B2.3 same slug again (same or other user) -> ALREADY_EXISTS / slug_taken', async () => {
    const slug = uniqueSlug('b23');
    await createQuiz(U1, validConfig(slug));
    expectCallError(await callFn('createQuiz', { config: validConfig(slug) }, U1.idToken), 'ALREADY_EXISTS', 'slug_taken');
    expectCallError(await callFn('createQuiz', { config: validConfig(slug) }, U2.idToken), 'ALREADY_EXISTS', 'slug_taken');
    expect((await adminDb().collection('quizzes').where('slug', '==', slug).get()).size).toBe(1);
  });

  it('B2.4 five parallel creates with the same slug -> exactly one succeeds', async () => {
    const slug = uniqueSlug('b24');
    const results = await Promise.all(
      Array.from({ length: 5 }, (_, i) =>
        callFn('createQuiz', { config: validConfig(slug) }, i % 2 === 0 ? U1.idToken : U2.idToken),
      ),
    );
    const ok = results.filter((r) => r.result !== undefined);
    const failed = results.filter((r) => r.error !== undefined);
    expect(ok).toHaveLength(1);
    expect(failed).toHaveLength(4);
    for (const f of failed) {
      expect(f.error!.status).toBe('ALREADY_EXISTS');
      expect(f.error!.details?.code).toBe('slug_taken');
    }
    const quizzes = await adminDb().collection('quizzes').where('slug', '==', slug).get();
    expect(quizzes.size).toBe(1);
    expect(quizzes.docs[0].id).toBe(ok[0].result.quizId);
    expect((await adminDb().doc(`slugs/${slug}`).get()).data()?.quizId).toBe(ok[0].result.quizId);
  });

  it('B2.5 no token -> unauthenticated', async () => {
    expectCallError(await callFn('createQuiz', { config: validConfig() }), 'UNAUTHENTICATED', 'unauthenticated');
    expect((await adminDb().collection('quizzes').get()).size).toBe(0);
  });
});

describe('B2 updateQuiz', () => {
  let quizId: string;
  let config: ReturnType<typeof validConfig>;

  beforeEach(async () => {
    await registerAdmins();
    config = validConfig(uniqueSlug('upd'));
    quizId = await createQuiz(U1, config);
  });

  const lock = () => adminDb().doc(`quizzes/${quizId}`).update({ lockedAt: Timestamp.now() });

  it('B2.6 owner changes title and durationSec -> stored, updatedAt advanced, quiz_updated logged', async () => {
    const before = (await quizDoc(quizId))!;
    await sleep(20);
    const next = { ...config, title: 'Renamed', durationSec: 900 };
    expect(expectOk(await callFn('updateQuiz', { quizId, config: next }, U1.idToken))).toEqual({ ok: true });
    const after = (await quizDoc(quizId))!;
    expect(after.title).toBe('Renamed');
    expect(after.durationSec).toBe(900);
    expect(pickConfig(after)).toEqual(next);
    expect((after.updatedAt as Timestamp).toMillis()).toBeGreaterThan((before.updatedAt as Timestamp).toMillis());

    const logs = await auditLogs({ action: 'quiz_updated' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorUid: U1.uid, quizId });
    expect(logs[0].before).toMatchObject({ title: 'Test', durationSec: 600 });
    expect(logs[0].after).toMatchObject({ title: 'Renamed', durationSec: 900 });
  });

  it("B2.7 U2 updating U1's quiz -> PERMISSION_DENIED / not_owner", async () => {
    const next = { ...config, title: 'Hijack' };
    expectCallError(await callFn('updateQuiz', { quizId, config: next }, U2.idToken), 'PERMISSION_DENIED', 'not_owner');
    expect((await quizDoc(quizId))!.title).toBe('Test');
  });

  it('B2.7 unknown quizId -> NOT_FOUND / quiz_not_found', async () => {
    expectCallError(
      await callFn('updateQuiz', { quizId: 'no-such-quiz', config }, U1.idToken),
      'NOT_FOUND',
      'quiz_not_found',
    );
  });

  it('B2.8 changing slug -> FAILED_PRECONDITION / slug_immutable', async () => {
    const next = { ...config, slug: uniqueSlug('other') };
    expectCallError(await callFn('updateQuiz', { quizId, config: next }, U1.idToken), 'FAILED_PRECONDITION', 'slug_immutable');
    expect((await quizDoc(quizId))!.slug).toBe(config.slug);
  });

  it('B2.9 locked quiz: changing durationSec -> locked_fields [durationSec], doc unchanged', async () => {
    await lock();
    const before = (await quizDoc(quizId))!;
    const next = { ...config, durationSec: 900 };
    const err = expectCallError(
      await callFn('updateQuiz', { quizId, config: next }, U1.idToken),
      'FAILED_PRECONDITION',
      'locked_fields',
    );
    expect(err.details.fields).toEqual(['durationSec']);
    const after = (await quizDoc(quizId))!;
    expect(after).toEqual(before);
    expect(await auditLogs({ action: 'quiz_updated' })).toHaveLength(0);
  });

  it('B2.9 locked quiz: changing categories + marks -> fields contain both', async () => {
    await lock();
    const before = (await quizDoc(quizId))!;
    const next = {
      ...config,
      categories: [
        { id: 'a', name: 'Fiqh', count: 5 },
        { id: 'b', name: 'Seerah', count: 5 },
      ],
      marksPerQuestion: 2,
    };
    const err = expectCallError(
      await callFn('updateQuiz', { quizId, config: next }, U1.idToken),
      'FAILED_PRECONDITION',
      'locked_fields',
    );
    expect([...err.details.fields].sort()).toEqual(['categories', 'marksPerQuestion']);
    expect(await quizDoc(quizId)).toEqual(before);
  });

  it('B2.10 locked quiz: negative marking change is allowed and stored', async () => {
    await lock();
    const next = { ...config, negativeMarking: { enabled: false, penalty: 0.5 } };
    expect(expectOk(await callFn('updateQuiz', { quizId, config: next }, U1.idToken))).toEqual({ ok: true });
    expect((await quizDoc(quizId))!.negativeMarking).toEqual({ enabled: false, penalty: 0.5 });

    const next2 = { ...next, negativeMarking: { enabled: true, penalty: 1 } };
    expectOk(await callFn('updateQuiz', { quizId, config: next2 }, U1.idToken));
    expect((await quizDoc(quizId))!.negativeMarking).toEqual({ enabled: true, penalty: 1 });
  });

  it('B2.10 locked quiz: title change is allowed', async () => {
    await lock();
    const next = { ...config, title: 'New title' };
    expect(expectOk(await callFn('updateQuiz', { quizId, config: next }, U1.idToken))).toEqual({ ok: true });
    expect((await quizDoc(quizId))!.title).toBe('New title');
  });

  it('B2.11 invalid config on update -> validation_failed', async () => {
    const next = { ...config, title: '' };
    const err = expectCallError(
      await callFn('updateQuiz', { quizId, config: next }, U1.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    expect(err.details.errors).toContainEqual({ field: 'title', code: 'title_required' });
    expect((await quizDoc(quizId))!.title).toBe('Test');
  });
});

describe('B2 duplicateQuiz', () => {
  let quizId: string;
  let config: ReturnType<typeof validConfig>;
  const questions: Record<string, Record<string, unknown>> = {
    q1: { categoryId: 'a', active: true, text: { en: 'Q one' }, options: { en: ['x', 'y', 'z'] }, correctIndex: 0 },
    q2: { categoryId: 'a', active: false, text: { en: 'Q two' }, options: { en: ['x', 'y'] }, correctIndex: 1 },
    q3: { categoryId: 'b', active: true, text: { ur: 'سوال' }, options: { ur: ['ا', 'ب'] }, correctIndex: 1 },
  };

  beforeEach(async () => {
    await registerAdmins();
    config = validConfig(uniqueSlug('dup'));
    quizId = await createQuiz(U1, config);
    const db = adminDb();
    for (const [id, q] of Object.entries(questions)) await db.doc(`quizzes/${quizId}/questions/${id}`).set(q);
    await db.doc(`quizzes/${quizId}/windows/w1`).set({ startAt: 1000, endAt: 2000 });
    await db.doc(`quizzes/${quizId}/attempts/a1`).set({ status: 'submitted', candidateKey: 'k' });
    await db.doc(`quizzes/${quizId}`).update({ manualState: { state: 'open', until: null, setAt: 1234 } });
  });

  it('B2.12 duplicate copies config and questions only', async () => {
    const newSlug = uniqueSlug('dup-new');
    const res = expectOk(await callFn<{ quizId: string }>('duplicateQuiz', { quizId, slug: newSlug }, U1.idToken));
    expect(typeof res.quizId).toBe('string');
    expect(res.quizId).not.toBe(quizId);

    const doc = (await quizDoc(res.quizId))!;
    expect(pickConfig(doc)).toEqual({ ...config, slug: newSlug, title: 'Test (copy)' });
    expect(doc.archived).toBe(false);
    expect(doc.lockedAt).toBeNull();
    expect(doc.ownerUid).toBe(U1.uid);
    expect(doc.manualState).toEqual({ state: null, until: null, setAt: null });
    expect(doc.createdAt).toBeInstanceOf(Timestamp);
    expect(doc.updatedAt).toBeInstanceOf(Timestamp);
    expect((await adminDb().doc(`slugs/${newSlug}`).get()).data()?.quizId).toBe(res.quizId);

    const qs = await adminDb().collection(`quizzes/${res.quizId}/questions`).get();
    expect(qs.size).toBe(3);
    const copied = Object.fromEntries(qs.docs.map((d) => [d.id, d.data()]));
    expect(copied).toEqual(questions);
    expect((await adminDb().collection(`quizzes/${res.quizId}/windows`).get()).size).toBe(0);
    expect((await adminDb().collection(`quizzes/${res.quizId}/attempts`).get()).size).toBe(0);

    // original untouched
    expect((await adminDb().collection(`quizzes/${quizId}/questions`).get()).size).toBe(3);
    expect((await quizDoc(quizId))!.slug).toBe(config.slug);
  });

  it('B2.13 explicit title is used', async () => {
    const res = expectOk(
      await callFn<{ quizId: string }>('duplicateQuiz', { quizId, slug: uniqueSlug('dup-t'), title: 'Round 2' }, U1.idToken),
    );
    expect((await quizDoc(res.quizId))!.title).toBe('Round 2');
  });

  it('B2.14 duplicate of a locked quiz is unlocked', async () => {
    await adminDb().doc(`quizzes/${quizId}`).update({ lockedAt: Timestamp.now() });
    const res = expectOk(await callFn<{ quizId: string }>('duplicateQuiz', { quizId, slug: uniqueSlug('dup-l') }, U1.idToken));
    expect((await quizDoc(res.quizId))!.lockedAt).toBeNull();
  });

  it('B2.15 taken slug -> ALREADY_EXISTS / slug_taken', async () => {
    expectCallError(await callFn('duplicateQuiz', { quizId, slug: config.slug }, U1.idToken), 'ALREADY_EXISTS', 'slug_taken');
    const otherSlug = uniqueSlug('taken');
    await createQuiz(U2, validConfig(otherSlug));
    expectCallError(await callFn('duplicateQuiz', { quizId, slug: otherSlug }, U1.idToken), 'ALREADY_EXISTS', 'slug_taken');
    expect((await adminDb().collection('quizzes').get()).size).toBe(2);
  });

  it('B2.15 non-owner -> PERMISSION_DENIED / not_owner', async () => {
    const slug = uniqueSlug('steal');
    expectCallError(await callFn('duplicateQuiz', { quizId, slug }, U2.idToken), 'PERMISSION_DENIED', 'not_owner');
    expect((await adminDb().doc(`slugs/${slug}`).get()).exists).toBe(false);
  });

  it('B2.16 quiz_duplicated audit entry with after.fromQuizId', async () => {
    expectOk(await callFn('duplicateQuiz', { quizId, slug: uniqueSlug('dup-a') }, U1.idToken));
    const logs = await auditLogs({ action: 'quiz_duplicated' });
    expect(logs).toHaveLength(1);
    expect(logs[0].actorUid).toBe(U1.uid);
    expect(logs[0].after).toMatchObject({ fromQuizId: quizId });
  });
});

describe('B2 archiveQuiz', () => {
  let quizId: string;

  beforeEach(async () => {
    await registerAdmins();
    quizId = await createQuiz(U1, validConfig(uniqueSlug('arc')));
  });

  it('B2.17 archive true -> archived, quiz_archived; false -> quiz_unarchived', async () => {
    expect(expectOk(await callFn('archiveQuiz', { quizId, archived: true }, U1.idToken))).toEqual({ ok: true });
    expect((await quizDoc(quizId))!.archived).toBe(true);
    const a = await auditLogs({ action: 'quiz_archived' });
    expect(a).toHaveLength(1);
    expect(a[0]).toMatchObject({ actorUid: U1.uid, quizId });

    expect(expectOk(await callFn('archiveQuiz', { quizId, archived: false }, U1.idToken))).toEqual({ ok: true });
    expect((await quizDoc(quizId))!.archived).toBe(false);
    const u = await auditLogs({ action: 'quiz_unarchived' });
    expect(u).toHaveLength(1);
    expect(u[0]).toMatchObject({ actorUid: U1.uid, quizId });
  });

  it('B2.17 non-owner -> PERMISSION_DENIED / not_owner', async () => {
    expectCallError(await callFn('archiveQuiz', { quizId, archived: true }, U2.idToken), 'PERMISSION_DENIED', 'not_owner');
    expect((await quizDoc(quizId))!.archived).toBe(false);
  });
});
