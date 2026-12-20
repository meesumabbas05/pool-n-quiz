import { describe, expect, it } from 'vitest';
import { expectCallError, expectOk } from '../harness/emulators';
import { loadExpireOverdueAttempts } from './expire-helper';
import {
  attemptDoc,
  cand,
  DOB,
  SID,
  freshQuizQ,
  identity,
  setDeadline,
  setupQuiz,
  start,
  startOk,
  tok,
  toMs,
} from './helpers';

describe('D6 time-outs', () => {
  it('D6.1 expireOverdueAttempts(now) times out only overdue in_progress attempts', async () => {
    const { fn, from } = await loadExpireOverdueAttempts();
    console.info(`D6.1 using expireOverdueAttempts from ${from}`);
    const q = await freshQuizQ();
    const now = Date.now();
    const over = await startOk(q.slug, identity()); // deadline now - 60 s
    const grace = await startOk(q.slug, identity()); // deadline now - 5 s (inside the 10 s grace)
    const live = await startOk(q.slug, identity()); // untouched
    const done = await startOk(q.slug, identity()); // submitted, deadline moved to the past
    expect(expectOk(await cand('submitAttempt', tok(done)))).toEqual({ status: 'submitted', submissionId: SID });
    await setDeadline(q.quizId, over.attemptId, now - 60_000);
    await setDeadline(q.quizId, grace.attemptId, now - 5_000);
    await setDeadline(q.quizId, done.attemptId, now - 60_000);
    const doneBefore = await attemptDoc(q.quizId, done.attemptId);

    // a pending attempt (approval mode, second name on one phone)
    const ap = await setupQuiz(q.owner, {
      overrides: { rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' } },
    });
    const phone = '0345 9998877';
    await startOk(ap.slug, { name: 'First', fatherName: 'Father', phone, dob: DOB });
    const pend = expectOk(await start(ap.slug, { name: 'Second', fatherName: 'Father', phone, dob: DOB }));
    expect(pend.status).toBe('pending');

    // `now` is honoured: two minutes ago nothing was overdue.
    expect(await fn(now - 120_000)).toBe(0); // returns how many it expired
    expect((await attemptDoc(q.quizId, over.attemptId)).status).toBe('in_progress');

    expect(await fn(Date.now())).toBe(1);
    const o = await attemptDoc(q.quizId, over.attemptId);
    expect(o.status).toBe('timed_out');
    expect(toMs(o.submittedAt)).toBe(toMs(o.deadlineAt));
    expect(toMs(o.submittedAt)).toBe(now - 60_000);
    expect(o.timeTakenSec).toBe(60);

    expect((await attemptDoc(q.quizId, grace.attemptId)).status).toBe('in_progress');
    expect((await attemptDoc(q.quizId, live.attemptId)).status).toBe('in_progress');
    const d = await attemptDoc(q.quizId, done.attemptId);
    expect(d.status).toBe('submitted');
    expect(toMs(d.submittedAt)).toBe(toMs(doneBefore.submittedAt));
    expect(d.timeTakenSec).toBe(doneBefore.timeTakenSec);
    const p = await attemptDoc(ap.quizId, pend.attemptId);
    expect(p.status).toBe('pending');
    expect(p.submittedAt ?? null).toBeNull();
  });

  it('D6.2 getCurrentQuestion on an overdue attempt -> { status: timed_out } (lazy expiry)', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r = await startOk(q.slug, id);
    const deadline = Date.now() - 11_000;
    await setDeadline(q.quizId, r.attemptId, deadline);
    const g = expectOk(await cand('getCurrentQuestion', tok(r)));
    expect(g.status).toBe('timed_out');
    expect(g.question).toBeUndefined();
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.status).toBe('timed_out');
    expect(toMs(att.submittedAt)).toBe(deadline);
    expect(att.timeTakenSec).toBe(60);
    expect(expectOk(await cand('submitAttempt', tok(r)))).toEqual({ status: 'timed_out', submissionId: SID });

    // An expired in_progress attempt does not block the identity as "in progress elsewhere":
    // it is timed out first and then counts as the finished attempt.
    const id2 = identity();
    const r2 = await startOk(q.slug, id2);
    await setDeadline(q.quizId, r2.attemptId, Date.now() - 30_000);
    expectCallError(await start(q.slug, id2), 'FAILED_PRECONDITION', 'already_attempted');
    expect((await attemptDoc(q.quizId, r2.attemptId)).status).toBe('timed_out');

    // submitAttempt past the grace -> timed_out instead of submitted
    const r3 = await startOk(q.slug, identity());
    await setDeadline(q.quizId, r3.attemptId, Date.now() - 20_000);
    expect(expectOk(await cand('submitAttempt', tok(r3)))).toEqual({ status: 'timed_out', submissionId: SID });
    const a3 = await attemptDoc(q.quizId, r3.attemptId);
    expect(a3.status).toBe('timed_out');
    expect(a3.timeTakenSec).toBe(60);
  });
});
