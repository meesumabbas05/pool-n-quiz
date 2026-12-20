import { describe, expect, it } from 'vitest';
import { callFn, expectCallError, expectOk } from '../harness/emulators';
import {
  attemptDoc,
  cand,
  SID,
  displayedOptions,
  expectNoForbiddenKeys,
  freshQuizQ,
  identity,
  saveAnswer,
  seenCandidateResults,
  setDeadline,
  startOk,
  tok,
  toMs,
  type Token,
} from './helpers';

const withoutServerNow = (r: any) => {
  const { serverNow: _ignored, ...rest } = r;
  return rest;
};

async function started(opts: Parameters<typeof freshQuizQ>[0] = {}) {
  const q = await freshQuizQ(opts);
  const r = await startOk(q.slug, identity());
  return { q, r, t: tok(r) };
}

describe('D4 taking the quiz', () => {
  it('D4.1 saveAnswer stores the canonical index of the chosen display option and returns the next question', async () => {
    const { q, r, t } = await started();
    const before = await attemptDoc(q.quizId, r.attemptId);
    const q0 = before.questionIds[0] as string;
    const order0: number[] = before.optionOrder[q0];
    // choose a display position whose canonical index differs, so display vs canonical storage is distinguishable
    const pick = order0.findIndex((c, d) => c !== d) >= 0 ? order0.findIndex((c, d) => c !== d) : 2;
    const res = expectOk(await saveAnswer(t, 0, pick));
    expect(res.status).toBe('in_progress');
    expect(res.questionIndex).toBe(1);
    expect(res.questionCount).toBe(5);
    expect(res.deadlineAt).toBe(r.deadlineAt);
    expect(typeof res.serverNow).toBe('number');
    expect(res.question.id).toBe(before.questionIds[1]);
    expect(res.question.options).toEqual(displayedOptions(q.bank, before, res.question.id));
    const after = await attemptDoc(q.quizId, r.attemptId);
    expect(after.currentIndex).toBe(1);
    expect(after.answers[q0].selectedIndex).toBe(order0[pick]);
    // the displayed text the candidate chose is the stored canonical option
    expect(q.bank.get(q0)!.options.en![after.answers[q0].selectedIndex]).toBe(r.question.options[pick]);
    expect(after.answers[q0].answeredAt ?? null).not.toBeNull();
  });

  it('D4.2 idempotent retry of the previous answer; other indexes/answers -> not_current_question', async () => {
    const { q, r, t } = await started();
    const first = expectOk(await saveAnswer(t, 0, 1));
    const retry = expectOk(await saveAnswer(t, 0, 1));
    expect(withoutServerNow(retry)).toEqual(withoutServerNow(first));
    expect((await attemptDoc(q.quizId, r.attemptId)).currentIndex).toBe(1);
    expectCallError(await saveAnswer(t, 0, 3), 'FAILED_PRECONDITION', 'not_current_question');
    expectCallError(await saveAnswer(t, 0, null), 'FAILED_PRECONDITION', 'not_current_question');
    expectCallError(await saveAnswer(t, 3, 0), 'FAILED_PRECONDITION', 'not_current_question');
    expectCallError(await saveAnswer(t, 2, 0), 'FAILED_PRECONDITION', 'not_current_question');
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.currentIndex).toBe(1);
    expect(Object.keys(att.answers)).toEqual([att.questionIds[0]]);
    expect(att.answers[att.questionIds[0]].selectedIndex).toBe(att.optionOrder[att.questionIds[0]][1]);
  });

  it('D4.3 null answer stored as null; out-of-range selectedIndex -> selected_invalid', async () => {
    const { q, r, t } = await started();
    for (const bad of [4, -1]) {
      expectCallError(await saveAnswer(t, 0, bad), 'INVALID_ARGUMENT', 'selected_invalid');
    }
    expect((await attemptDoc(q.quizId, r.attemptId)).currentIndex).toBe(0);
    const res = expectOk(await saveAnswer(t, 0, null));
    expect(res.questionIndex).toBe(1);
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.answers[att.questionIds[0]]).toBeDefined();
    expect(att.answers[att.questionIds[0]].selectedIndex).toBeNull();
    // idempotent retry of a skip
    expect(withoutServerNow(expectOk(await saveAnswer(t, 0, null)))).toEqual(withoutServerNow(res));
  });

  it('D4.4 last question -> last_answered; submit sets submittedAt/timeTakenSec; second submit idempotent', async () => {
    const { q, r, t } = await started();
    for (let i = 0; i < 4; i++) expect(expectOk(await saveAnswer(t, i, i % 4)).status).toBe('in_progress');
    expect(expectOk(await saveAnswer(t, 4, 0))).toEqual({ status: 'last_answered' });
    // retry of the last answer returns the same response
    expect(expectOk(await saveAnswer(t, 4, 0))).toEqual({ status: 'last_answered' });
    expect(expectOk(await cand('submitAttempt', t))).toEqual({ status: 'submitted', submissionId: SID });
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.status).toBe('submitted');
    expect(Object.keys(att.answers)).toHaveLength(5);
    const submittedAt = toMs(att.submittedAt)!;
    const startedAt = toMs(att.startedAt)!;
    expect(submittedAt).toBeGreaterThanOrEqual(startedAt);
    expect(Math.abs(submittedAt - Date.now())).toBeLessThan(30_000);
    expect(Number.isInteger(att.timeTakenSec)).toBe(true);
    expect(att.timeTakenSec).toBeGreaterThanOrEqual(0);
    expect(att.timeTakenSec).toBeLessThanOrEqual(60);
    expect(att.timeTakenSec).toBe(Math.min(60, Math.ceil((submittedAt - startedAt) / 1000)));
    expect(expectOk(await cand('submitAttempt', t))).toEqual({ status: 'submitted', submissionId: SID });
    expect(toMs((await attemptDoc(q.quizId, r.attemptId)).submittedAt)).toBe(submittedAt);
  });

  it('D4.5 wrong token or unknown attempt -> bad_token on every D4 function', async () => {
    const { q, r, t } = await started();
    const bads: Token[] = [
      { attemptId: t.attemptId, attemptToken: t.attemptToken + 'x' },
      { attemptId: t.attemptId, attemptToken: '' },
      { attemptId: 'no-such-attempt', attemptToken: t.attemptToken },
    ];
    for (const bad of bads) {
      expectCallError(await cand('getCurrentQuestion', bad), 'PERMISSION_DENIED', 'bad_token');
      expectCallError(await cand('saveAnswer', { ...bad, questionIndex: 0, selectedIndex: 0 }), 'PERMISSION_DENIED', 'bad_token');
      expectCallError(await cand('submitAttempt', bad), 'PERMISSION_DENIED', 'bad_token');
      expectCallError(await cand('logTabEvent', { ...bad, leftAt: 1000, returnedAt: 2000 }), 'PERMISSION_DENIED', 'bad_token');
    }
    const att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.status).toBe('in_progress');
    expect(att.currentIndex).toBe(0);
    expect(att.tabSwitchCount).toBe(0);
  });

  it('D4.6 past deadline + 10 s -> deadline_passed and timed_out, answer not stored; within grace -> accepted', async () => {
    const q = await freshQuizQ();
    const r1 = await startOk(q.slug, identity());
    expectOk(await saveAnswer(tok(r1), 0, 0));
    await setDeadline(q.quizId, r1.attemptId, Date.now() - 11_000);
    expectCallError(await saveAnswer(tok(r1), 1, 0), 'FAILED_PRECONDITION', 'deadline_passed');
    const a1 = await attemptDoc(q.quizId, r1.attemptId);
    expect(a1.status).toBe('timed_out');
    expect(a1.answers[a1.questionIds[1]]).toBeUndefined();
    expect(Object.keys(a1.answers)).toHaveLength(1);
    expect(a1.currentIndex).toBe(1);

    const r2 = await startOk(q.slug, identity());
    await setDeadline(q.quizId, r2.attemptId, Date.now() - 5_000);
    const ok = expectOk(await saveAnswer(tok(r2), 0, 3));
    expect(ok.status).toBe('in_progress');
    const a2 = await attemptDoc(q.quizId, r2.attemptId);
    expect(a2.status).toBe('in_progress');
    expect(a2.answers[a2.questionIds[0]].selectedIndex).toBe(a2.optionOrder[a2.questionIds[0]][3]);
  });

  it('D4.7 after finishing: saveAnswer -> attempt_finished; getCurrentQuestion -> { status } only', async () => {
    const { r, t } = await started();
    expectOk(await saveAnswer(t, 0, 0));
    expect(expectOk(await cand('submitAttempt', t))).toEqual({ status: 'submitted', submissionId: SID });
    expectCallError(await saveAnswer(t, 1, 0), 'FAILED_PRECONDITION', 'attempt_finished');
    const g = expectOk(await cand('getCurrentQuestion', t));
    expect(g.status).toBe('submitted');
    expect(g.question).toBeUndefined();
    expect(g.questionIndex).toBeUndefined();
    expect(g.questionCount).toBeUndefined();
    expect(JSON.stringify(g)).not.toContain(r.question.text);
    expectCallError(
      await cand('logTabEvent', { ...t, leftAt: 1000, returnedAt: 2000 }),
      'FAILED_PRECONDITION',
      'attempt_finished',
    );
  });

  it('D4.7b getCurrentQuestion while in progress returns the current question', async () => {
    const { q, r, t } = await started();
    const g0 = expectOk(await cand('getCurrentQuestion', t));
    expect(g0.status).toBe('in_progress');
    expect(g0.questionIndex).toBe(0);
    expect(g0.questionCount).toBe(5);
    expect(g0.deadlineAt).toBe(r.deadlineAt);
    expect(typeof g0.serverNow).toBe('number');
    expect(g0.question).toEqual(r.question);
    const s1 = expectOk(await saveAnswer(t, 0, 0));
    const g1 = expectOk(await cand('getCurrentQuestion', t));
    expect(g1.questionIndex).toBe(1);
    expect(g1.question).toEqual(s1.question);
    expect((await attemptDoc(q.quizId, r.attemptId)).currentIndex).toBe(1);
  });

  it('D4.8 logTabEvent counts, away time, auto-submit after N switches', async () => {
    const { q, r, t } = await started();
    expect(expectOk(await cand('logTabEvent', { ...t, leftAt: 1000, returnedAt: 4000 }))).toEqual({
      tabSwitchCount: 1,
      autoSubmitted: false,
    });
    let att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.tabSwitchCount).toBe(1);
    expect(att.tabAwayMs).toBe(3000);
    expect(att.tabEvents).toHaveLength(1);
    expect(toMs(att.tabEvents[0].leftAt)).toBe(1000);
    expect(toMs(att.tabEvents[0].returnedAt)).toBe(4000);
    expect(att.tabEvents[0].awayMs).toBe(3000);

    expect(expectOk(await cand('logTabEvent', { ...t, leftAt: 9000, returnedAt: 5000 }))).toEqual({
      tabSwitchCount: 2,
      autoSubmitted: false,
    });
    att = await attemptDoc(q.quizId, r.attemptId);
    expect(att.tabSwitchCount).toBe(2);
    expect(att.tabAwayMs).toBe(3000);
    expect(att.tabEvents[1].awayMs).toBe(0);
    expect(att.status).toBe('in_progress');

    // autoSubmitAfterSwitches 2
    const auto = await freshQuizQ({
      overrides: { display: { shuffleOptions: true, autoSubmitAfterSwitches: 2, tabWarningText: {} } },
    });
    const ra = await startOk(auto.slug, identity());
    const ta = tok(ra);
    expect(expectOk(await cand('logTabEvent', { ...ta, leftAt: 1000, returnedAt: 2000 }))).toEqual({
      tabSwitchCount: 1,
      autoSubmitted: false,
    });
    expect((await attemptDoc(auto.quizId, ra.attemptId)).status).toBe('in_progress');
    expect(expectOk(await cand('logTabEvent', { ...ta, leftAt: 3000, returnedAt: 3500 }))).toEqual({
      tabSwitchCount: 2,
      autoSubmitted: true,
      submissionId: SID, // Stage I4: a response that reports the attempt finished carries the ID
    });
    const aa = await attemptDoc(auto.quizId, ra.attemptId);
    expect(aa.status).toBe('submitted');
    expect(aa.flags).toContain('auto_submitted_switches');
    expect(toMs(aa.submittedAt)).not.toBeNull();
    expect(aa.tabSwitchCount).toBe(2);
    expect(aa.tabAwayMs).toBe(1500);
    expectCallError(await saveAnswer(ta, 0, 0), 'FAILED_PRECONDITION', 'attempt_finished');
  });

  it('D4.9 no candidate response in this file contained correctIndex/correct/result(s)/score/answers', async () => {
    // A full flow, then a sweep of every successful candidate result recorded by cand() in this file.
    const { t } = await started();
    expectOk(await cand('getCurrentQuestion', t));
    for (let i = 0; i < 5; i++) expectOk(await saveAnswer(t, i, i === 2 ? null : 1));
    expectOk(await cand('logTabEvent', { ...t, leftAt: 1, returnedAt: 2 }));
    expectOk(await cand('getCurrentQuestion', t));
    expectOk(await cand('submitAttempt', t));
    expectOk(await cand('getCurrentQuestion', t));
    expectOk(await cand('submitAttempt', t));
    const fns = new Set(seenCandidateResults.map((x) => x.fn));
    for (const fn of ['startAttempt', 'getCurrentQuestion', 'saveAnswer', 'submitAttempt', 'logTabEvent']) {
      expect(fns.has(fn), `${fn} was exercised`).toBe(true);
    }
    for (const { fn, result } of seenCandidateResults) expectNoForbiddenKeys(result, fn);
  });
});
