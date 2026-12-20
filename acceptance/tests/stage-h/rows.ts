/** Stage H: one representative call per quiz-scoped admin callable (shared by access and H6 tests). */
import { expect } from 'vitest';
import { callFn, expectOk } from '../harness/emulators';
import { pickConfig, uniqueSlug } from '../harness/fixtures';
import { attemptDoc, DOB, identity, seedWindow, start, startOk, type QuizSetup } from '../stage-d/helpers';
import { quizData } from './helpers';

let n = 0;
const next = () => ++n;

export type Row = {
  fn: string;
  /** Build fresh call data (called once per call, so each call has its own target). */
  data: (q: QuizSetup) => Promise<Record<string, unknown>>;
  /** Audit action written by the call (actorUid must be the caller), or null if not checked. */
  action: string | null;
};

async function candidateKeyOf(q: QuizSetup): Promise<string> {
  const r = await startOk(q.slug, identity());
  return (await attemptDoc(q.quizId, r.attemptId)).candidateKey as string;
}

export async function pendingAttempt(q: QuizSetup): Promise<string> {
  const phone = identity().phone;
  await startOk(q.slug, { name: 'First', fatherName: 'Father', phone, dob: DOB });
  const p = expectOk(await start(q.slug, { name: identity().name, fatherName: 'Father', phone, dob: DOB }));
  expect(p.status).toBe('pending');
  return p.attemptId;
}

function question(externalId: string | null) {
  return {
    externalId,
    categoryId: 'gk',
    text: { en: 'Added question', ur: 'سوال' },
    options: { en: ['A', 'B', 'C'], ur: ['ا', 'ب', 'ج'] },
    correctIndex: 1,
    image: null,
    active: true,
  };
}

function importData(q: QuizSetup) {
  const id = `IMP-${next()}`;
  return {
    quizId: q.quizId,
    fileName: 'bank.csv',
    mapping: { question_id: { column: 0 }, category: { column: 1 }, question_en: { column: 2 } },
    rowsTotal: 1,
    problemCount: 0,
    onExisting: 'skip',
    questions: [{ ...question(id), sourceRow: 2 }],
  };
}

export const ROWS: Row[] = [
  {
    fn: 'updateQuiz',
    data: async (q) => ({ quizId: q.quizId, config: { ...pickConfig(await quizData(q.quizId)), title: `Title ${next()}` } }),
    action: 'quiz_updated',
  },
  { fn: 'duplicateQuiz', data: async (q) => ({ quizId: q.quizId, slug: uniqueSlug('hdup') }), action: 'quiz_duplicated' },
  { fn: 'gradeQuiz', data: async (q) => ({ quizId: q.quizId }), action: null },
  { fn: 'importQuestions', data: async (q) => importData(q), action: 'questions_imported' },
  {
    fn: 'undoImportBatch',
    data: async (q) => {
      const b = expectOk(await callFn<{ batchId: string }>('importQuestions', importData(q), q.owner.idToken));
      return { quizId: q.quizId, batchId: b.batchId };
    },
    action: 'import_undone',
  },
  { fn: 'saveQuestion', data: async (q) => ({ quizId: q.quizId, question: question(`SQ-${next()}`) }), action: 'question_saved' },
  {
    fn: 'setQuestionActive',
    data: async (q) => ({ quizId: q.quizId, questionId: `gk-${(next() % 10) + 1}`, active: n % 2 === 0 }),
    action: null,
  },
  {
    fn: 'saveWindow',
    data: async (q) => {
      const startAt = Date.now() + 3_600_000 * (next() + 1);
      return { quizId: q.quizId, window: { label: `w${n}`, startAt, endAt: startAt + 600_000 } };
    },
    action: 'window_saved',
  },
  {
    fn: 'deleteWindow',
    data: async (q) => {
      const windowId = `win-${next()}`;
      const startAt = Date.now() + 86_400_000 * (n + 1);
      await seedWindow(q.quizId, windowId, startAt, startAt + 600_000);
      return { quizId: q.quizId, windowId };
    },
    action: 'window_deleted',
  },
  { fn: 'setManualState', data: async (q) => ({ quizId: q.quizId, state: 'open' }), action: null },
  {
    fn: 'decidePending',
    data: async (q) => ({ quizId: q.quizId, attemptId: await pendingAttempt(q), decision: 'approve' }),
    action: 'pending_approved',
  },
  {
    fn: 'grantExtraAttempt',
    data: async (q) => ({ quizId: q.quizId, candidateKey: await candidateKeyOf(q) }),
    action: 'extra_attempt_granted',
  },
  {
    fn: 'voidAttempt',
    data: async (q) => ({ quizId: q.quizId, attemptId: (await startOk(q.slug, identity())).attemptId, reason: 'test void' }),
    action: 'attempt_voided',
  },
  {
    fn: 'setDisqualified',
    data: async (q) => ({
      quizId: q.quizId,
      target: { attemptId: (await startOk(q.slug, identity())).attemptId },
      disqualified: true,
      reason: 'test dq',
    }),
    action: 'attempt_disqualified',
  },
];
