import { Timestamp } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';
import { adminDb, callFn, expectCallError, expectOk, sleep, type CallResult } from '../harness/emulators';
import {
  attemptDoc,
  cand,
  DOB,
  SID,
  attemptsCol,
  displayedOptions,
  errorCodes,
  expectedKey,
  freshQuizQ,
  identity,
  phoneNormOf,
  saveAnswer,
  seedWindow,
  setAttempt,
  setupQuiz,
  start,
  startOk,
  tok,
  toMs,
  type StartResult,
} from './helpers';

const PHONE = '0300 1234567';
const PHONE_NORM = '923001234567';

/** Walk all questions of an in-progress attempt (answering display option 0), returning each QuestionView. */
async function walkQuestions(first: Extract<StartResult, { status: 'started' | 'resumed' }>) {
  const views = [first.question];
  for (let i = 0; i < first.questionCount; i++) {
    const r = expectOk(await saveAnswer(tok(first), i, 0));
    if (i < first.questionCount - 1) {
      expect(r.status).toBe('in_progress');
      expect(r.questionIndex).toBe(i + 1);
      views.push(r.question);
    } else {
      expect(r).toEqual({ status: 'last_answered' });
    }
  }
  return views;
}

async function submit(t: { attemptId: string; attemptToken: string }) {
  return expectOk(await cand('submitAttempt', t));
}

describe('D3 startAttempt', () => {
  it('D3.1 valid identity -> started with first question in the requested language, no secret keys', async () => {
    const q = await freshQuizQ();
    for (const language of ['en', 'ur'] as const) {
      const r = await startOk(q.slug, identity({ name: `Ali${language}`, fatherName: 'Khan', phone: PHONE }), { language });
      expect(r.status).toBe('started');
      expect(typeof r.attemptId).toBe('string');
      expect(typeof r.attemptToken).toBe('string');
      expect(r.attemptToken.length).toBeGreaterThanOrEqual(16);
      expect(r.questionCount).toBe(5);
      expect(r.questionIndex).toBe(0);
      expect(typeof r.deadlineAt).toBe('number');
      expect(typeof r.serverNow).toBe('number');
      expect(Math.abs(r.serverNow - Date.now())).toBeLessThan(10_000);
      expect(r.deadlineAt - r.serverNow).toBeGreaterThan(55_000);
      expect(r.deadlineAt - r.serverNow).toBeLessThanOrEqual(60_000);
      const bq = q.bank.get(r.question.id);
      expect(bq, 'question id should be a bank id').toBeDefined();
      expect(Object.keys(r.question).sort()).toEqual(['id', 'image', 'options', 'text']);
      expect(r.question.text).toBe(bq!.text[language]);
      expect(r.question.options).toHaveLength(4);
      expect([...r.question.options].sort()).toEqual([...bq!.options[language]!].sort());
      expect(r.question.image).toBeNull();
      // deep forbidden-key scan is done by cand(); also check no other question is leaked
      const s = JSON.stringify(r);
      for (const id of q.bank.keys()) if (id !== r.question.id) expect(s).not.toContain(`text ${id}"`);
    }
  });

  it('D3.2 attempt, candidate and phone docs; token stored only as hash; quiz locked', async () => {
    const q = await freshQuizQ();
    expect((await adminDb().doc(`quizzes/${q.quizId}`).get()).data()!.lockedAt).toBeNull();
    const id = { name: 'Ali', fatherName: 'Khan', phone: PHONE, dob: DOB };
    const r = await startOk(q.slug, id);
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.status).toBe('in_progress');
    expect(att.questionIds).toHaveLength(5);
    expect(new Set(att.questionIds).size).toBe(5);
    const cats = (att.questionIds as string[]).map((x) => q.bank.get(x)!.categoryId);
    expect(cats.filter((c) => c === 'gk')).toHaveLength(3);
    expect(cats.filter((c) => c === 'sci')).toHaveLength(2);
    expect(att.questionIds[0]).toBe(r.question.id);
    expect(att.currentIndex).toBe(0);
    expect(att.language).toBe('en');
    const startedAt = toMs(att.startedAt)!;
    const deadlineAt = toMs(att.deadlineAt)!;
    expect(Math.abs(deadlineAt - startedAt - 60_000)).toBeLessThanOrEqual(1000);
    expect(deadlineAt).toBe(r.deadlineAt);
    expect(att.deadlineAt).toBeInstanceOf(Timestamp);
    expect(att.startedAt).toBeInstanceOf(Timestamp);
    expect(typeof att.attemptTokenHash).toBe('string');
    expect(att.attemptTokenHash.length).toBeGreaterThan(0);
    expect(att.attemptTokenHash).not.toBe(r.attemptToken);
    expect(JSON.stringify(att)).not.toContain(r.attemptToken);
    expect(att.submittedAt ?? null).toBeNull();
    expect(att.timeTakenSec ?? null).toBeNull();
    expect(att.tabSwitchCount).toBe(0);
    expect(att.tabAwayMs).toBe(0);
    expect(att.tabEvents).toEqual([]);
    expect(att.correctCount).toBe(0);
    expect(att.wrongCount).toBe(0);
    expect(att.unansweredCount).toBe(0);
    expect(att.isRedo).toBe(false);
    expect(att.flags ?? []).not.toContain('bank_reused');

    const key = expectedKey(PHONE_NORM, 'ali', 'khan');
    expect(att.candidateKey).toBe(key);
    expect(att.phoneNorm).toBe(PHONE_NORM);
    const cand = (await adminDb().doc(`quizzes/${q.quizId}/candidates/${key}`).get()).data();
    expect(cand, 'candidates/{key} should exist').toBeDefined();
    expect(cand).toMatchObject({ phoneNorm: PHONE_NORM, nameNorm: 'ali', fatherNorm: 'khan', name: 'Ali', fatherName: 'Khan' });
    expect(cand!.extraAttemptsGranted).toBe(0);
    expect(JSON.stringify(cand)).not.toContain(r.attemptToken);

    const phone = (await adminDb().doc(`quizzes/${q.quizId}/phones/${PHONE_NORM}`).get()).data();
    expect(phone, 'phones/{phoneNorm} should exist').toBeDefined();
    expect(phone!.candidateKeys).toEqual([key]);
    expect(phone!.seenCounts).toEqual(Object.fromEntries((att.questionIds as string[]).map((x) => [x, 1])));
    expect(JSON.stringify(phone)).not.toContain(r.attemptToken);

    const quiz = (await adminDb().doc(`quizzes/${q.quizId}`).get()).data()!;
    expect(quiz.lockedAt).not.toBeNull();
    expect(Math.abs(toMs(quiz.lockedAt)! - startedAt)).toBeLessThan(10_000);
  });

  it('D3.3 displayed options = canonical options permuted by optionOrder, for every question', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    const att = await attemptDoc(q.quizId, r.attemptId);
    for (const qid of att.questionIds as string[]) {
      expect([...att.optionOrder[qid]].sort()).toEqual([0, 1, 2, 3]);
    }
    const views = await walkQuestions(r);
    expect(views.map((v) => v.id)).toEqual(att.questionIds);
    for (const v of views) {
      expect(v.options).toEqual(displayedOptions(q.bank, att, v.id));
      expect(v.text).toBe(q.bank.get(v.id)!.text.en);
    }
    // shuffleOptions true: with 5 questions x 4 options, all-identity orders are (1/24)^5 unlikely.
    const identityAll = (att.questionIds as string[]).every((x) => att.optionOrder[x].join() === '0,1,2,3');
    expect(identityAll).toBe(false);
  });

  it('D3.4 same identity with token -> resumed, same attempt, position and deadline', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r = await startOk(q.slug, id);
    const again = await startOk(q.slug, id, tok(r));
    expect(again.status).toBe('resumed');
    expect(again.attemptId).toBe(r.attemptId);
    expect(again.questionIndex).toBe(0);
    expect(again.question).toEqual(r.question);
    expect(again.deadlineAt).toBe(r.deadlineAt);
    expect(again.questionCount).toBe(5);
    expect(typeof again.attemptToken).toBe('string');

    // answer one, then resume: position advances, deadline unchanged
    const t = tok(again);
    const a = expectOk(await saveAnswer(t, 0, 1));
    const again2 = await startOk(q.slug, id, t);
    expect(again2.status).toBe('resumed');
    expect(again2.questionIndex).toBe(1);
    expect(again2.question).toEqual(a.question);
    expect(again2.deadlineAt).toBe(r.deadlineAt);
    expect(await attemptsCol(q.quizId).get().then((s) => s.size)).toBe(1);
  });

  it('D3.5 same identity formatted differently without token -> attempt_in_progress_elsewhere', async () => {
    const q = await freshQuizQ();
    await startOk(q.slug, { name: 'Ali', fatherName: 'Khan', phone: PHONE, dob: DOB });
    expectCallError(
      await start(q.slug, { name: 'ALI', fatherName: ' KHAN ', phone: '+92 300-1234567', dob: DOB }),
      'FAILED_PRECONDITION',
      'attempt_in_progress_elsewhere',
    );
    // A wrong token is ignored (no error) and still ends in the same refusal.
    expectCallError(
      await start(q.slug, { name: 'Ali', fatherName: 'Khan', phone: PHONE, dob: DOB }, { attemptId: 'nope', attemptToken: 'bad' }),
      'FAILED_PRECONDITION',
      'attempt_in_progress_elsewhere',
    );
    expect(await attemptsCol(q.quizId).get().then((s) => s.size)).toBe(1);
  });

  it('D3.6 quiz closed -> quiz_closed for a new identity; the in-progress attempt still resumes', { timeout: 120_000 }, async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r = await startOk(q.slug, id);
    expectOk(await callFn('setManualState', { quizId: q.quizId, state: 'closed' }, q.owner.idToken));
    // Lenient: allow a per-instance quiz cache of up to ~60 s (design note 5) before the close takes effect.
    let res: CallResult | undefined;
    const t0 = Date.now();
    for (;;) {
      res = await start(q.slug, identity());
      if (res.error || Date.now() - t0 > 75_000) break;
      await sleep(3000);
    }
    if (Date.now() - t0 > 3000) console.warn(`D3.6: quiz_closed took ${Date.now() - t0} ms to take effect (cache?)`);
    expectCallError(res!, 'FAILED_PRECONDITION', 'quiz_closed');
    const again = await startOk(q.slug, id, tok(r));
    expect(again.status).toBe('resumed');
    expect(again.attemptId).toBe(r.attemptId);
    expect(again.question).toEqual(r.question);
  });

  it('D3.7 unknown slug -> quiz_not_found; language not enabled -> language_not_enabled', async () => {
    const q = await freshQuizQ();
    expectCallError(await start('no-such-quiz-abc', identity()), 'NOT_FOUND', 'quiz_not_found');
    expectCallError(await start(q.slug, identity(), { language: 'ro' }), 'INVALID_ARGUMENT', 'language_not_enabled');
    expect(await attemptsCol(q.quizId).get().then((s) => s.size)).toBe(0);
  });

  it('D3.8 identity validation reports every problem', async () => {
    const q = await freshQuizQ();
    const cases: [Record<string, unknown>, string][] = [
      [{ name: '' }, 'name_required'],
      [{ name: '  ' }, 'name_required'],
      [{ fatherName: '...' }, 'father_name_required'],
      [{ phone: 'abc' }, 'phone_invalid'],
      [{ phone: '0300 12' }, 'phone_invalid'],
      [{ email: 'not-an-email' }, 'email_invalid'],
      [{ email: 'a@b' }, 'email_invalid'],
      [{ backupPhone: 'xyz' }, 'backup_phone_invalid'],
    ];
    for (const [over, code] of cases) {
      const res = await start(q.slug, identity(over as any));
      expectCallError(res, 'INVALID_ARGUMENT', 'validation_failed');
      expect(errorCodes(res), JSON.stringify(over)).toEqual([code]);
    }
    // Stage I §I3: no dob -> dob_required in the same list
    const all = await start(q.slug, { name: '', fatherName: '...', phone: 'abc', backupPhone: 'xyz', email: 'bad' });
    expectCallError(all, 'INVALID_ARGUMENT', 'validation_failed');
    expect([...errorCodes(all)].sort()).toEqual(
      ['backup_phone_invalid', 'dob_required', 'email_invalid', 'father_name_required', 'name_required', 'phone_invalid'].sort(),
    );
    // valid optional fields are accepted
    const ok = await startOk(q.slug, identity({ backupPhone: '0321 7654321', email: 'ali@example.com' }));
    expect(ok.status).toBe('started');
    expect(await attemptsCol(q.quizId).get().then((s) => s.size)).toBe(1);
  });

  it('D3.9 after submit -> already_attempted; extraAttemptsGranted 1 -> redo with fresh questions', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const r1 = await startOk(q.slug, id);
    expect(await submit(tok(r1))).toEqual({ status: 'submitted', submissionId: SID });
    expectCallError(await start(q.slug, id), 'FAILED_PRECONDITION', 'already_attempted');
    const att1 = await attemptDoc(q.quizId, r1.attemptId);
    await adminDb().doc(`quizzes/${q.quizId}/candidates/${att1.candidateKey}`).update({ extraAttemptsGranted: 1 });
    const r2 = await startOk(q.slug, id);
    expect(r2.status).toBe('started');
    expect(r2.attemptId).not.toBe(r1.attemptId);
    const att2 = await attemptDoc(q.quizId, r2.attemptId);
    expect(att2.isRedo).toBe(true);
    expect(att2.candidateKey).toBe(att1.candidateKey);
    const overlap = (att2.questionIds as string[]).filter((x) => att1.questionIds.includes(x));
    expect(overlap).toEqual([]);
    expect(await submit(tok(r2))).toEqual({ status: 'submitted', submissionId: SID });
    expectCallError(await start(q.slug, id), 'FAILED_PRECONDITION', 'already_attempted');
  });

  it('D3.10 names per phone (auto, limit 3): 4th name pending until approved', async () => {
    const q = await freshQuizQ();
    const phone = '0345 1112233';
    const phoneNorm = phoneNormOf(phone);
    for (const n of ['Aa', 'Bb', 'Cc']) {
      const r = await startOk(q.slug, { name: n, fatherName: 'Father', phone, dob: DOB });
      expect(r.status).toBe('started');
    }
    const fourth = { name: 'Dd', fatherName: 'Father', phone, dob: DOB };
    const p = expectOk(await start(q.slug, fourth));
    expect(p.status).toBe('pending');
    expect(typeof p.attemptId).toBe('string');
    expect(typeof p.attemptToken).toBe('string');
    expect((p as any).question).toBeUndefined();
    expect((p as any).deadlineAt).toBeUndefined();
    const pd = await attemptDoc(q.quizId, p.attemptId);
    expect(pd.status).toBe('pending');
    expect(pd.questionIds ?? []).toEqual([]);
    expect(pd.deadlineAt ?? null).toBeNull();
    expect(JSON.stringify(pd)).not.toContain(p.attemptToken);
    const key4 = expectedKey(phoneNorm, 'dd', 'father');
    expect(pd.candidateKey).toBe(key4);
    const phoneDoc = (await adminDb().doc(`quizzes/${q.quizId}/phones/${phoneNorm}`).get()).data()!;
    expect(phoneDoc.candidateKeys).toHaveLength(4);
    expect(phoneDoc.candidateKeys).toContain(key4);

    const again = expectOk(await start(q.slug, fourth, tok(p)));
    expect(again.status).toBe('pending');
    expectCallError(await start(q.slug, fourth), 'FAILED_PRECONDITION', 'pending_approval');
    expect((await attemptsCol(q.quizId).where('candidateKey', '==', key4).get()).size).toBe(1);

    await setAttempt(q.quizId, p.attemptId, { status: 'approved' });
    const started = await startOk(q.slug, fourth, tok(p));
    expect(started.status).toBe('started');
    expect(started.attemptId).toBe(p.attemptId);
    expect(started.questionCount).toBe(5);
    expect(started.questionIndex).toBe(0);
    const sd = await attemptDoc(q.quizId, p.attemptId);
    expect(sd.status).toBe('in_progress');
    expect(sd.questionIds).toHaveLength(5);
    expect(Math.abs(toMs(sd.deadlineAt)! - toMs(sd.startedAt)! - 60_000)).toBeLessThanOrEqual(1000);
    expect(toMs(sd.deadlineAt)).toBe(started.deadlineAt);
    // the token returned now works for the attempt
    expect(expectOk(await cand('getCurrentQuestion', tok(started))).status).toBe('in_progress');
  });

  it('D3.11 approval mode: a second name on the same phone is pending immediately', async () => {
    const q = await freshQuizQ({
      overrides: { rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' } },
    });
    const phone = '0345 2223344';
    expect((await startOk(q.slug, { name: 'First', fatherName: 'Father', phone, dob: DOB })).status).toBe('started');
    const p = expectOk(await start(q.slug, { name: 'Second', fatherName: 'Father', phone, dob: DOB }));
    expect(p.status).toBe('pending');
    expect((await attemptDoc(q.quizId, p.attemptId)).status).toBe('pending');
  });

  it('D3.12 no-repeat: second name on a phone gets the unseen question first, reuses least-seen, flags bank_reused', async () => {
    const q = await freshQuizQ({ bank: { gk: { active: 4 }, sci: { active: 6 } } });
    const phone = '0345 3334455';
    const pn = phoneNormOf(phone);
    const r1 = await startOk(q.slug, { name: 'One', fatherName: 'Father', phone, dob: DOB });
    const a1 = await attemptDoc(q.quizId, r1.attemptId);
    expect(a1.flags ?? []).not.toContain('bank_reused');
    const gk1 = (a1.questionIds as string[]).filter((x) => x.startsWith('gk-'));
    const unseenGk = ['gk-1', 'gk-2', 'gk-3', 'gk-4'].filter((x) => !gk1.includes(x));
    expect(unseenGk).toHaveLength(1);

    const r2 = await startOk(q.slug, { name: 'Two', fatherName: 'Father', phone, dob: DOB });
    const a2 = await attemptDoc(q.quizId, r2.attemptId);
    const gk2 = (a2.questionIds as string[]).filter((x) => x.startsWith('gk-'));
    const sci2 = (a2.questionIds as string[]).filter((x) => x.startsWith('sci-'));
    expect(gk2).toHaveLength(3);
    expect(gk2).toContain(unseenGk[0]);
    expect(sci2.filter((x) => a1.questionIds.includes(x))).toEqual([]); // sci still has unseen
    expect(a2.flags).toContain('bank_reused');

    const seen = (await adminDb().doc(`quizzes/${q.quizId}/phones/${pn}`).get()).data()!.seenCounts;
    const expected: Record<string, number> = {};
    for (const x of [...a1.questionIds, ...a2.questionIds] as string[]) expected[x] = (expected[x] ?? 0) + 1;
    expect(seen).toEqual(expected);
    expect(seen[unseenGk[0]!]).toBe(1);
    expect(Object.values(seen).reduce((s: number, n: any) => s + n, 0)).toBe(10);
  });

  it('D3.13 bank smaller than a category count -> bank_too_small, no attempt doc', async () => {
    const q = await freshQuizQ({ bank: { gk: { active: 2, inactive: 3 }, sci: { active: 6 } } });
    expectCallError(await start(q.slug, identity()), 'FAILED_PRECONDITION', 'bank_too_small');
    expect((await attemptsCol(q.quizId).get()).size).toBe(0);
  });

  it('D3.14 five parallel starts for one identity -> exactly one attempt', async () => {
    const q = await freshQuizQ();
    const id = identity();
    const results = await Promise.all(Array.from({ length: 5 }, () => start(q.slug, id)));
    const ok = results.filter((r) => r.result);
    expect(ok, JSON.stringify(results.map((r) => r.error?.details?.code ?? r.result?.status))).toHaveLength(1);
    expect(ok[0]!.result!.status).toBe('started');
    for (const r of results.filter((x) => x.error)) {
      expectCallError(r, 'FAILED_PRECONDITION', 'attempt_in_progress_elsewhere');
    }
    const docs = await attemptsCol(q.quizId).get();
    expect(docs.size).toBe(1);
    const seen = (await adminDb().doc(`quizzes/${q.quizId}/phones/${phoneNormOf(id.phone)}`).get()).data()!.seenCounts;
    expect(Object.values(seen)).toEqual([1, 1, 1, 1, 1]);
  });

  it('D3.15 inactive questions are never assigned', async () => {
    const q = await freshQuizQ({ bank: { gk: { active: 3, inactive: 6 }, sci: { active: 2, inactive: 4 } } });
    const r = await startOk(q.slug, identity());
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect([...att.questionIds].sort()).toEqual(['gk-1', 'gk-2', 'gk-3', 'sci-1', 'sci-2']);
  });

  it('D3.16 shuffleOptions false -> canonical option order', async () => {
    const q = await freshQuizQ({
      overrides: { display: { shuffleOptions: false, autoSubmitAfterSwitches: 0, tabWarningText: {} } },
    });
    const r = await startOk(q.slug, identity());
    const att = await attemptDoc(q.quizId, r.attemptId);
    for (const qid of att.questionIds as string[]) expect(att.optionOrder[qid]).toEqual([0, 1, 2, 3]);
    const views = await walkQuestions(r);
    for (const v of views) expect(v.options).toEqual(q.bank.get(v.id)!.options.en);
  });

  it('D3.17 windowId: window-opened quiz -> current window id; manual open (no window) -> null', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    expect((await attemptDoc(q.quizId, r.attemptId)).windowId).toBeNull();

    const w = await setupQuiz(q.owner, { open: 'none' });
    const now = Date.now();
    await seedWindow(w.quizId, 'W', now - 3_600_000, now + 3_600_000, 'Hall A');
    const rw = await startOk(w.slug, identity());
    expect((await attemptDoc(w.quizId, rw.attemptId)).windowId).toBe('W');
  });
});

