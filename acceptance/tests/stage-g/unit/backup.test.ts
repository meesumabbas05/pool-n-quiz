import { describe, expect, it } from 'vitest';
// @ts-ignore: app source outside this package
import { runFirestoreExport } from '../../../../functions/src/backup.ts';

type Req = { name: string; outputUriPrefix: string; collectionIds: string[] };
function fakeClient(fail?: Error) {
  const calls: Req[] = [];
  return {
    calls,
    async exportDocuments(req: Req) {
      calls.push(req);
      if (fail) throw fail;
      return [{ name: 'operations/1' }];
    },
  };
}
const NOW = new Date('2026-12-17T20:30:00Z'); // 01:30 on 18 Dec in Karachi

describe('G4/G6 runFirestoreExport', () => {
  it('G6.1 skips without calling the client when no bucket is set', async () => {
    for (const b of [undefined, '', '   ']) {
      const c = fakeClient();
      await expect(runFirestoreExport(c, 'p1', b, NOW)).resolves.toEqual({ status: 'skipped' });
      expect(c.calls).toHaveLength(0);
    }
  });

  it('G6.2 exports the whole database to a dated folder in Asia/Karachi time', async () => {
    const c = fakeClient();
    const r = await runFirestoreExport(c, 'quiz-prod', 'quiz-backups', NOW);
    expect(r).toEqual({ status: 'started', outputUriPrefix: 'gs://quiz-backups/firestore/2026-12-18' });
    expect(c.calls).toEqual([
      {
        name: 'projects/quiz-prod/databases/(default)',
        outputUriPrefix: 'gs://quiz-backups/firestore/2026-12-18',
        collectionIds: [],
      },
    ]);
  });

  it('G6.3 uses the Karachi date just before midnight UTC+5 too', async () => {
    const c = fakeClient();
    const r = await runFirestoreExport(c, 'p', 'b-1', new Date('2026-12-31T18:59:59Z'));
    expect(r).toEqual({ status: 'started', outputUriPrefix: 'gs://b-1/firestore/2026-12-31' });
  });

  it('G6.4 accepts a gs:// prefix and a trailing slash', async () => {
    for (const b of ['gs://quiz-backups', 'gs://quiz-backups/']) {
      const c = fakeClient();
      await runFirestoreExport(c, 'p', b, NOW);
      expect(c.calls[0]?.outputUriPrefix).toBe('gs://quiz-backups/firestore/2026-12-18');
    }
  });

  it('G6.5 rejects invalid bucket names without calling the client', async () => {
    for (const b of ['quiz-backups/', 'Quiz_Backups', 'ab', 'a/b', '-bad', 'bad-', 'x'.repeat(64), 'gs://', 'bucket name']) {
      const c = fakeClient();
      await expect(runFirestoreExport(c, 'p', b, NOW)).rejects.toThrow();
      expect(c.calls).toHaveLength(0);
    }
  });

  it('G6.6 lets a client error propagate', async () => {
    const c = fakeClient(new Error('permission denied'));
    await expect(runFirestoreExport(c, 'p', 'quiz-backups', NOW)).rejects.toThrow('permission denied');
  });
});
