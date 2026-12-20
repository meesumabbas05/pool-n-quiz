/**
 * Stage I §I3: startAttempt takes a required `dob` (docs/contracts/stage-i-dob-age-submission-id.md).
 * Runs against the emulators (see `pnpm test:i`).
 */
import { describe, expect, it } from 'vitest';
import { adminDb, callFn, expectCallError, expectOk, type CallResult } from '../../harness/emulators';
import {
  attemptDoc,
  attemptsCol,
  cand,
  DOB,
  freshQuizQ,
  identity,
  start,
  startOk,
  tok,
  type Identity,
  type QuizSetup,
} from '../../stage-d/helpers';
import { addDays, withKarachiToday } from '../helpers';

const approvalRules = { rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' } };

type FieldError = { field: string; code: string };
const errorsOf = (res: CallResult): FieldError[] => (res.error?.details?.errors ?? []) as FieldError[];

/** An identity without the `dob` key at all. */
function noDob(over: Partial<Identity> = {}): Identity {
  const { dob: _d, ...rest } = identity(over);
  return rest;
}

const attemptCount = async (q: QuizSetup) => (await attemptsCol(q.quizId).get()).size;
const candidateDoc = async (q: QuizSetup, key: string) =>
  (await adminDb().doc(`quizzes/${q.quizId}/candidates/${key}`).get()).data();

async function submit(t: { attemptId: string; attemptToken: string }) {
  return expectOk(await cand('submitAttempt', t));
}

describe('I3 startAttempt dob validation', () => {
  it('I3.1 dob missing, null, empty or blank -> validation_failed [{dob, dob_required}]; nothing written', async () => {
    const q = await freshQuizQ();
    const missing = await start(q.slug, noDob());
    expectCallError(missing, 'INVALID_ARGUMENT', 'validation_failed');
    expect(errorsOf(missing)).toEqual([{ field: 'dob', code: 'dob_required' }]);
    for (const dob of [null, '', '   ']) {
      const res = await start(q.slug, identity({ dob: dob as any }));
      expectCallError(res, 'INVALID_ARGUMENT', 'validation_failed');
      expect(errorsOf(res), JSON.stringify(dob)).toEqual([{ field: 'dob', code: 'dob_required' }]);
    }
    expect(await attemptCount(q)).toBe(0);
  });

  it('I3.1 dob of the wrong JSON type -> [{dob, type_invalid}]', async () => {
    const q = await freshQuizQ();
    for (const dob of [20100515, true, { y: 2010 }, ['2010-05-15']]) {
      const res = await start(q.slug, identity({ dob: dob as any }));
      expectCallError(res, 'INVALID_ARGUMENT', 'validation_failed');
      expect(errorsOf(res), JSON.stringify(dob)).toEqual([{ field: 'dob', code: 'type_invalid' }]);
    }
    expect(await attemptCount(q)).toBe(0);
  });

  it('I3.1 dob not a calendar date -> [{dob, dob_invalid}]', async () => {
    const q = await freshQuizQ();
    for (const dob of ['2010-02-30', '2011-02-29', '15/05/2010', '2010-5-15', 'yesterday', '1899-12-31']) {
      const res = await start(q.slug, identity({ dob }));
      expectCallError(res, 'INVALID_ARGUMENT', 'validation_failed');
      expect(errorsOf(res), dob).toEqual([{ field: 'dob', code: 'dob_invalid' }]);
    }
    expect(await attemptCount(q)).toBe(0);
  });

  it('I3.2 today (Asia/Karachi) is accepted; tomorrow -> [{dob, dob_in_future}]', async () => {
    const q = await freshQuizQ();
    const future = await withKarachiToday(async (today) => start(q.slug, identity({ dob: addDays(today, 1) })));
    expectCallError(future, 'INVALID_ARGUMENT', 'validation_failed');
    expect(errorsOf(future)).toEqual([{ field: 'dob', code: 'dob_in_future' }]);
    const later = await withKarachiToday(async (today) => start(q.slug, identity({ dob: addDays(today, 400) })));
    expect(errorsOf(later)).toEqual([{ field: 'dob', code: 'dob_in_future' }]);
    expect(await attemptCount(q)).toBe(0);

    const { r, today } = await withKarachiToday(async (today) => ({ r: await start(q.slug, identity({ dob: today })), today }));
    const ok = expectOk(r);
    expect(ok.status).toBe('started');
    expect((await attemptDoc(q.quizId, ok.attemptId)).dob).toBe(today);
    const y = await withKarachiToday(async (today) => startOk(q.slug, identity({ dob: addDays(today, -1) })));
    expect(y.status).toBe('started');
  });

  it('I3.3 the dob error is in the same validation_failed list as the other identity errors', async () => {
    const q = await freshQuizQ();
    const res = await start(q.slug, { name: '', fatherName: '...', phone: 'abc', dob: '2010-02-30' });
    expectCallError(res, 'INVALID_ARGUMENT', 'validation_failed');
    const errs = errorsOf(res);
    expect(errs).toContainEqual({ field: 'dob', code: 'dob_invalid' });
    expect(errs.map((e) => e.code).sort()).toEqual(['dob_invalid', 'father_name_required', 'name_required', 'phone_invalid']);
    const noDobRes = await start(q.slug, { name: 'Ali', fatherName: 'Khan', phone: 'abc' });
    expectCallError(noDobRes, 'INVALID_ARGUMENT', 'validation_failed');
    expect(errorsOf(noDobRes).map((e) => e.code).sort()).toEqual(['dob_required', 'phone_invalid']);
    expect(errorsOf(noDobRes)).toContainEqual({ field: 'dob', code: 'dob_required' });
    expect(await attemptCount(q)).toBe(0);
  });

  it('I3.3 the dob is trimmed before it is checked and stored', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity({ dob: '  2011-03-04 ' }));
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.dob).toBe('2011-03-04');
    expect((await candidateDoc(q, att.candidateKey))!.dob).toBe('2011-03-04');
  });
});

describe('I3 dob storage', () => {
  it('I3.4 dob stored on the attempt and on candidates/{key}', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity({ dob: '2012-02-29' }));
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.dob).toBe('2012-02-29');
    const c = await candidateDoc(q, att.candidateKey);
    expect(c, 'candidates/{key} should exist').toBeDefined();
    expect(c!.dob).toBe('2012-02-29');
  });

  it('I3.4 the latest dob wins on the candidate; each attempt keeps its own snapshot; same key', async () => {
    const q = await freshQuizQ();
    const id = identity({ dob: '2010-01-01' });
    const r1 = await startOk(q.slug, id);
    await submit(tok(r1));
    const a1 = await attemptDoc(q.quizId, r1.attemptId);
    await adminDb().doc(`quizzes/${q.quizId}/candidates/${a1.candidateKey}`).update({ extraAttemptsGranted: 1 });

    const r2 = await startOk(q.slug, { ...id, dob: '2011-11-11' });
    expect(r2.status).toBe('started');
    expect(r2.attemptId).not.toBe(r1.attemptId);
    const a2 = await attemptDoc(q.quizId, r2.attemptId);
    expect(a2.candidateKey).toBe(a1.candidateKey);
    expect(a2.dob).toBe('2011-11-11');
    expect((await attemptDoc(q.quizId, r1.attemptId)).dob).toBe('2010-01-01');
    expect((await candidateDoc(q, a1.candidateKey))!.dob).toBe('2011-11-11');
    expect((await adminDb().collection(`quizzes/${q.quizId}/candidates`).get()).size).toBe(1);
  });
});

describe('I3 dob is not part of identity', () => {
  it('I3.5 same identity, different dob, while in progress -> attempt_in_progress_elsewhere', async () => {
    const q = await freshQuizQ();
    const id = identity({ dob: '2010-01-01' });
    const r = await startOk(q.slug, id);
    expectCallError(await start(q.slug, { ...id, dob: '2015-06-06' }), 'FAILED_PRECONDITION', 'attempt_in_progress_elsewhere');
    expect(await attemptCount(q)).toBe(1);
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.dob).toBe('2010-01-01');
    expect((await candidateDoc(q, att.candidateKey))!.dob).toBe('2010-01-01');
  });

  it('I3.5 same identity, different dob, after submitting -> already_attempted', async () => {
    const q = await freshQuizQ();
    const id = identity({ dob: '2010-01-01' });
    const r = await startOk(q.slug, id);
    await submit(tok(r));
    expectCallError(await start(q.slug, { ...id, dob: '2009-09-09' }), 'FAILED_PRECONDITION', 'already_attempted');
    expect(await attemptCount(q)).toBe(1);
  });

  it('I3.5 approval mode: a known identity with a new dob is not a new name on the phone (no pending)', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const id = identity({ dob: '2010-01-01' });
    const r = await startOk(q.slug, id);
    const key = (await attemptDoc(q.quizId, r.attemptId)).candidateKey;
    // different dob, same identity: still "in progress elsewhere", never pending
    expectCallError(await start(q.slug, { ...id, dob: '2013-03-03' }), 'FAILED_PRECONDITION', 'attempt_in_progress_elsewhere');
    await submit(tok(r));
    await adminDb().doc(`quizzes/${q.quizId}/candidates/${key}`).update({ extraAttemptsGranted: 1 });
    const r2 = await startOk(q.slug, { ...id, dob: '2013-03-03' });
    expect(r2.status).toBe('started');
    expect((await attemptDoc(q.quizId, r2.attemptId)).candidateKey).toBe(key);
    const phone = (await adminDb().doc(`quizzes/${q.quizId}/phones/${(await attemptDoc(q.quizId, r.attemptId)).phoneNorm}`).get()).data()!;
    expect(phone.candidateKeys).toEqual([key]);
  });

  it('I3.5 resume with a token ignores a different dob; the stored dob is unchanged', async () => {
    const q = await freshQuizQ();
    const id = identity({ dob: '2010-01-01' });
    const r = await startOk(q.slug, id);
    const again = await startOk(q.slug, { ...id, dob: '2016-06-16' }, tok(r));
    expect(again.status).toBe('resumed');
    expect(again.attemptId).toBe(r.attemptId);
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.dob).toBe('2010-01-01');
    expect((await candidateDoc(q, att.candidateKey))!.dob).toBe('2010-01-01');
  });
});

describe('I3 dob not needed for resume or an approved start', () => {
  it('I3.6 resume with the token needs no dob, and an invalid dob is ignored', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r = await startOk(q.slug, id);
    const { dob: _d, ...withoutDob } = id;
    const a = await startOk(q.slug, withoutDob, tok(r));
    expect(a.status).toBe('resumed');
    expect(a.attemptId).toBe(r.attemptId);
    for (const dob of [null, '', 'garbage', '2999-01-01']) {
      const b = await startOk(q.slug, { ...id, dob: dob as any }, tok(r));
      expect(b.status, JSON.stringify(dob)).toBe('resumed');
      expect(b.attemptId).toBe(r.attemptId);
    }
    expect((await attemptDoc(q.quizId, r.attemptId)).dob).toBe(DOB);
  });

  it('I3.7 a start that ends up pending requires dob; the pending attempt stores it', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const phone = identity().phone;
    await startOk(q.slug, identity({ name: 'First', phone }));
    const second = identity({ name: 'Second', phone });

    const { dob: _d, ...secondNoDob } = second;
    const missing = await start(q.slug, secondNoDob);
    expectCallError(missing, 'INVALID_ARGUMENT', 'validation_failed');
    expect(errorsOf(missing)).toEqual([{ field: 'dob', code: 'dob_required' }]);
    const future = await withKarachiToday(async (today) => start(q.slug, { ...second, dob: addDays(today, 1) }));
    expectCallError(future, 'INVALID_ARGUMENT', 'validation_failed');
    expect(errorsOf(future)).toEqual([{ field: 'dob', code: 'dob_in_future' }]);
    expect(await attemptCount(q)).toBe(1);

    const p = expectOk(await start(q.slug, { ...second, dob: '2013-07-07' }));
    expect(p.status).toBe('pending');
    expect((await attemptDoc(q.quizId, p.attemptId)).dob).toBe('2013-07-07');
  });

  it('I3.7 an approved attempt started from its token keeps its pending dob; dob not needed and ignored', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const phone = identity().phone;
    await startOk(q.slug, identity({ name: 'First', phone }));
    const second = identity({ name: 'Second', phone, dob: '2013-07-07' });
    const p = expectOk(await start(q.slug, second));
    expect(p.status).toBe('pending');
    expectOk(await callFn('decidePending', { quizId: q.quizId, attemptId: p.attemptId, decision: 'approve' }, q.owner.idToken));

    const { dob: _d, ...secondNoDob } = second;
    const s = await startOk(q.slug, secondNoDob, tok(p));
    expect(s.status).toBe('started');
    expect(s.attemptId).toBe(p.attemptId);
    expect((await attemptDoc(q.quizId, p.attemptId)).dob).toBe('2013-07-07');
  });

  it('I3.7 approved start with a different (even invalid) dob from its token -> started, pending dob kept', async () => {
    const q = await freshQuizQ({ overrides: approvalRules });
    const phone = identity().phone;
    await startOk(q.slug, identity({ name: 'First', phone }));
    const second = identity({ name: 'Second', phone, dob: '2014-04-14' });
    const p = expectOk(await start(q.slug, second));
    expect(p.status).toBe('pending');
    expectOk(await callFn('decidePending', { quizId: q.quizId, attemptId: p.attemptId, decision: 'approve' }, q.owner.idToken));
    const s = await startOk(q.slug, { ...second, dob: 'not-a-date' }, tok(p));
    expect(s.status).toBe('started');
    expect((await attemptDoc(q.quizId, p.attemptId)).dob).toBe('2014-04-14');
  });
});
