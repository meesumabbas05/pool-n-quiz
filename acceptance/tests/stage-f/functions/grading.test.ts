import { Timestamp } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import { adminDb, auditLogs, callFn, expectCallError, expectOk, resetEmulators, type TestUser } from '../../harness/emulators';
import { seedQuiz } from '../../harness/fixtures';
import { attemptDoc, newOwner, quizQConfig, toMs } from '../../stage-d/helpers';

/**
 * F1 fixture (specs/stage-e-f.md): marks 1, negative off, q1..q4 with correctIndex 0,1,2,3.
 *  A submitted: q1->0 (correct), q2->0 (wrong), q3->null, q4 missing      => 1/1/2
 *  B timed_out: q1->0, q2->1, q3->2, q4->3 (all correct)                  => 4/0/0
 *  C in_progress, deadline in the future                                  => untouched
 *  D in_progress, deadline 1 min ago, q1->0                               => expired, then 1/0/3
 *  V void with answers                                                    => untouched
 */
let owner: TestUser;
let quizId: string;
const QIDS = ['q1', 'q2', 'q3', 'q4'];
const DURATION = 60;

async function seedQuestion(id: string, correctIndex: number) {
  const now = Timestamp.now();
  await adminDb()
    .doc(`quizzes/${quizId}/questions/${id}`)
    .set({
      externalId: id,
      categoryId: 'gk',
      text: { en: `Text ${id}`, ur: `متن ${id}` },
      options: { en: ['A', 'B', 'C', 'D'], ur: ['ا', 'ب', 'ج', 'د'] },
      correctIndex,
      image: null,
      active: true,
      importBatchId: null,
      createdAt: now,
      updatedAt: now,
    });
}

const ans = (selectedIndex: number | null, at: number) => ({ selectedIndex, answeredAt: Timestamp.fromMillis(at) });

async function seedAttempt(id: string, status: string, startedAt: number, answers: Record<string, any>, extra: Record<string, unknown> = {}) {
  const deadlineAt = startedAt + DURATION * 1000;
  const finished = status === 'submitted' || status === 'timed_out';
  await adminDb()
    .doc(`quizzes/${quizId}/attempts/${id}`)
    .set({
      candidateKey: `key-${id}`,
      phoneNorm: '923001234567',
      windowId: null,
      language: 'en',
      status,
      attemptTokenHash: `hash-${id}`,
      questionIds: QIDS,
      optionOrder: Object.fromEntries(QIDS.map((q) => [q, [0, 1, 2, 3]])),
      currentIndex: Object.keys(answers).length,
      answers,
      startedAt: Timestamp.fromMillis(startedAt),
      deadlineAt: Timestamp.fromMillis(deadlineAt),
      submittedAt: finished ? Timestamp.fromMillis(Math.min(deadlineAt, startedAt + 30_000)) : null,
      timeTakenSec: finished ? 30 : null,
      correctCount: 0,
      wrongCount: 0,
      unansweredCount: 0,
      tabEvents: [],
      tabSwitchCount: 0,
      tabAwayMs: 0,
      flags: [],
      isRedo: false,
      disqualified: null,
      ...extra,
    });
}

beforeEach(async () => {
  await resetEmulators();
  owner = await newOwner('owner');
  quizId = await seedQuiz(
    adminDb(),
    owner.uid,
    quizQConfig({
      questionsPerAttempt: 4,
      categories: [{ id: 'gk', name: 'General', count: 4 }],
      marksPerQuestion: 1,
      negativeMarking: { enabled: false, penalty: 0.25 },
    }) as any,
  );
  for (const [i, q] of QIDS.entries()) await seedQuestion(q, i);
  const now = Date.now();
  const old = now - 10 * 60_000;
  await seedAttempt('A', 'submitted', old, { q1: ans(0, old + 1000), q2: ans(0, old + 2000), q3: ans(null, old + 3000) });
  await seedAttempt('B', 'timed_out', old, { q1: ans(0, old), q2: ans(1, old), q3: ans(2, old), q4: ans(3, old) }, {
    submittedAt: Timestamp.fromMillis(old + DURATION * 1000),
    timeTakenSec: DURATION,
  });
  await seedAttempt('C', 'in_progress', now - 5000, { q1: ans(0, now - 4000) });
  await seedAttempt('D', 'in_progress', now - DURATION * 1000 - 60_000, { q1: ans(0, now - 100_000) });
  await seedAttempt('V', 'void', old, { q1: ans(0, old), q2: ans(1, old) }, { voidReason: 'test' });
});

const grade = async (user = owner) =>
  expectOk(await callFn<{ graded: number; missingQuestionIds: string[] }>('gradeQuiz', { quizId }, user.idToken));
const counts = (d: any) => [d.correctCount, d.wrongCount, d.unansweredCount];
const results = (d: any) => QIDS.map((q) => d.answers[q]?.result);

describe('F1 gradeQuiz', () => {
  it('F1.1 grades finished attempts (expiring overdue ones first); others untouched', async () => {
    const before = { C: await attemptDoc(quizId, 'C'), V: await attemptDoc(quizId, 'V') };
    const r = await grade();
    expect(r).toEqual({ graded: 3, missingQuestionIds: [] });

    const A = await attemptDoc(quizId, 'A');
    expect(results(A)).toEqual(['correct', 'wrong', 'unanswered', 'unanswered']);
    expect(counts(A)).toEqual([1, 1, 2]);
    expect(A.answers.q4).toBeDefined();
    expect(A.answers.q4.selectedIndex).toBeNull();
    expect(A.answers.q4.answeredAt ?? null).toBeNull();
    expect(A.answers.q4.result).toBe('unanswered');
    expect(A.answers.q1.selectedIndex).toBe(0); // answers kept
    expect(A.answers.q3.selectedIndex).toBeNull();
    expect(A.status).toBe('submitted');

    const B = await attemptDoc(quizId, 'B');
    expect(results(B)).toEqual(['correct', 'correct', 'correct', 'correct']);
    expect(counts(B)).toEqual([4, 0, 0]);
    expect(B.status).toBe('timed_out');

    const D = await attemptDoc(quizId, 'D');
    expect(D.status).toBe('timed_out');
    expect(toMs(D.submittedAt)).toBe(toMs(D.deadlineAt));
    expect(D.timeTakenSec).toBe(DURATION);
    expect(results(D)).toEqual(['correct', 'unanswered', 'unanswered', 'unanswered']);
    expect(counts(D)).toEqual([1, 0, 3]);

    expect(await attemptDoc(quizId, 'C')).toEqual(before.C);
    expect(await attemptDoc(quizId, 'V')).toEqual(before.V);
  });

  it('F1.2 re-run after an answer-key change regrades with the current key, no duplicates', async () => {
    await grade();
    await adminDb().doc(`quizzes/${quizId}/questions/q2`).update({ correctIndex: 0 });
    const r = await grade();
    expect(r.graded).toBe(3);
    const A = await attemptDoc(quizId, 'A');
    expect(counts(A)).toEqual([2, 0, 2]);
    expect(results(A)).toEqual(['correct', 'correct', 'unanswered', 'unanswered']);
    expect(Object.keys(A.answers).sort()).toEqual(QIDS);
    const B = await attemptDoc(quizId, 'B');
    expect(counts(B)).toEqual([3, 1, 0]);
    // idempotent: a third run changes nothing
    const snapshot = { A: await attemptDoc(quizId, 'A'), B: await attemptDoc(quizId, 'B') };
    expect((await grade()).graded).toBe(3);
    for (const id of ['A', 'B'] as const) {
      const now = await attemptDoc(quizId, id);
      expect(counts(now)).toEqual(counts(snapshot[id]));
      expect(results(now)).toEqual(results(snapshot[id]));
    }
  });

  it('F1.3 a question deleted from the bank is graded unanswered and reported once', async () => {
    await adminDb().doc(`quizzes/${quizId}/questions/q3`).delete();
    const r = await grade();
    expect(r.graded).toBe(3);
    expect(r.missingQuestionIds).toEqual(['q3']);
    const B = await attemptDoc(quizId, 'B');
    expect(results(B)).toEqual(['correct', 'correct', 'unanswered', 'correct']);
    expect(counts(B)).toEqual([3, 0, 1]);
    expect(B.answers.q3.selectedIndex).toBe(2); // the answer itself is kept
    const A = await attemptDoc(quizId, 'A');
    expect(counts(A)).toEqual([1, 1, 2]);
  });

  it('F1.4 non-owner -> not_owner, signed-out -> unauthenticated; audit quiz_graded', async () => {
    const other: TestUser = await newOwner('other');
    expectCallError(await callFn('gradeQuiz', { quizId }, other.idToken), 'PERMISSION_DENIED', 'not_owner');
    expectCallError(await callFn('gradeQuiz', { quizId }), 'UNAUTHENTICATED', 'unauthenticated');
    expectCallError(await callFn('gradeQuiz', { quizId: 'nope' }, owner.idToken), 'NOT_FOUND', 'quiz_not_found');
    expect((await attemptDoc(quizId, 'A')).answers.q1.result).toBeUndefined();
    await grade();
    const logs = await auditLogs({ action: 'quiz_graded' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ quizId, actorUid: owner.uid });
    expect(logs[0]!.after).toMatchObject({ graded: 3 });
  });

  it('F1.5 gradedAt set on graded attempts only', async () => {
    const t0 = Date.now();
    await grade();
    for (const id of ['A', 'B', 'D']) {
      const d = await attemptDoc(quizId, id);
      expect(d.gradedAt, id).toBeInstanceOf(Timestamp);
      expect(Math.abs(toMs(d.gradedAt)! - t0)).toBeLessThan(30_000);
    }
    for (const id of ['C', 'V']) expect((await attemptDoc(quizId, id)).gradedAt ?? null).toBeNull();
  });
});
