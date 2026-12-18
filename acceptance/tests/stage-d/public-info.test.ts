import { describe, expect, it } from 'vitest';
import { adminDb, expectCallError, expectOk } from '../harness/emulators';
import { cand, freshQuizQ, seedWindow, setupQuiz } from './helpers';

const PUBLIC_KEYS = [
  'durationSec',
  'languages',
  'open',
  'questionsPerAttempt',
  'quizId',
  'tabWarningText',
  'title',
  'windowLabel',
].sort();

describe('D2 getQuizPublic', () => {
  it('D2.1 returns exactly the listed fields; open true when manually open; closed quiz open false', async () => {
    const q = await freshQuizQ();
    const r = expectOk(await cand('getQuizPublic', { slug: q.slug }));
    expect(Object.keys(r).sort()).toEqual(PUBLIC_KEYS);
    expect(r).toEqual({
      quizId: q.quizId,
      title: 'Quiz Q',
      languages: ['en', 'ur'],
      open: true,
      windowLabel: null,
      durationSec: 60,
      questionsPerAttempt: 5,
      tabWarningText: q.config.display.tabWarningText,
    });
    const s = JSON.stringify(r);
    expect(s).not.toContain(q.owner.uid);
    expect(s).not.toContain('EN text'); // no question content

    const closed = await setupQuiz(q.owner, { open: 'none' });
    const rc = expectOk(await cand('getQuizPublic', { slug: closed.slug }));
    expect(rc.open).toBe(false);
    expect(rc.windowLabel).toBeNull();
    expect(rc.quizId).toBe(closed.quizId);
  });

  it('D2.2 archived or unknown slug -> quiz_not_found; current window label reported', async () => {
    const q = await freshQuizQ();
    expectCallError(await cand('getQuizPublic', { slug: 'no-such-quiz-xyz' }), 'NOT_FOUND', 'quiz_not_found');

    // Open it first (setManualState), then archive it directly: archived wins over open.
    const archived = await setupQuiz(q.owner);
    await adminDb().doc(`quizzes/${archived.quizId}`).update({ archived: true });
    expect((await adminDb().doc(`quizzes/${archived.quizId}`).get()).data()!.archived).toBe(true);
    expectCallError(await cand('getQuizPublic', { slug: archived.slug }), 'NOT_FOUND', 'quiz_not_found');

    const win = await setupQuiz(q.owner, { open: 'none' });
    const now = Date.now();
    await seedWindow(win.quizId, 'W1', now - 3_600_000, now + 3_600_000, 'Hall A');
    await seedWindow(win.quizId, 'W0', now - 7 * 86_400_000, now - 6 * 86_400_000, 'Old hall');
    const r = expectOk(await cand('getQuizPublic', { slug: win.slug }));
    expect(r.open).toBe(true);
    expect(r.windowLabel).toBe('Hall A');
  });
});
