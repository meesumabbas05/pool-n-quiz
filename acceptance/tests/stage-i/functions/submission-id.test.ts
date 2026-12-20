/**
 * Stage I §I4: every attempt gets a submission ID, returned to the candidate
 * (docs/contracts/stage-i-dob-age-submission-id.md). Runs against the emulators (see `pnpm test:i`).
 */
import { FieldValue } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { callFn, expectOk } from '../../harness/emulators';
import { loadExpireOverdueAttempts } from '../../stage-d/expire-helper';
import {
  attemptDoc,
  cand,
  freshQuizQ,
  identity,
  saveAnswer,
  setAttempt,
  setDeadline,
  start,
  startOk,
  SUBMISSION_ID_RE,
  tok,
} from '../../stage-d/helpers';

const approvalRules = { rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' } };
const ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ';

function expectSubmissionIdFormat(sid: unknown) {
  expect(typeof sid, `submissionId ${JSON.stringify(sid)}`).toBe('string');
  const s = sid as string;
  expect(s).toMatch(SUBMISSION_ID_RE);
  expect(s).toHaveLength(9);
  expect(s[4]).toBe('-');
  for (const c of s.replace('-', '')) expect(ALPHABET).toContain(c);
}

describe('I4 submissionId on creation', () => {
  it('I4.1 started: XXXX-XXXX from the alphabet, stored on the attempt and equal to the response', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    expect(r.status).toBe('started');
    expectSubmissionIdFormat(r.submissionId);
    expect((await attemptDoc(q.quizId, r.attemptId)).submissionId).toBe(r.submissionId);
  });

  it('I4.1 IDs are random per attempt (12 starts: all well-formed and distinct)', async () => {
    const q = await freshQuizQ();
    const sids: string[] = [];
    for (let i = 0; i < 12; i++) {
      const r = await startOk(q.slug, identity());
      expectSubmissionIdFormat(r.submissionId);
      expect((await attemptDoc(q.quizId, r.attemptId)).submissionId).toBe(r.submissionId);
      sids.push(r.submissionId as string);
    }
    expect(new Set(sids).size).toBe(sids.length);
  });

  it('I4.2 resumed returns the same submissionId', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r = await startOk(q.slug, id);
    const again = await startOk(q.slug, id, tok(r));
    expect(again.status).toBe('resumed');
    expect(again.submissionId).toBe(r.submissionId);
  });

  it('I4.3 pending gets a submissionId; it is unchanged through approval and start', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const phone = identity().phone;
    await startOk(q.slug, identity({ name: 'First', phone }));
    const second = identity({ name: 'Second', phone });
    const p = expectOk(await start(q.slug, second));
    expect(p.status).toBe('pending');
    expectSubmissionIdFormat(p.submissionId);
    expect((await attemptDoc(q.quizId, p.attemptId)).submissionId).toBe(p.submissionId);

    // asking again with the token -> pending, same ID
    const p2 = expectOk(await start(q.slug, second, tok(p)));
    expect(p2.status).toBe('pending');
    expect(p2.submissionId).toBe(p.submissionId);

    expectOk(await callFn('decidePending', { quizId: q.quizId, attemptId: p.attemptId, decision: 'approve' }, q.owner.idToken));
    expect((await attemptDoc(q.quizId, p.attemptId)).submissionId).toBe(p.submissionId);
    const s = await startOk(q.slug, second, tok(p));
    expect(s.status).toBe('started');
    expect(s.attemptId).toBe(p.attemptId);
    expect(s.submissionId).toBe(p.submissionId);
    expect((await attemptDoc(q.quizId, p.attemptId)).submissionId).toBe(p.submissionId);

    const back = await startOk(q.slug, second, tok(s));
    expect(back.status).toBe('resumed');
    expect(back.submissionId).toBe(p.submissionId);
  });

  it('I4.3 approved start through the typed identity (new token) keeps the pending ID', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const phone = identity().phone;
    await startOk(q.slug, identity({ name: 'First', phone }));
    const second = identity({ name: 'Second', phone });
    const p = expectOk(await start(q.slug, second));
    expect(p.status).toBe('pending');
    expectOk(await callFn('decidePending', { quizId: q.quizId, attemptId: p.attemptId, decision: 'approve' }, q.owner.idToken));
    const s = await startOk(q.slug, second);
    expect(s.status).toBe('started');
    expect(s.attemptId).toBe(p.attemptId);
    expect(s.submissionId).toBe(p.submissionId);
  });
});

describe('I4 submissionId when the attempt finishes', () => {
  it('I4.4 submitAttempt -> { status: submitted, submissionId }; a repeat submit returns the same', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    const t = tok(r);
    expectOk(await saveAnswer(t, 0, 0));
    expect(expectOk(await cand('submitAttempt', t))).toEqual({ status: 'submitted', submissionId: r.submissionId });
    expect(expectOk(await cand('submitAttempt', t))).toEqual({ status: 'submitted', submissionId: r.submissionId });
    expect((await attemptDoc(q.quizId, r.attemptId)).submissionId).toBe(r.submissionId);
  });

  it('I4.4 getCurrentQuestion on a submitted attempt -> { status: submitted, submissionId }', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    expectOk(await cand('submitAttempt', tok(r)));
    expect(expectOk(await cand('getCurrentQuestion', tok(r)))).toEqual({ status: 'submitted', submissionId: r.submissionId });
  });

  it('I4.5 timeout path: submitAttempt past deadline + 10 s -> { status: timed_out, submissionId }, then the same again', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    await setDeadline(q.quizId, r.attemptId, Date.now() - 20_000);
    expect(expectOk(await cand('submitAttempt', tok(r)))).toEqual({ status: 'timed_out', submissionId: r.submissionId });
    expect(expectOk(await cand('submitAttempt', tok(r)))).toEqual({ status: 'timed_out', submissionId: r.submissionId });
    expect((await attemptDoc(q.quizId, r.attemptId)).status).toBe('timed_out');
  });

  it('I4.5 getCurrentQuestion on an overdue attempt (lazy expiry) -> { status: timed_out, submissionId }', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    await setDeadline(q.quizId, r.attemptId, Date.now() - 11_000);
    expect(expectOk(await cand('getCurrentQuestion', tok(r)))).toEqual({ status: 'timed_out', submissionId: r.submissionId });
    expect(expectOk(await cand('getCurrentQuestion', tok(r)))).toEqual({ status: 'timed_out', submissionId: r.submissionId });
  });

  it('I4.5 timed out by expireOverdueAttempts: submitAttempt and getCurrentQuestion report the ID', async () => {
    const { fn } = await loadExpireOverdueAttempts();
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    await setDeadline(q.quizId, r.attemptId, Date.now() - 60_000);
    expect(await fn(Date.now())).toBeGreaterThanOrEqual(1);
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.status).toBe('timed_out');
    expect(att.submissionId).toBe(r.submissionId);
    expect(expectOk(await cand('getCurrentQuestion', tok(r)))).toEqual({ status: 'timed_out', submissionId: r.submissionId });
    expect(expectOk(await cand('submitAttempt', tok(r)))).toEqual({ status: 'timed_out', submissionId: r.submissionId });
  });

  it('I4.6 an attempt without submissionId (created before this stage) reports null', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r = await startOk(q.slug, id);
    await setAttempt(q.quizId, r.attemptId, { submissionId: FieldValue.delete() });
    const resumed = await startOk(q.slug, id, tok(r));
    expect(resumed.status).toBe('resumed');
    expect(resumed.submissionId).toBeNull();
    expect(expectOk(await cand('submitAttempt', tok(r)))).toEqual({ status: 'submitted', submissionId: null });
    expect(expectOk(await cand('submitAttempt', tok(r)))).toEqual({ status: 'submitted', submissionId: null });
    expect(expectOk(await cand('getCurrentQuestion', tok(r)))).toEqual({ status: 'submitted', submissionId: null });
  });

  it('I4.6 an old pending attempt without submissionId reports null when asked again', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const phone = identity().phone;
    await startOk(q.slug, identity({ name: 'First', phone }));
    const second = identity({ name: 'Second', phone });
    const p = expectOk(await start(q.slug, second));
    await setAttempt(q.quizId, p.attemptId, { submissionId: FieldValue.delete() });
    const again = expectOk(await start(q.slug, second, tok(p)));
    expect(again.status).toBe('pending');
    expect(again.submissionId).toBeNull();
  });
});
