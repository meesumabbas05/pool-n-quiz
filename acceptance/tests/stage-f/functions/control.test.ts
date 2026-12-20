import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { adminDb, auditLogs, callFn, expectCallError, expectOk, type CallResult } from '../../harness/emulators';
import {
  attemptDoc,
  cand,
  DOB,
  SID,
  withoutSid,
  freshQuizQ,
  identity,
  newOwner,
  start,
  startOk,
  tok,
  toMs,
  type QuizSetup,
} from '../../stage-d/helpers';

const approvalRules = { rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' } };
const admin = (q: QuizSetup, fn: string, data: Record<string, unknown>) => callFn(fn, { quizId: q.quizId, ...data }, q.owner.idToken);

/** `true` without a reason: accept validation_failed with errors [{field:'reason', code:'reason_required'}] or details.code reason_required. */
function expectReasonRequired(res: CallResult) {
  expect(res.result, JSON.stringify(res.result)).toBeUndefined();
  expect(res.error?.status).toBe('INVALID_ARGUMENT');
  const d = res.error!.details;
  if (d?.code === 'validation_failed') expect(d.errors).toContainEqual({ field: 'reason', code: 'reason_required' });
  else expect(d?.code).toBe('reason_required');
}

async function pendingOn(q: QuizSetup, phone: string, name: string) {
  const p = expectOk(await start(q.slug, { name, fatherName: 'Father', phone, dob: DOB }));
  expect(p.status).toBe('pending');
  return p as { status: 'pending'; attemptId: string; attemptToken: string };
}

describe('F2 admin control', () => {
  it('F2.1 decidePending approve -> approved and the candidate starts with the token; reject -> void; non-pending -> not_pending', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const phone = '0345 5556677';
    const first = await startOk(q.slug, { name: 'First', fatherName: 'Father', phone, dob: DOB });
    const p2 = await pendingOn(q, phone, 'Second');
    const p3 = await pendingOn(q, phone, 'Third');
    const p4 = await pendingOn(q, phone, 'Fourth');

    const t0 = Date.now();
    expect(expectOk(await admin(q, 'decidePending', { attemptId: p2.attemptId, decision: 'approve' }))).toEqual({
      status: 'approved',
    });
    const d2 = await attemptDoc(q.quizId, p2.attemptId);
    expect(d2.status).toBe('approved');
    expect(d2.decidedBy).toBe(q.owner.uid);
    expect(d2.decidedAt).toBeInstanceOf(Timestamp);
    expect(Math.abs(toMs(d2.decidedAt)! - t0)).toBeLessThan(30_000);
    const s = await startOk(q.slug, { name: 'Second', fatherName: 'Father', phone, dob: DOB }, tok(p2));
    expect(s.status).toBe('started');
    expect(s.attemptId).toBe(p2.attemptId);
    expect((await attemptDoc(q.quizId, p2.attemptId)).status).toBe('in_progress');

    expect(
      expectOk(await admin(q, 'decidePending', { attemptId: p3.attemptId, decision: 'reject', note: 'duplicate person' })),
    ).toEqual({ status: 'void' });
    const d3 = await attemptDoc(q.quizId, p3.attemptId);
    expect(d3.status).toBe('void');
    expect(d3.voidReason).toBe('duplicate person');
    expect(d3.decisionNote).toBe('duplicate person');
    expect(d3.decidedBy).toBe(q.owner.uid);
    expect(withoutSid(expectOk(await cand('getCurrentQuestion', tok(p3))))).toEqual({ status: 'void', rejectedPending: true });

    expect(expectOk(await admin(q, 'decidePending', { attemptId: p4.attemptId, decision: 'reject' }))).toEqual({
      status: 'void',
    });
    expect((await attemptDoc(q.quizId, p4.attemptId)).voidReason).toBe('rejected');
    expect((await attemptDoc(q.quizId, p4.attemptId)).rejectedPending).toBe(true); // contract commit 560f724

    for (const attemptId of [p2.attemptId, p3.attemptId, first.attemptId]) {
      expectCallError(await admin(q, 'decidePending', { attemptId, decision: 'approve' }), 'FAILED_PRECONDITION', 'not_pending');
    }
    expect(await auditLogs({ action: 'pending_approved' })).toHaveLength(1);
    expect(await auditLogs({ action: 'pending_rejected' })).toHaveLength(2);
  });

  it('F2.2 grantExtraAttempt increments; a finished candidate can start again; unknown -> candidate_not_found', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r1 = await startOk(q.slug, id);
    expect(expectOk(await cand('submitAttempt', tok(r1)))).toEqual({ status: 'submitted', submissionId: SID });
    expectCallError(await start(q.slug, id), 'FAILED_PRECONDITION', 'already_attempted');
    const key = (await attemptDoc(q.quizId, r1.attemptId)).candidateKey as string;

    expect(expectOk(await admin(q, 'grantExtraAttempt', { candidateKey: key }))).toEqual({ extraAttemptsGranted: 1 });
    expect(expectOk(await admin(q, 'grantExtraAttempt', { candidateKey: key }))).toEqual({ extraAttemptsGranted: 2 });
    expect((await adminDb().doc(`quizzes/${q.quizId}/candidates/${key}`).get()).data()!.extraAttemptsGranted).toBe(2);

    const r2 = await startOk(q.slug, id);
    expect(r2.status).toBe('started');
    expect((await attemptDoc(q.quizId, r2.attemptId)).isRedo).toBe(true);

    expectCallError(await admin(q, 'grantExtraAttempt', { candidateKey: 'no-such-key' }), 'NOT_FOUND', 'candidate_not_found');
    expect(await auditLogs({ action: 'extra_attempt_granted' })).toHaveLength(2);
  });

  it('F2.3/F6 voidAttempt on an in-progress attempt uses it up; void + one extra attempt gives exactly one more; empty reason -> reason_required', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r1 = await startOk(q.slug, id);
    expectCallError(await start(q.slug, id), 'FAILED_PRECONDITION', 'attempt_in_progress_elsewhere');

    for (const reason of ['', '   ']) {
      const e = expectCallError(await admin(q, 'voidAttempt', { attemptId: r1.attemptId, reason }), 'INVALID_ARGUMENT', 'validation_failed');
      expect(e.details.errors).toContainEqual({ field: 'reason', code: 'reason_required' });
    }
    expect((await attemptDoc(q.quizId, r1.attemptId)).status).toBe('in_progress');

    expect(expectOk(await admin(q, 'voidAttempt', { attemptId: r1.attemptId, reason: 'stuck on old phone' }))).toEqual({
      ok: true,
    });
    const d1 = await attemptDoc(q.quizId, r1.attemptId);
    expect(d1.status).toBe('void');
    expect(d1.voidReason).toBe('stuck on old phone');
    expect(withoutSid(expectOk(await cand('getCurrentQuestion', tok(r1))))).toEqual({ status: 'void', rejectedPending: false });

    // §F6 / §D11: voiding alone does not free the candidate
    expectCallError(await start(q.slug, id), 'FAILED_PRECONDITION', 'attempt_voided');
    expect(await auditLogs({ action: 'attempt_voided' })).toHaveLength(1);

    const key = d1.candidateKey as string;
    expectOk(await admin(q, 'grantExtraAttempt', { candidateKey: key }));
    const r2 = await startOk(q.slug, id);
    expect(r2.status).toBe('started');
    expect(r2.attemptId).not.toBe(r1.attemptId);
    expect((await attemptDoc(q.quizId, r2.attemptId)).isRedo).toBe(true);

    // exactly one more: after it, the candidate is done
    expect(expectOk(await cand('submitAttempt', tok(r2)))).toEqual({ status: 'submitted', submissionId: SID });
    expectCallError(await start(q.slug, id), 'FAILED_PRECONDITION', 'already_attempted');
  });

  it('F2.4 setDisqualified on attempts and candidates, undo, unknown targets, audit', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    expect(expectOk(await cand('submitAttempt', tok(r)))).toEqual({ status: 'submitted', submissionId: SID });
    const key = (await attemptDoc(q.quizId, r.attemptId)).candidateKey as string;
    const candDoc = async () => (await adminDb().doc(`quizzes/${q.quizId}/candidates/${key}`).get()).data()!;

    expectReasonRequired(await admin(q, 'setDisqualified', { target: { attemptId: r.attemptId }, disqualified: true }));
    expectReasonRequired(await admin(q, 'setDisqualified', { target: { attemptId: r.attemptId }, disqualified: true, reason: ' ' }));
    expect((await attemptDoc(q.quizId, r.attemptId)).disqualified ?? null).toBeNull();

    const t0 = Date.now();
    expect(
      expectOk(await admin(q, 'setDisqualified', { target: { attemptId: r.attemptId }, disqualified: true, reason: 'phone use' })),
    ).toEqual({ ok: true });
    const dq = (await attemptDoc(q.quizId, r.attemptId)).disqualified;
    expect(dq).toMatchObject({ reason: 'phone use', by: q.owner.uid });
    expect(dq.at).toBeInstanceOf(Timestamp);
    expect(Math.abs(toMs(dq.at)! - t0)).toBeLessThan(30_000);
    expect(Object.keys(dq).sort()).toEqual(['at', 'by', 'reason']);

    expect(expectOk(await admin(q, 'setDisqualified', { target: { attemptId: r.attemptId }, disqualified: false }))).toEqual({
      ok: true,
    });
    expect((await attemptDoc(q.quizId, r.attemptId)).disqualified).toBeNull();

    expectReasonRequired(await admin(q, 'setDisqualified', { target: { candidateKey: key }, disqualified: true }));
    expect(
      expectOk(await admin(q, 'setDisqualified', { target: { candidateKey: key }, disqualified: true, reason: 'impersonation' })),
    ).toEqual({ ok: true });
    expect((await candDoc()).disqualified).toMatchObject({ reason: 'impersonation', by: q.owner.uid });
    expect((await candDoc()).disqualified.at).toBeInstanceOf(Timestamp);
    expect(expectOk(await admin(q, 'setDisqualified', { target: { candidateKey: key }, disqualified: false }))).toEqual({
      ok: true,
    });
    expect((await candDoc()).disqualified).toBeNull();

    expectCallError(
      await admin(q, 'setDisqualified', { target: { attemptId: 'no-such' }, disqualified: true, reason: 'x' }),
      'NOT_FOUND',
      'attempt_not_found',
    );
    expectCallError(
      await admin(q, 'setDisqualified', { target: { candidateKey: 'no-such' }, disqualified: true, reason: 'x' }),
      'NOT_FOUND',
      'candidate_not_found',
    );

    expect(await auditLogs({ action: 'attempt_disqualified' })).toHaveLength(1);
    expect(await auditLogs({ action: 'candidate_disqualified' })).toHaveLength(1);
    expect(await auditLogs({ action: 'disqualification_undone' })).toHaveLength(2);
    for (const l of await auditLogs({ quizId: q.quizId })) expect(l.actorUid).toBe(q.owner.uid);
  });

  it('F2.5 every F2 function is owner-only', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const phone = '0345 7778899';
    const r = await startOk(q.slug, { name: 'One', fatherName: 'Father', phone, dob: DOB });
    const p = await pendingOn(q, phone, 'Two');
    const key = (await attemptDoc(q.quizId, r.attemptId)).candidateKey;
    const other = await newOwner('other');
    const calls: [string, Record<string, unknown>][] = [
      ['decidePending', { attemptId: p.attemptId, decision: 'approve' }],
      ['grantExtraAttempt', { candidateKey: key }],
      ['voidAttempt', { attemptId: r.attemptId, reason: 'x' }],
      ['setDisqualified', { target: { attemptId: r.attemptId }, disqualified: true, reason: 'x' }],
    ];
    for (const [fn, data] of calls) {
      expectCallError(await callFn(fn, { quizId: q.quizId, ...data }, other.idToken), 'PERMISSION_DENIED', 'not_owner');
      expectCallError(await callFn(fn, { quizId: q.quizId, ...data }), 'UNAUTHENTICATED', 'unauthenticated');
    }
    expect((await attemptDoc(q.quizId, p.attemptId)).status).toBe('pending');
    expect((await attemptDoc(q.quizId, r.attemptId)).status).toBe('in_progress');
  });
});

describe('F5 review amendments', () => {
  it('F5.1 voidAttempt on a pending attempt -> not_voidable; the name still needs approval', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const phone = identity().phone;
    await startOk(q.slug, { name: 'First', fatherName: 'Father', phone, dob: DOB });
    const p = await pendingOn(q, phone, 'Second');
    expectCallError(await admin(q, 'voidAttempt', { attemptId: p.attemptId, reason: 'suspicious' }), 'FAILED_PRECONDITION', 'not_voidable');
    expect((await attemptDoc(q.quizId, p.attemptId)).status).toBe('pending');
  });
});
