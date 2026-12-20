/**
 * Stage H1 + H2 (other callables): co-admin access to every quiz-scoped admin callable,
 * archiveQuiz owner-only, audit actor, and createQuiz/updateQuiz/duplicateQuiz data rules.
 * Co-admins are seeded directly (H1 data shape) so these tests do not depend on addQuizAdmin.
 */
import { describe, expect, it } from 'vitest';
import {
  adminDb,
  auditLogs,
  callFn,
  expectCallError,
  expectOk,
  newUser,
  resetEmulators,
  type TestUser,
} from '../../harness/emulators';
import { pickConfig, uniqueSlug, validConfig } from '../../harness/fixtures';
import { attemptDoc, newOwner } from '../../stage-d/helpers';
import { ROWS, pendingAttempt } from '../rows';
import { anonymousUser, adminUidsOf, auditBy, freshCast, quizData, seedCoAdmins, unseedCoAdmin, verify } from '../helpers';


describe('H2 every quiz-scoped admin callable accepts the owner or a co-admin', () => {
  it.each(ROWS.map((r) => [r.fn, r] as const))(
    'H2.30 %s: owner ok; co-admin ok (audit actor = co-admin); stranger not_owner; removed co-admin not_owner',
    async (_fn, row) => {
      const { owner, co, stranger, q } = await freshCast();

      // baseline: the owner still can (passes before Stage H too)
      expectOk(await callFn(row.fn, await row.data(q), owner.idToken));

      // co-admin
      const res = await callFn(row.fn, await row.data(q), co.idToken);
      expectOk(res);
      if (row.action) {
        const filter = row.fn === 'duplicateQuiz' ? { action: row.action } : { action: row.action, quizId: q.quizId };
        const mine = await auditBy(co.uid, filter);
        expect(mine.length, `${row.action} entry with actorUid = co-admin`).toBeGreaterThanOrEqual(1);
      }
      // nothing the co-admin did is attributed to the owner beyond the owner's own call
      if (row.action && row.fn !== 'duplicateQuiz') {
        expect(await auditBy(owner.uid, { action: row.action, quizId: q.quizId })).toHaveLength(1);
      }

      // stranger
      expectCallError(await callFn(row.fn, await row.data(q), stranger.idToken), 'PERMISSION_DENIED', 'not_owner');

      // removed co-admin: refused at once
      await unseedCoAdmin(q.quizId, co.uid);
      expectCallError(await callFn(row.fn, await row.data(q), co.idToken), 'PERMISSION_DENIED', 'not_owner');

      // unauthenticated unchanged
      expectCallError(await callFn(row.fn, await row.data(q)), 'UNAUTHENTICATED', 'unauthenticated');
    },
  );

  it('H2.31 decidePending by a co-admin records the co-admin as decidedBy', async () => {
    const { co, q } = await freshCast();
    const attemptId = await pendingAttempt(q);
    expectOk(await callFn('decidePending', { quizId: q.quizId, attemptId, decision: 'approve' }, co.idToken));
    expect((await attemptDoc(q.quizId, attemptId)).decidedBy).toBe(co.uid);
  });

  it('H2.32 a co-admin of quiz A gets not_owner on quiz B', async () => {
    const { co, stranger, q } = await freshCast();
    const { setupQuiz } = await import('../../stage-d/helpers');
    const other = await setupQuiz(stranger);
    expectCallError(await callFn('gradeQuiz', { quizId: other.quizId }, co.idToken), 'PERMISSION_DENIED', 'not_owner');
    expectCallError(
      await callFn('setManualState', { quizId: other.quizId, state: 'closed' }, co.idToken),
      'PERMISSION_DENIED',
      'not_owner',
    );
    expectOk(await callFn('gradeQuiz', { quizId: q.quizId }, co.idToken));
  });

  it('H2.33 a co-admin of a quiz with several co-admins succeeds; an entry in coAdmins alone (not in adminUids) is not enough', async () => {
    const { owner, co, stranger, q } = await freshCast({ coAdminSeeded: false });
    const extra = await verify(await newOwner('extra'));
    await seedCoAdmins(q.quizId, owner.uid, [extra, co]);
    expectOk(await callFn('gradeQuiz', { quizId: q.quizId }, co.idToken));
    expectOk(await callFn('gradeQuiz', { quizId: q.quizId }, extra.idToken));
    // access is decided by adminUids
    await adminDb()
      .doc(`quizzes/${q.quizId}`)
      .update({ [`coAdmins.${stranger.uid}`]: { email: stranger.email, addedAt: new Date(), addedBy: owner.uid } });
    expectCallError(await callFn('gradeQuiz', { quizId: q.quizId }, stranger.idToken), 'PERMISSION_DENIED', 'not_owner');
  });

  it('H2.34 unknown quizId for a signed-in user -> quiz_not_found (unchanged)', async () => {
    const { co } = await freshCast();
    expectCallError(await callFn('gradeQuiz', { quizId: 'no-such-quiz' }, co.idToken), 'NOT_FOUND', 'quiz_not_found');
  });
});

describe('H2 archiveQuiz stays owner only', () => {
  it('H2.35 co-admin -> owner_only (archive and unarchive); stranger -> not_owner; owner ok', async () => {
    const { owner, co, stranger, q } = await freshCast();
    expectCallError(await callFn('archiveQuiz', { quizId: q.quizId, archived: true }, co.idToken), 'PERMISSION_DENIED', 'owner_only');
    expect((await quizData(q.quizId)).archived).toBe(false);
    expectCallError(
      await callFn('archiveQuiz', { quizId: q.quizId, archived: true }, stranger.idToken),
      'PERMISSION_DENIED',
      'not_owner',
    );
    expectOk(await callFn('archiveQuiz', { quizId: q.quizId, archived: true }, owner.idToken));
    expectCallError(await callFn('archiveQuiz', { quizId: q.quizId, archived: false }, co.idToken), 'PERMISSION_DENIED', 'owner_only');
    expect((await quizData(q.quizId)).archived).toBe(true);
    expectOk(await callFn('archiveQuiz', { quizId: q.quizId, archived: false }, owner.idToken));
    expect(await auditBy(co.uid, { quizId: q.quizId, action: 'quiz_archived' })).toHaveLength(0);
  });

  it('H2.36 removed co-admin -> archiveQuiz not_owner', async () => {
    const { co, q } = await freshCast();
    await unseedCoAdmin(q.quizId, co.uid);
    expectCallError(await callFn('archiveQuiz', { quizId: q.quizId, archived: true }, co.idToken), 'PERMISSION_DENIED', 'not_owner');
  });
});

describe('H1 owner of a quiz without co-admin fields (legacy) is unaffected', () => {
  it.each(ROWS.map((r) => [r.fn, r] as const))('H1.10 legacy quiz: owner ok, stranger not_owner for %s', async (_fn, row) => {
    const { owner, stranger, q } = await freshCast({ coAdminSeeded: false });
    const d = await quizData(q.quizId);
    expect(d.adminUids).toBeUndefined();
    expectOk(await callFn(row.fn, await row.data(q), owner.idToken));
    expectCallError(await callFn(row.fn, await row.data(q), stranger.idToken), 'PERMISSION_DENIED', 'not_owner');
  });

  it('H1.11 legacy quiz: owner archives and unarchives', async () => {
    const { owner, q } = await freshCast({ coAdminSeeded: false });
    expectOk(await callFn('archiveQuiz', { quizId: q.quizId, archived: true }, owner.idToken));
    expectOk(await callFn('archiveQuiz', { quizId: q.quizId, archived: false }, owner.idToken));
  });
});

describe('H1 createQuiz / updateQuiz / duplicateQuiz data', () => {
  const smuggle = (uid: string, email: string) => ({
    ownerUid: uid,
    adminUids: [uid],
    coAdmins: { [uid]: { email, addedAt: Date.now(), addedBy: uid } },
    ownerEmail: 'evil@example.test',
  });

  it('H1.1 createQuiz stores ownerEmail (token email), adminUids: [] and coAdmins: {}', async () => {
    await resetEmulators();
    const u = await newOwner('creator');
    const { quizId } = expectOk(await callFn<{ quizId: string }>('createQuiz', { config: validConfig(uniqueSlug('h11')) }, u.idToken));
    const d = await quizData(quizId);
    expect(d.ownerUid).toBe(u.uid);
    expect(d.ownerEmail).toBe(u.email);
    expect(d.adminUids).toEqual([]);
    expect(d.coAdmins).toEqual({});
  });

  it("H1.2 createQuiz by a user with no email -> ownerEmail ''", async () => {
    await resetEmulators();
    const anon = await anonymousUser();
    const { quizId } = expectOk(
      await callFn<{ quizId: string }>('createQuiz', { config: validConfig(uniqueSlug('h12')) }, anon.idToken),
    );
    const d = await quizData(quizId);
    expect(d.ownerUid).toBe(anon.uid);
    expect(d.ownerEmail).toBe('');
    expect(d.adminUids).toEqual([]);
    expect(d.coAdmins).toEqual({});
  });

  it('H1.3 createQuiz ignores smuggled ownerUid, adminUids, coAdmins, ownerEmail (in config and top level)', async () => {
    await resetEmulators();
    const u = await newOwner('creator');
    const evil = await newUser('evil');
    const bad = smuggle(evil.uid, evil.email);
    const { quizId } = expectOk(
      await callFn<{ quizId: string }>('createQuiz', { config: { ...validConfig(uniqueSlug('h13')), ...bad }, ...bad }, u.idToken),
    );
    const d = await quizData(quizId);
    expect(d.ownerUid).toBe(u.uid);
    expect(d.ownerEmail).toBe(u.email);
    expect(d.adminUids).toEqual([]);
    expect(d.coAdmins).toEqual({});
  });

  it('H1.4 updateQuiz (owner and co-admin) ignores smuggled ownerUid, adminUids, coAdmins', async () => {
    const { owner, co, stranger, q } = await freshCast();
    const before = await quizData(q.quizId);
    for (const [who, title] of [
      [owner, 'By owner'],
      [co, 'By co-admin'],
    ] as [TestUser, string][]) {
      const bad = smuggle(who === co ? co.uid : stranger.uid, stranger.email);
      expectOk(
        await callFn('updateQuiz', { quizId: q.quizId, config: { ...pickConfig(before), title, ...bad }, ...bad }, who.idToken),
      );
      const d = await quizData(q.quizId);
      expect(d.title).toBe(title);
      expect(d.ownerUid).toBe(owner.uid);
      expect(d.adminUids).toEqual([co.uid]);
      expect(Object.keys(d.coAdmins)).toEqual([co.uid]);
      expect(d.coAdmins[co.uid].email).toBe(before.coAdmins[co.uid].email);
      expect(d.ownerEmail ?? null).toBe(before.ownerEmail ?? null);
    }
  });

  it('H1.5 updateQuiz on a legacy quiz with smuggled adminUids does not add them', async () => {
    const { owner, stranger, q } = await freshCast({ coAdminSeeded: false });
    const bad = smuggle(stranger.uid, stranger.email);
    expectOk(
      await callFn('updateQuiz', { quizId: q.quizId, config: { ...pickConfig(await quizData(q.quizId)), ...bad }, ...bad }, owner.idToken),
    );
    const d = await quizData(q.quizId);
    expect(d.ownerUid).toBe(owner.uid);
    expect(d.adminUids ?? []).toEqual([]);
    expect(d.coAdmins ?? {}).toEqual({});
    expectCallError(await callFn('gradeQuiz', { quizId: q.quizId }, stranger.idToken), 'PERMISSION_DENIED', 'not_owner');
  });

  it('H1.6 duplicateQuiz by a co-admin -> copy owned by the co-admin with no co-admins; original unchanged', async () => {
    const { owner, co, q } = await freshCast();
    const before = await quizData(q.quizId);
    const { quizId: copyId } = expectOk(
      await callFn<{ quizId: string }>(
        'duplicateQuiz',
        { quizId: q.quizId, slug: uniqueSlug('h16'), adminUids: [owner.uid], ownerUid: owner.uid },
        co.idToken,
      ),
    );
    const copy = await quizData(copyId);
    expect(copy.ownerUid).toBe(co.uid);
    expect(copy.adminUids ?? []).toEqual([]);
    expect(copy.coAdmins ?? {}).toEqual({});
    // the original owner has no access to the copy
    expectCallError(await callFn('gradeQuiz', { quizId: copyId }, owner.idToken), 'PERMISSION_DENIED', 'not_owner');
    expectOk(await callFn('gradeQuiz', { quizId: copyId }, co.idToken));
    // the co-admin can archive their own copy
    expectOk(await callFn('archiveQuiz', { quizId: copyId, archived: true }, co.idToken));

    const after = await quizData(q.quizId);
    expect(after.ownerUid).toBe(owner.uid);
    expect(after.adminUids).toEqual(before.adminUids);
    const logs = await auditLogs({ action: 'quiz_duplicated' });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.actorUid).toBe(co.uid);
  });

  it('H1.7 duplicateQuiz by the owner of a quiz with co-admins -> copy has no co-admins', async () => {
    const { owner, co, q } = await freshCast();
    const { quizId: copyId } = expectOk(
      await callFn<{ quizId: string }>('duplicateQuiz', { quizId: q.quizId, slug: uniqueSlug('h17') }, owner.idToken),
    );
    const copy = await quizData(copyId);
    expect(copy.ownerUid).toBe(owner.uid);
    expect(copy.adminUids ?? []).toEqual([]);
    expect(copy.coAdmins ?? {}).toEqual({});
    expectCallError(await callFn('gradeQuiz', { quizId: copyId }, co.idToken), 'PERMISSION_DENIED', 'not_owner');
    expect(await adminUidsOf(q.quizId)).toEqual([co.uid]);
  });
});
