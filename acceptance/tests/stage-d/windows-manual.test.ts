import { Timestamp } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, auditLogs, callFn, expectCallError, expectOk, type TestUser } from '../harness/emulators';
import { seedQuiz } from '../harness/fixtures';
import { newOwner, quizQConfig, toMs } from './helpers';
import { resetEmulators } from '../harness/emulators';

let U1: TestUser;
let U2: TestUser;
let quizId: string;

beforeEach(async () => {
  await resetEmulators();
  U1 = await newOwner('u1');
  U2 = await newOwner('u2');
  quizId = await seedQuiz(adminDb(), U1.uid, quizQConfig() as any);
});

const windowDoc = async (id: string) => (await adminDb().doc(`quizzes/${quizId}/windows/${id}`).get()).data();
const quizDoc = async () => (await adminDb().doc(`quizzes/${quizId}`).get()).data()!;

describe('D1 windows and manual state', () => {
  it('D1.1 saveWindow creates/overwrites windows/{id} with Timestamps; invalid range and non-owner refused', async () => {
    const startAt = Date.UTC(2027, 0, 10, 9, 0, 0);
    const endAt = startAt + 3 * 3_600_000;
    const r = expectOk(
      await callFn<{ windowId: string }>('saveWindow', { quizId, window: { label: 'Hall A', startAt, endAt } }, U1.idToken),
    );
    expect(typeof r.windowId).toBe('string');
    expect(r.windowId.length).toBeGreaterThan(0);
    const d = await windowDoc(r.windowId);
    expect(d).toBeDefined();
    expect(d!.label).toBe('Hall A');
    expect(d!.startAt).toBeInstanceOf(Timestamp);
    expect(d!.endAt).toBeInstanceOf(Timestamp);
    expect((d!.startAt as Timestamp).toMillis()).toBe(startAt);
    expect((d!.endAt as Timestamp).toMillis()).toBe(endAt);
    expect(await auditLogs({ action: 'window_saved' })).toHaveLength(1);
    const log = (await auditLogs({ action: 'window_saved' }))[0]!;
    expect(log.quizId).toBe(quizId);
    expect(log.actorUid).toBe(U1.uid);

    // Overwrite by id; no label -> null.
    const r2 = expectOk(
      await callFn<{ windowId: string }>(
        'saveWindow',
        { quizId, window: { id: r.windowId, startAt: startAt + 1000, endAt: endAt + 1000 } },
        U1.idToken,
      ),
    );
    expect(r2.windowId).toBe(r.windowId);
    const d2 = await windowDoc(r.windowId);
    expect(d2!.label).toBeNull();
    expect((d2!.startAt as Timestamp).toMillis()).toBe(startAt + 1000);
    expect((await adminDb().collection(`quizzes/${quizId}/windows`).get()).size).toBe(1);

    // endAt <= startAt
    for (const bad of [startAt, startAt - 1]) {
      const e = expectCallError(
        await callFn('saveWindow', { quizId, window: { label: 'x', startAt, endAt: bad } }, U1.idToken),
        'INVALID_ARGUMENT',
        'validation_failed',
      );
      expect(e.details.errors).toContainEqual({ field: 'window', code: 'window_invalid' });
    }
    expect((await adminDb().collection(`quizzes/${quizId}/windows`).get()).size).toBe(1);

    // non-owner / signed-out
    expectCallError(
      await callFn('saveWindow', { quizId, window: { startAt, endAt } }, U2.idToken),
      'PERMISSION_DENIED',
      'not_owner',
    );
    expectCallError(await callFn('saveWindow', { quizId, window: { startAt, endAt } }), 'UNAUTHENTICATED', 'unauthenticated');
    expect((await adminDb().collection(`quizzes/${quizId}/windows`).get()).size).toBe(1);
  });

  it('D1.2 setManualState open/closed/null, closeAfterHours validation, audit actions', async () => {
    const t0 = Date.now();
    const r = expectOk(
      await callFn<{ manualState: any }>('setManualState', { quizId, state: 'open', closeAfterHours: 2 }, U1.idToken),
    );
    const t1 = Date.now();
    expect(r.manualState.state).toBe('open');
    expect(typeof r.manualState.setAt).toBe('number'); // numbers out of callables are epoch ms (B0)
    expect(r.manualState.setAt).toBeGreaterThanOrEqual(t0 - 2000);
    expect(r.manualState.setAt).toBeLessThanOrEqual(t1 + 2000);
    expect(r.manualState.until).toBe(r.manualState.setAt + 7_200_000);
    let stored = (await quizDoc()).manualState;
    expect(stored.state).toBe('open');
    expect(toMs(stored.setAt)).toBe(r.manualState.setAt);
    expect(toMs(stored.until)).toBe(r.manualState.setAt + 7_200_000);

    // open without closeAfterHours -> until null
    const r0 = expectOk(await callFn<{ manualState: any }>('setManualState', { quizId, state: 'open' }, U1.idToken));
    expect(r0.manualState.state).toBe('open');
    expect(r0.manualState.until).toBeNull();
    expect(toMs((await quizDoc()).manualState.until)).toBeNull();

    const rc = expectOk(await callFn<{ manualState: any }>('setManualState', { quizId, state: 'closed' }, U1.idToken));
    expect(rc.manualState.state).toBe('closed');
    expect(rc.manualState.until).toBeNull();
    expect(typeof rc.manualState.setAt).toBe('number');
    stored = (await quizDoc()).manualState;
    expect(stored.state).toBe('closed');
    expect(stored.until).toBeNull();
    expect(toMs(stored.setAt)).toBe(rc.manualState.setAt);

    const rn = expectOk(await callFn<{ manualState: any }>('setManualState', { quizId, state: null }, U1.idToken));
    expect(rn.manualState).toEqual({ state: null, until: null, setAt: null });
    expect((await quizDoc()).manualState).toEqual({ state: null, until: null, setAt: null });

    for (const bad of [0, -1, 'x']) {
      const e = expectCallError(
        await callFn('setManualState', { quizId, state: 'open', closeAfterHours: bad }, U1.idToken),
        'INVALID_ARGUMENT',
        'validation_failed',
      );
      expect(e.details.errors).toContainEqual({ field: 'closeAfterHours', code: 'close_after_invalid' });
    }
    expect((await quizDoc()).manualState).toEqual({ state: null, until: null, setAt: null });

    expectCallError(
      await callFn('setManualState', { quizId, state: 'open' }, U2.idToken),
      'PERMISSION_DENIED',
      'not_owner',
    );

    expect(await auditLogs({ action: 'quiz_opened' })).toHaveLength(2);
    expect(await auditLogs({ action: 'quiz_closed' })).toHaveLength(1);
    expect(await auditLogs({ action: 'manual_cleared' })).toHaveLength(1);
    for (const l of await auditLogs({ quizId })) expect(l.actorUid).toBe(U1.uid);
  });

  it('D1.3 deleteWindow removes the doc and logs window_deleted', async () => {
    const startAt = Date.now() + 86_400_000;
    const { windowId } = expectOk(
      await callFn<{ windowId: string }>('saveWindow', { quizId, window: { startAt, endAt: startAt + 1000 } }, U1.idToken),
    );
    expectCallError(await callFn('deleteWindow', { quizId, windowId }, U2.idToken), 'PERMISSION_DENIED', 'not_owner');
    expect(await windowDoc(windowId)).toBeDefined();
    expect(expectOk(await callFn('deleteWindow', { quizId, windowId }, U1.idToken))).toEqual({ ok: true });
    expect(await windowDoc(windowId)).toBeUndefined();
    const logs = await auditLogs({ action: 'window_deleted' });
    expect(logs).toHaveLength(1);
    expect(logs[0]!.quizId).toBe(quizId);
  });
});
