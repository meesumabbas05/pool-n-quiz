import { Timestamp } from 'firebase-admin/firestore';
import { beforeEach, describe, expect, it } from 'vitest';
import {
  adminDb,
  auditLogs,
  callFn,
  expectCallError,
  expectOk,
  newUser,
  resetEmulators,
  type TestUser,
} from '../../harness/emulators';
import { seedAdmin, seedQuiz } from '../../harness/fixtures';

let U1: TestUser;
let U2: TestUser;
let quizId: string;

const CONTENT_FIELDS = ['externalId', 'categoryId', 'text', 'options', 'correctIndex', 'image', 'active'] as const;
const content = (d: Record<string, any> | undefined) =>
  d ? Object.fromEntries(CONTENT_FIELDS.map((k) => [k, d[k]])) : undefined;

type PQ = {
  externalId: string | null;
  categoryId: string;
  text: Record<string, string>;
  options: Record<string, string[]>;
  correctIndex: number;
  image: string | null;
  active: boolean;
  sourceRow: number;
};

function pq(externalId: string | null, categoryId: string, n: number, over: Partial<PQ> = {}): PQ {
  return {
    externalId,
    categoryId,
    text: { en: `Question ${n}`, ur: `سوال ${n}` },
    options: { en: [`A${n}`, `B${n}`, `C${n}`], ur: [`ا${n}`, `ب${n}`, `ج${n}`] },
    correctIndex: 1,
    image: null,
    active: true,
    sourceRow: n + 1,
    ...over,
  };
}

const MAPPING = { question_id: { column: 0 }, category: { column: 1 }, question_en: { column: 2 } };

function importPayload(questions: PQ[], onExisting: 'update' | 'skip' = 'skip', extra: Record<string, unknown> = {}) {
  return {
    quizId,
    fileName: 'bank.csv',
    mapping: MAPPING,
    rowsTotal: questions.length,
    problemCount: 0,
    onExisting,
    questions,
    ...extra,
  };
}

const qCol = () => adminDb().collection(`quizzes/${quizId}/questions`);
const qDoc = async (id: string) => (await qCol().doc(id).get()).data();
const batchDoc = async (id: string) => (await adminDb().doc(`quizzes/${quizId}/importBatches/${id}`).get()).data();

async function importOk(questions: PQ[], onExisting: 'update' | 'skip' = 'skip') {
  return expectOk(
    await callFn<{ batchId: string; created: number; updated: number; skipped: number }>(
      'importQuestions',
      importPayload(questions, onExisting),
      U1.idToken,
    ),
  );
}

beforeEach(async () => {
  await resetEmulators();
  U1 = await newUser('u1');
  U2 = await newUser('u2');
  const db = adminDb();
  await seedAdmin(db, U1, 'Ali');
  await seedAdmin(db, U2, 'Bilal');
  quizId = await seedQuiz(db, U1.uid, {
    questionsPerAttempt: 3,
    categories: [
      { id: 'gk', name: 'General Knowledge', count: 2 },
      { id: 'sci', name: 'Science', count: 1 },
    ],
    languages: ['en', 'ur'],
  });
});

describe('C2 importQuestions', () => {
  it('C2.1 imports 3 questions (2 with externalId, 1 generated), batch doc and audit entry', async () => {
    const qs = [pq('GK-1', 'gk', 1), pq(null, 'gk', 2), pq('SCI-1', 'sci', 3)];
    const res = await importOk(qs);
    expect(res).toMatchObject({ created: 3, updated: 0, skipped: 0 });
    expect(typeof res.batchId).toBe('string');

    const all = await qCol().get();
    expect(all.size).toBe(3);
    const gk1 = await qDoc('GK-1');
    expect(content(gk1)).toEqual(content(qs[0]));
    expect(gk1!.importBatchId).toBe(res.batchId);
    expect(gk1!.createdAt).toBeInstanceOf(Timestamp);
    expect(gk1!.updatedAt).toBeInstanceOf(Timestamp);
    expect(content(await qDoc('SCI-1'))).toEqual(content(qs[2]));

    const generated = all.docs.filter((d) => d.id !== 'GK-1' && d.id !== 'SCI-1');
    expect(generated).toHaveLength(1);
    const g = generated[0].data();
    expect(g.externalId).toBe(generated[0].id);
    expect(content(g)).toEqual({ ...content(qs[1]), externalId: generated[0].id });
    expect(g.importBatchId).toBe(res.batchId);

    const batch = await batchDoc(res.batchId);
    expect(batch).toBeDefined();
    expect(batch).toMatchObject({
      fileName: 'bank.csv',
      mapping: MAPPING,
      rowsTotal: 3,
      rowsImported: 3,
      problemCount: 0,
      updatedIds: [],
      createdBy: U1.uid,
      undone: false,
    });
    expect([...batch!.createdIds].sort()).toEqual(['GK-1', 'SCI-1', generated[0].id].sort());
    expect(batch!.createdAt).toBeInstanceOf(Timestamp);

    const logs = await auditLogs({ action: 'questions_imported' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorUid: U1.uid, quizId });
  });

  it('C2.1 rowsTotal and problemCount are stored as given', async () => {
    const res = expectOk(
      await callFn(
        'importQuestions',
        importPayload([pq('GK-1', 'gk', 1)], 'skip', { rowsTotal: 5, problemCount: 4, fileName: 'سوالات.xlsx' }),
        U1.idToken,
      ),
    );
    expect(await batchDoc(res.batchId)).toMatchObject({
      rowsTotal: 5,
      problemCount: 4,
      rowsImported: 1,
      fileName: 'سوالات.xlsx',
    });
  });

  it("C2.2 existing id with onExisting 'skip' -> skipped, content unchanged", async () => {
    await importOk([pq('GK-1', 'gk', 1)]);
    const before = await qDoc('GK-1');
    const res = await importOk([pq('GK-1', 'gk', 9, { correctIndex: 2 })], 'skip');
    expect(res).toMatchObject({ created: 0, updated: 0, skipped: 1 });
    expect(await qDoc('GK-1')).toEqual(before);
  });

  it("C2.2 existing id with onExisting 'update' -> updated, content changed, previous stored", async () => {
    const first = await importOk([pq('GK-1', 'gk', 1)]);
    const before = await qDoc('GK-1');
    const changed = pq('GK-1', 'gk', 9, { correctIndex: 2, active: false });
    const res = await importOk([changed], 'update');
    expect(res).toMatchObject({ created: 0, updated: 1, skipped: 0 });
    const after = await qDoc('GK-1');
    expect(content(after)).toEqual(content(changed));
    expect(after!.importBatchId).toBe(res.batchId);

    const batch = await batchDoc(res.batchId);
    expect(batch).toMatchObject({ createdIds: [], updatedIds: ['GK-1'], rowsImported: 1 });
    const prev = (await adminDb().doc(`quizzes/${quizId}/importBatches/${res.batchId}/previous/GK-1`).get()).data();
    expect(prev).toBeDefined();
    expect(content(prev)).toEqual(content(before));
    expect(first.batchId).not.toBe(res.batchId);
  });

  it('C2.3 categoryId not in quiz -> validation_failed questions[0]; nothing written', async () => {
    const err = expectCallError(
      await callFn('importQuestions', importPayload([pq('X-1', 'history', 1), pq('GK-1', 'gk', 2)]), U1.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    const fields = (err.details.errors as { field: string }[]).map((e) => e.field);
    expect(fields).toContain('questions[0]');
    expect(fields).not.toContain('questions[1]');
    expect((await qCol().get()).size).toBe(0);
    expect((await adminDb().collection(`quizzes/${quizId}/importBatches`).get()).size).toBe(0);
    expect(await auditLogs({ action: 'questions_imported' })).toHaveLength(0);
  });

  it('C2.3 option count mismatch across languages -> validation_failed questions[1]', async () => {
    const bad = pq('GK-2', 'gk', 2, { options: { en: ['a', 'b', 'c'], ur: ['x', 'y'] } });
    const err = expectCallError(
      await callFn('importQuestions', importPayload([pq('GK-1', 'gk', 1), bad]), U1.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    expect((err.details.errors as { field: string }[]).map((e) => e.field)).toContain('questions[1]');
    expect((await qCol().get()).size).toBe(0);
  });

  it('C2.3 missing text for an enabled language -> validation_failed', async () => {
    const bad = pq('GK-3', 'gk', 3, { text: { en: 'Only English' } });
    const err = expectCallError(
      await callFn('importQuestions', importPayload([bad]), U1.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    expect((err.details.errors as { field: string }[]).map((e) => e.field)).toContain('questions[0]');
    expect((await qCol().get()).size).toBe(0);
  });

  it('C2.3 other shape problems -> validation_failed (1 option, 7 options, correctIndex out of range)', async () => {
    const shapes = [
      pq('S-1', 'gk', 1, { options: { en: ['a'], ur: ['x'] }, correctIndex: 0 }),
      pq('S-2', 'gk', 2, {
        options: { en: ['1', '2', '3', '4', '5', '6', '7'], ur: ['1', '2', '3', '4', '5', '6', '7'] },
      }),
      pq('S-3', 'gk', 3, { correctIndex: 3 }),
      pq('S-4', 'gk', 4, { correctIndex: -1 }),
    ];
    for (const s of shapes) {
      expectCallError(await callFn('importQuestions', importPayload([s]), U1.idToken), 'INVALID_ARGUMENT', 'validation_failed');
    }
    expect((await qCol().get()).size).toBe(0);
  });

  it('C2.4 2001 questions -> too_many_questions; nothing written', async () => {
    const many = Array.from({ length: 2001 }, (_, i) => pq(`M-${i}`, 'gk', i));
    expectCallError(
      await callFn('importQuestions', importPayload(many), U1.idToken),
      'INVALID_ARGUMENT',
      'too_many_questions',
    );
    expect((await qCol().limit(1).get()).size).toBe(0);
  });

  it('C2.5 non-owner -> not_owner; no auth -> unauthenticated', async () => {
    expectCallError(
      await callFn('importQuestions', importPayload([pq('GK-1', 'gk', 1)]), U2.idToken),
      'PERMISSION_DENIED',
      'not_owner',
    );
    expectCallError(
      await callFn('importQuestions', importPayload([pq('GK-1', 'gk', 1)])),
      'UNAUTHENTICATED',
      'unauthenticated',
    );
    expect((await qCol().get()).size).toBe(0);
  });
});

describe('C2 undoImportBatch', () => {
  it('C2.6 undo deletes created and restores updated; second undo -> already_undone', async () => {
    const original = pq('GK-1', 'gk', 1);
    await importOk([original, pq('SCI-1', 'sci', 2)]);
    const gkBefore = await qDoc('GK-1');
    const sciBefore = await qDoc('SCI-1');

    const changed = pq('GK-1', 'gk', 7, { correctIndex: 0 });
    const second = await importOk([changed, pq('GK-2', 'gk', 8)], 'update');
    expect(second).toMatchObject({ created: 1, updated: 1, skipped: 0 });
    expect(await qDoc('GK-2')).toBeDefined();

    const res = expectOk(await callFn('undoImportBatch', { quizId, batchId: second.batchId }, U1.idToken));
    expect(res).toEqual({ deleted: 1, restored: 1 });
    expect((await qCol().doc('GK-2').get()).exists).toBe(false);
    expect(content(await qDoc('GK-1'))).toEqual(content(gkBefore));
    expect(content(await qDoc('GK-1'))).toEqual(content(original));
    expect(await qDoc('SCI-1')).toEqual(sciBefore);
    expect((await batchDoc(second.batchId))!.undone).toBe(true);

    const logs = await auditLogs({ action: 'import_undone' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorUid: U1.uid, quizId });

    expectCallError(
      await callFn('undoImportBatch', { quizId, batchId: second.batchId }, U1.idToken),
      'FAILED_PRECONDITION',
      'already_undone',
    );
    expect(await auditLogs({ action: 'import_undone' })).toHaveLength(1);
  });

  it('C2.6 undo of a create-only batch deletes its questions; non-owner -> not_owner', async () => {
    const b = await importOk([pq('GK-1', 'gk', 1), pq(null, 'sci', 2)]);
    expectCallError(
      await callFn('undoImportBatch', { quizId, batchId: b.batchId }, U2.idToken),
      'PERMISSION_DENIED',
      'not_owner',
    );
    expect((await qCol().get()).size).toBe(2);
    expect(expectOk(await callFn('undoImportBatch', { quizId, batchId: b.batchId }, U1.idToken))).toEqual({
      deleted: 2,
      restored: 0,
    });
    expect((await qCol().get()).size).toBe(0);
  });
});

describe('C2 saveQuestion', () => {
  const base = () => {
    const { sourceRow: _s, ...q } = pq(null, 'gk', 1);
    return q;
  };

  it('C2.7 create without ids -> generated id, externalId set to it, audit question_saved', async () => {
    const res = expectOk(await callFn<{ questionId: string }>('saveQuestion', { quizId, question: base() }, U1.idToken));
    expect(typeof res.questionId).toBe('string');
    expect(res.questionId.length).toBeGreaterThan(0);
    const d = await qDoc(res.questionId);
    expect(d).toBeDefined();
    expect(content(d)).toEqual({ ...content(base()), externalId: res.questionId });
    const logs = await auditLogs({ action: 'question_saved' });
    expect(logs).toHaveLength(1);
    expect(logs[0]).toMatchObject({ actorUid: U1.uid, quizId });
  });

  it('C2.7 create with externalId -> stored under that id', async () => {
    const res = expectOk(
      await callFn<{ questionId: string }>('saveQuestion', { quizId, question: { ...base(), externalId: 'MAN-1' } }, U1.idToken),
    );
    expect(res.questionId).toBe('MAN-1');
    expect((await qDoc('MAN-1'))!.externalId).toBe('MAN-1');
  });

  it('C2.7 edit existing -> overwritten', async () => {
    await importOk([pq('GK-1', 'gk', 1)]);
    const edited = {
      ...base(),
      questionId: 'GK-1',
      externalId: 'GK-1',
      text: { en: 'Edited', ur: 'ترمیم' },
      options: { en: ['p', 'q'], ur: ['r', 's'] },
      correctIndex: 0,
      categoryId: 'sci',
    };
    const res = expectOk(await callFn<{ questionId: string }>('saveQuestion', { quizId, question: edited }, U1.idToken));
    expect(res.questionId).toBe('GK-1');
    const { questionId: _q, ...expected } = edited;
    expect(content(await qDoc('GK-1'))).toEqual(content(expected));
    expect((await qCol().get()).size).toBe(1);
  });

  it('C2.7 invalid question -> validation_failed; nothing written', async () => {
    expectCallError(
      await callFn('saveQuestion', { quizId, question: { ...base(), categoryId: 'nope' } }, U1.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    expectCallError(
      await callFn('saveQuestion', { quizId, question: { ...base(), options: { en: ['a', 'b'], ur: ['a'] } } }, U1.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    expect((await qCol().get()).size).toBe(0);
  });

  it('C2.7 non-owner -> not_owner', async () => {
    expectCallError(await callFn('saveQuestion', { quizId, question: base() }, U2.idToken), 'PERMISSION_DENIED', 'not_owner');
  });
});

describe('C2 setQuestionActive', () => {
  beforeEach(async () => {
    await importOk([pq('GK-1', 'gk', 1)]);
  });

  it('C2.8 deactivate -> active false, audit question_deactivated; reactivate -> question_activated', async () => {
    expect(expectOk(await callFn('setQuestionActive', { quizId, questionId: 'GK-1', active: false }, U1.idToken))).toEqual({
      ok: true,
    });
    expect((await qDoc('GK-1'))!.active).toBe(false);
    const d = await auditLogs({ action: 'question_deactivated' });
    expect(d).toHaveLength(1);
    expect(d[0]).toMatchObject({ actorUid: U1.uid, quizId });

    expectOk(await callFn('setQuestionActive', { quizId, questionId: 'GK-1', active: true }, U1.idToken));
    expect((await qDoc('GK-1'))!.active).toBe(true);
    expect(await auditLogs({ action: 'question_activated' })).toHaveLength(1);
  });

  it('C2.8 unknown question -> NOT_FOUND / question_not_found', async () => {
    expectCallError(
      await callFn('setQuestionActive', { quizId, questionId: 'nope', active: false }, U1.idToken),
      'NOT_FOUND',
      'question_not_found',
    );
  });

  it('C2.8 non-owner -> not_owner', async () => {
    expectCallError(
      await callFn('setQuestionActive', { quizId, questionId: 'GK-1', active: false }, U2.idToken),
      'PERMISSION_DENIED',
      'not_owner',
    );
    expect((await qDoc('GK-1'))!.active).toBe(true);
  });
});

// Added with the contract's input limits (contract commit 6d46d9a).
describe('C2.9 input limits and types', () => {
  const codesOf = (err: { details?: Record<string, unknown> }) =>
    ((err.details?.errors as { field: string; code: string }[]) ?? []).map((e) => `${e.code}@${e.field}`);

  it('C2.9 oversized question content -> validation_failed with the specific code at questions[i]', async () => {
    const cases: [PQ, string][] = [
      [pq('L-1', 'gk', 1, { text: { en: 'x'.repeat(2001), ur: 'ok' } }), 'text_too_long@questions[0]'],
      [pq('L-2', 'gk', 2, { options: { en: ['a', 'y'.repeat(501), 'c'], ur: ['x', 'y', 'z'] } }), 'option_too_long@questions[0]'],
      [pq('L-3', 'gk', 3, { image: 'i'.repeat(1001) }), 'image_too_long@questions[0]'],
    ];
    for (const [q, code] of cases) {
      const err = expectCallError(
        await callFn('importQuestions', importPayload([q]), U1.idToken),
        'INVALID_ARGUMENT',
        'validation_failed',
      );
      expect(codesOf(err)).toContain(code);
    }
    // exactly at the limits is fine
    const edge = pq('L-OK', 'gk', 9, { text: { en: 'x'.repeat(2000), ur: 'ok' }, image: 'i'.repeat(1000) });
    expectOk(await callFn('importQuestions', importPayload([edge]), U1.idToken));
  });

  it('C2.9 wrong JS types -> validation_failed type_invalid; nothing written', async () => {
    const bad: unknown[] = [
      { ...pq('T-1', 'gk', 1), active: 'yes' },
      { ...pq('T-2', 'gk', 2), correctIndex: '1' },
      { ...pq('T-3', 'gk', 3), text: { en: 5, ur: 'x' } },
      { ...pq('T-4', 'gk', 4), options: { en: 'a,b,c', ur: ['x', 'y', 'z'] } },
    ];
    for (const q of bad) {
      const err = expectCallError(
        await callFn('importQuestions', importPayload([q as PQ]), U1.idToken),
        'INVALID_ARGUMENT',
        'validation_failed',
      );
      expect(codesOf(err).some((c) => c.startsWith('type_invalid@'))).toBe(true);
    }
    const top: Record<string, unknown>[] = [
      { onExisting: 'replace' },
      { fileName: 'f'.repeat(201) },
      { rowsTotal: -1 },
      { mapping: { not_a_field: { column: 0 } } },
    ];
    for (const extra of top) {
      expectCallError(
        await callFn('importQuestions', importPayload([pq('T-9', 'gk', 9)], 'skip', extra), U1.idToken),
        'INVALID_ARGUMENT',
        'validation_failed',
      );
    }
    expect((await qCol().get()).size).toBe(0);
  });

  it('C2.9 saveQuestion applies the same limits', async () => {
    const { sourceRow: _s, ...q } = pq('SQ-1', 'gk', 1, { text: { en: 'x'.repeat(2001), ur: 'ok' } });
    const err = expectCallError(
      await callFn('saveQuestion', { quizId, question: q }, U1.idToken),
      'INVALID_ARGUMENT',
      'validation_failed',
    );
    expect(codesOf(err).some((c) => c.startsWith('text_too_long@'))).toBe(true);
  });
});

describe('C2.10 large import stays within Firestore limits', () => {
  it('C2.10 2000 creates, then 2000 updates of the same ids, then undo', async () => {
    const many = Array.from({ length: 2000 }, (_, i) => pq(`BIG-${i}`, 'gk', i));
    const first = await importOk(many);
    expect(first).toMatchObject({ created: 2000, updated: 0, skipped: 0 });
    const changed = many.map((q) => ({ ...q, correctIndex: 2 }));
    const second = expectOk(
      await callFn<{ batchId: string; created: number; updated: number }>(
        'importQuestions',
        importPayload(changed, 'update'),
        U1.idToken,
      ),
    );
    expect(second).toMatchObject({ created: 0, updated: 2000 });
    expect((await qDoc('BIG-1999'))!.correctIndex).toBe(2);
    const undo = expectOk(
      await callFn<{ deleted: number; restored: number }>('undoImportBatch', { quizId, batchId: second.batchId }, U1.idToken),
    );
    expect(undo).toMatchObject({ deleted: 0, restored: 2000 });
    expect((await qDoc('BIG-1999'))!.correctIndex).toBe(1);
  }, 240_000);
});
