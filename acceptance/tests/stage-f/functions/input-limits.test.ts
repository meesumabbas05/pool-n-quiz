import { describe, expect, it } from 'vitest';
import { callFn, expectCallError, expectOk } from '../../harness/emulators';
import { freshQuizQ, identity, startOk, type QuizSetup } from '../../stage-d/helpers';

// Stage F contract §F0 (input limits). Admin callables must never answer `internal` on odd input.
const admin = (q: QuizSetup, fn: string, data: Record<string, unknown>) => callFn(fn, { quizId: q.quizId, ...data }, q.owner.idToken);
const codes = (r: any) => (r.error?.details?.errors ?? []).map((e: any) => e.code).concat(r.error?.details?.code ?? []);

describe('F0 input limits', () => {
  it('F0.1 malformed ids give the matching not-found code, never internal', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    for (const attemptId of ['..a', '__x__.y', 'x'.repeat(201), 5, `otherQuiz.${r.attemptId.split('.')[1]}`]) {
      const res = await admin(q, 'voidAttempt', { attemptId, reason: 'test' });
      expect(res.error?.status, JSON.stringify(res.error)).not.toBe('INTERNAL');
      expect(codes(res).some((c: string) => c === 'attempt_not_found' || c === 'type_invalid')).toBe(true);
    }
    for (const candidateKey of ['..', '__k__', 'k'.repeat(201)]) {
      expectCallError(await admin(q, 'grantExtraAttempt', { candidateKey }), 'NOT_FOUND', 'candidate_not_found');
    }
    const bad = await callFn('gradeQuiz', { quizId: '__q__' }, q.owner.idToken);
    expect(bad.error?.status).not.toBe('INTERNAL');
  });

  it('F0.2 note / reason length, decision enum and types', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    expect(codes(await admin(q, 'voidAttempt', { attemptId: r.attemptId, reason: 'r'.repeat(501) }))).toContain('reason_too_long');
    expect(codes(await admin(q, 'voidAttempt', { attemptId: r.attemptId, reason: 42 }))).toContain('type_invalid');
    expect(codes(await admin(q, 'decidePending', { attemptId: r.attemptId, decision: 'maybe' }))).toContain('decision_invalid');
    expect(codes(await admin(q, 'setDisqualified', { target: { attemptId: r.attemptId }, disqualified: 'yes', reason: 'x' }))).toContain('type_invalid');
    expectCallError(await admin(q, 'setDisqualified', { target: { attemptId: r.attemptId, candidateKey: 'k' }, disqualified: true, reason: 'x' }), 'INVALID_ARGUMENT', 'validation_failed');
    // exactly 500 is fine
    expectOk(await admin(q, 'voidAttempt', { attemptId: r.attemptId, reason: 'r'.repeat(500) }));
  });
});
