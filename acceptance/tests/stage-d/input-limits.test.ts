import { describe, expect, it } from 'vitest';
import { callFn, expectCallError, expectOk } from '../harness/emulators';
import { attemptDoc, cand, errorCodes, freshQuizQ, identity, start, startOk, tok } from './helpers';

// Contract §D0b (added with commit 1a4e81d). Candidate functions are public: odd input must
// give a clean error code, never `internal`.
describe('D7 input limits (§D0b)', () => {
  it('D7.1 identity length and type limits on startAttempt', async () => {
    const q = await freshQuizQ();
    const cases: [Record<string, unknown>, string][] = [
      [{ name: 'n'.repeat(101) }, 'name_too_long'],
      [{ fatherName: 'f'.repeat(101) }, 'father_name_too_long'],
      [{ phone: '0333' + '1'.repeat(40) }, 'phone_invalid'],
      [{ email: 'a'.repeat(250) + '@x.co' }, 'email_invalid'],
      [{ name: 42 }, 'type_invalid'],
      [{ phone: { n: 1 } }, 'type_invalid'],
    ];
    for (const [over, code] of cases) {
      const res = await start(q.slug, { ...identity(), ...(over as any) });
      expectCallError(res, 'INVALID_ARGUMENT', 'validation_failed');
      expect(errorCodes(res)).toContain(code);
    }
    // exactly 100 characters is fine
    expectOk(await start(q.slug, identity({ name: 'n'.repeat(100) })));
  });

  it('D7.2 odd slug / token / index values never give internal', async () => {
    const q = await freshQuizQ();
    for (const slug of [123, null, { a: 1 }, 'x'.repeat(101)]) {
      const res = await cand('startAttempt', { slug, language: 'en', ...identity() });
      expect(res.error?.status).not.toBe('INTERNAL');
    }
    // a non-string token on start is ignored (fresh start succeeds)
    expectOk(await start(q.slug, identity(), { attemptId: 5, attemptToken: { x: 1 } }));
    const r = await startOk(q.slug, identity());
    const t = tok(r);
    expectCallError(await cand('getCurrentQuestion', { attemptId: t.attemptId, attemptToken: 7 }), 'PERMISSION_DENIED', 'bad_token');
    expectCallError(await cand('getCurrentQuestion', { attemptId: 'x'.repeat(201), attemptToken: t.attemptToken }), 'PERMISSION_DENIED', 'bad_token');
    expectCallError(await cand('saveAnswer', { ...t, questionIndex: 0, selectedIndex: 1.5 }), 'INVALID_ARGUMENT', 'selected_invalid');
    expectCallError(await cand('saveAnswer', { ...t, questionIndex: '0', selectedIndex: 1 }), 'FAILED_PRECONDITION', 'not_current_question');
  });

  it('D7.3 tab events: types checked, away time capped (the 200-event storage cap is a review item: the rate limit stops a test reaching it)', async () => {
    const q = await freshQuizQ();
    const r = await startOk(q.slug, identity());
    const t = tok(r);
    for (const bad of [{ leftAt: 'a', returnedAt: 2 }, { leftAt: -1, returnedAt: 2 }, { leftAt: 1, returnedAt: 1e14 }, { leftAt: NaN, returnedAt: 1 }]) {
      const res = await cand('logTabEvent', { ...t, ...bad });
      expectCallError(res, 'INVALID_ARGUMENT', 'validation_failed');
    }
    // one huge away period is capped at the quiz duration
    expectOk(await cand('logTabEvent', { ...t, leftAt: 0, returnedAt: 9e12 }));
    const d1 = await attemptDoc(q.quizId, r.attemptId);
    const durMs = (q.config as any).durationSec * 1000;
    expect(d1.tabAwayMs).toBe(durMs);
    expect(d1.tabEvents[0].awayMs).toBe(durMs);
  });

  it('D7.4 admin limits: window label and closeAfterHours', async () => {
    const q = await freshQuizQ({ open: 'none' });
    const now = Date.now();
    expectCallError(
      await callFn('saveWindow', { quizId: q.quizId, window: { label: 'L'.repeat(101), startAt: now, endAt: now + 1000 } }, q.owner.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    expectCallError(
      await callFn('saveWindow', { quizId: q.quizId, window: { label: 'ok', startAt: 'soon', endAt: now + 1000 } }, q.owner.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    const e = expectCallError(
      await callFn('setManualState', { quizId: q.quizId, state: 'open', closeAfterHours: 721 }, q.owner.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    expect(e.details.errors).toContainEqual({ field: 'closeAfterHours', code: 'close_after_invalid' });
    expectOk(await callFn('setManualState', { quizId: q.quizId, state: 'open', closeAfterHours: 720 }, q.owner.idToken));
  });
});
