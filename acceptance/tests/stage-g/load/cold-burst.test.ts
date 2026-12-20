import { FieldValue } from 'firebase-admin/firestore';
// Runs first in test:g (alphabetical), on a freshly started emulator.
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';

const app = fileURLToPath(new URL('../../../../', import.meta.url));
const BASE_URL = 'http://127.0.0.1:5001/demo-quiz/asia-south1';
const ABC = 'abcdefghijklmnopqrstuvwxyz';
const word = (n: number) => ABC[Math.floor(n / 26) % 26]!.toUpperCase() + ABC[n % 26]! + 'an';

async function call(name: string, data: unknown) {
  const res = await fetch(`${BASE_URL}/${name}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ data }),
  });
  return { http: res.status, body: (await res.json()) as { result?: any; error?: any } };
}

describe('G7.3 cold burst', () => {
  it('30 simultaneous first starts all get started and the quiz gets locked', { timeout: 240_000 }, async () => {
    const seed = spawnSync('node', ['load/seed.mjs'], { cwd: app, encoding: 'utf8', timeout: 120_000 });
    expect(seed.status, seed.stderr).toBe(0);
    const { slug, quizId } = JSON.parse(seed.stdout.trim().split('\n').pop() ?? '') as { slug: string; quizId: string };

    const pub = await call('getQuizPublic', { slug });
    expect(pub.http, JSON.stringify(pub.body)).toBe(200);
    const language = (pub.body.result.languages as string[])[0];

    const results = await Promise.all(
      Array.from({ length: 30 }, (_, i) =>
        call('startAttempt', {
          slug,
          language,
          name: `Burst${word(i)}`,
          fatherName: `Father${word(i)}`,
          phone: `030071${String(100000 + i).slice(1)}`,
          dob: '2010-05-15', // Stage I §I3: dob is required
        }),
      ),
    );
    const bad = results.filter((r) => r.http !== 200 || r.body.result?.status !== 'started');
    expect(bad.map((r) => JSON.stringify(r.body).slice(0, 200))).toEqual([]);

    if (!getApps().length) initializeApp({ projectId: 'demo-quiz' });
    const db = getFirestore();
    const atts = await db.collection(`quizzes/${quizId}/attempts`).get();
    expect(atts.size).toBe(30);
    // lockedAt is set after commit; allow a moment for the last write.
    let locked = false;
    for (let t = 0; t < 20 && !locked; t++) {
      locked = (await db.doc(`quizzes/${quizId}`).get()).get('lockedAt') != null;
      if (!locked) await new Promise((r) => setTimeout(r, 250));
    }
    expect(locked).toBe(true);
  });

  it('G7.7 racing identical starts for an existing candidate give exactly one started', { timeout: 240_000 }, async () => {
    const seed = spawnSync('node', ['load/seed.mjs'], { cwd: app, encoding: 'utf8', timeout: 120_000 });
    expect(seed.status, seed.stderr).toBe(0);
    const { slug, quizId } = JSON.parse(seed.stdout.trim().split('\n').pop() ?? '') as { slug: string; quizId: string };
    const language = ((await call('getQuizPublic', { slug })).body.result.languages as string[])[0];
    if (!getApps().length) initializeApp({ projectId: 'demo-quiz' });
    const db = getFirestore();
    const who = { slug, language, name: 'Racer', fatherName: 'Fatherof', phone: '03009876543', dob: '2010-05-15' };

    const first = await call('startAttempt', who);
    expect(first.body.result?.status, JSON.stringify(first.body)).toBe('started');
    let toVoid = first.body.result.attemptId as string;

    for (let trial = 0; trial < 8; trial++) {
      await db.doc(`quizzes/${quizId}/attempts/${toVoid}`).update({ status: 'void', rejectedPending: false });
      // §D11.1: a void uses up the attempt, so the admin also grants one more (void + extra attempt)
      const key = (await db.doc(`quizzes/${quizId}/attempts/${toVoid}`).get()).data()!.candidateKey as string;
      await db.doc(`quizzes/${quizId}/candidates/${key}`).set({ extraAttemptsGranted: FieldValue.increment(1) }, { merge: true });
      const rs = await Promise.all([call('startAttempt', who), call('startAttempt', who), call('startAttempt', who)]);
      const started = rs.filter((r) => r.body.result?.status === 'started');
      const elsewhere = rs.filter((r) => r.body.error?.details?.code === 'attempt_in_progress_elsewhere');
      expect(started.length, `trial ${trial}: ${rs.map((r) => JSON.stringify(r.body).slice(0, 120)).join(' | ')}`).toBe(1);
      expect(elsewhere.length).toBe(2);
      const live = await db.collection(`quizzes/${quizId}/attempts`).where('status', '==', 'in_progress').get();
      expect(live.size, `trial ${trial}`).toBe(1);
      toVoid = started[0]!.body.result.attemptId as string;
    }
  });
});
