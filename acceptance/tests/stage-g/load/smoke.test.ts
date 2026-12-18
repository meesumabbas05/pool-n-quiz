import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { initializeApp, getApps } from 'firebase-admin/app';
import { getFirestore } from 'firebase-admin/firestore';
import { describe, expect, it } from 'vitest';

const app = fileURLToPath(new URL('../../../../', import.meta.url));
const BASE_URL = 'http://127.0.0.1:5001/demo-quiz/asia-south1';

describe('G3/G6 load smoke on the emulators', () => {
  it('G6.8 seed + 5 candidates through k6: thresholds pass and all 5 submit', { timeout: 300_000 }, () => {
    const seed = spawnSync('node', ['load/seed.mjs'], {
      cwd: app,
      encoding: 'utf8',
      env: { ...process.env, QUESTIONS_PER_CANDIDATE: '20' },
      timeout: 120_000,
    });
    expect(seed.status, seed.stderr).toBe(0);
    const last = seed.stdout.trim().split('\n').pop() ?? '';
    const { slug, quizId } = JSON.parse(last) as { slug: string; quizId: string };
    expect(typeof slug).toBe('string');
    expect(typeof quizId).toBe('string');

    const run = spawnSync('k6', ['run', '--quiet', 'load/k6/attempt.js'], {
      cwd: app,
      encoding: 'utf8',
      env: { ...process.env, BASE_URL, SLUG: slug, VUS: '5', RAMP_SEC: '2', THINK_MS: '50' },
      timeout: 240_000,
    });
    expect(run.status, run.stdout + run.stderr).toBe(0);

    return (async () => {
      if (!getApps().length) initializeApp({ projectId: 'demo-quiz' });
      const snap = await getFirestore().collection(`quizzes/${quizId}/attempts`).get();
      const statuses = snap.docs.map((d) => d.get('status'));
      expect(statuses).toHaveLength(5);
      expect(statuses.every((s) => s === 'submitted')).toBe(true);
      for (const d of snap.docs) expect(Object.keys(d.get('answers') ?? {})).toHaveLength(20);
    })();
  });
});
