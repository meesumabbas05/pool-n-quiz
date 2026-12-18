import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { adminDb, expectCallError, expectOk } from '../harness/emulators';
import { attemptsCol, cand, errorCodes, freshQuizQ, identity, start, startOk, tok } from './helpers';

// Added after the Stage D review (contract commit 560f724).
describe('D8 review fixes', () => {
  it('D8.1 malformed attempt ids are bad_token, never internal (R-D-L2)', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    for (const attemptId of ['..a', '__x__.y', '.', 'a.', `${q.quizId}.__z__`]) {
      expectCallError(await cand('getCurrentQuestion', { attemptId, attemptToken: r.attemptToken }), 'PERMISSION_DENIED', 'bad_token');
      expectCallError(await cand('saveAnswer', { attemptId, attemptToken: r.attemptToken, questionIndex: 0, selectedIndex: 0 }), 'PERMISSION_DENIED', 'bad_token');
    }
  });

  it('D8.2 a rejected pending attempt counts toward the limit: pending_rejected (R-D-L3)', async () => {
    const q = await freshQuizQ({ overrides: { rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' } } });
    const first = identity();
    await startOk(q.slug, first);
    const second = identity({ phone: first.phone, name: 'Other' });
    const p = expectOk(await start(q.slug, second));
    expect(p.status).toBe('pending');
    // Simulate Stage F's reject (decidePending) directly.
    await attemptsCol(q.quizId).doc(p.attemptId).update({
      status: 'void', voidReason: 'rejected', rejectedPending: true, decidedAt: Timestamp.now(),
    });
    const again = await start(q.slug, second);
    expectCallError(again, 'FAILED_PRECONDITION', 'pending_rejected');
    // §D9: the candidate's own page can tell a rejected pending attempt from other void ones
    const cur = expectOk(await cand('getCurrentQuestion', { attemptId: p.attemptId, attemptToken: p.attemptToken }));
    expect(cur).toMatchObject({ status: 'void', rejectedPending: true });
    // An extra attempt lets them through (to pending again under the approval rule, or started).
    const key = (await attemptsCol(q.quizId).doc(p.attemptId).get()).data()!.candidateKey;
    await adminDb().doc(`quizzes/${q.quizId}/candidates/${key}`).set({ extraAttemptsGranted: FieldValue.increment(1) }, { merge: true });
    const third = expectOk(await start(q.slug, second));
    expect(['pending', 'started']).toContain(third.status);
  });

  it('D8.3 an admin void (not a rejected pending) still does not count', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r = await startOk(q.slug, id);
    await attemptsCol(q.quizId).doc(r.attemptId).update({ status: 'void', voidReason: 'stuck device' });
    expect(expectOk(await cand('getCurrentQuestion', tok(r)))).toMatchObject({ status: 'void', rejectedPending: false });
    const again = await startOk(q.slug, id);
    expect(again.status).toBe('started');
    expect(errorCodes(await cand('getCurrentQuestion', tok(again)))).toEqual([]);
  });
});
