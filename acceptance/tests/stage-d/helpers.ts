/** Stage D helpers: quiz + bank seeding, candidate calls with forbidden-key scanning, doc access. */
import { createHash } from 'node:crypto';
import { Timestamp, type DocumentData } from 'firebase-admin/firestore';
import { expect } from 'vitest';
import { adminDb, callFn, expectOk, newUser, resetEmulators, type CallResult, type TestUser } from '../harness/emulators';
import { seedAdmin, seedQuiz, uniqueSlug, validConfig } from '../harness/fixtures';

// ---------- forbidden keys (FR-27, FR-33) ----------

export const FORBIDDEN_KEYS = ['correctIndex', 'correct', 'result', 'results', 'score', 'answers'] as const;

/** Paths of every object key anywhere in `v` whose name is forbidden in candidate responses. */
export function forbiddenKeyPaths(v: unknown, path = '$'): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => forbiddenKeyPaths(x, `${path}[${i}]`));
  if (v && typeof v === 'object') {
    return Object.entries(v).flatMap(([k, x]) => [
      ...((FORBIDDEN_KEYS as readonly string[]).includes(k) ? [`${path}.${k}`] : []),
      ...forbiddenKeyPaths(x, `${path}.${k}`),
    ]);
  }
  return [];
}

export function expectNoForbiddenKeys(v: unknown, label = 'response'): void {
  expect(forbiddenKeyPaths(v), `${label} contains forbidden keys`).toEqual([]);
}

/** Every successful candidate-function result seen in this test file (for D4.9-style sweeps). */
export const seenCandidateResults: { fn: string; result: unknown }[] = [];

/** Call a candidate (no-auth) function; every successful result is deep-scanned for forbidden keys. */
export async function cand<T = any>(fn: string, data: unknown): Promise<CallResult<T>> {
  const res = await callFn<T>(fn, data);
  if (res.result !== undefined) {
    seenCandidateResults.push({ fn, result: res.result });
    expectNoForbiddenKeys(res.result, `${fn} result`);
  }
  if (res.error) expectNoForbiddenKeys(res.error.details ?? null, `${fn} error details`);
  return res;
}

// ---------- time values ----------

/** Firestore Timestamp | epoch ms | null → epoch ms | null (stored forms are accepted leniently). */
export function toMs(v: any): number | null {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return v;
  if (v instanceof Timestamp) return v.toMillis();
  if (typeof v.toMillis === 'function') return v.toMillis();
  if (v instanceof Date) return v.getTime();
  if (typeof v._seconds === 'number') return v._seconds * 1000 + Math.round((v._nanoseconds ?? 0) / 1e6);
  throw new Error(`not a time value: ${JSON.stringify(v)}`);
}

/** Write a time value in the same form the app already stores in that field (Timestamp by default, B0). */
export function sameTimeForm(existing: unknown, ms: number): number | Timestamp {
  return typeof existing === 'number' ? ms : Timestamp.fromMillis(ms);
}

// ---------- quiz + bank ----------

export const LANGS = ['en', 'ur'] as const;

export type SeededQuestion = {
  id: string;
  categoryId: string;
  text: Record<string, string>;
  options: Record<string, string[]>;
  correctIndex: number;
  active: boolean;
};

export type BankSpec = Record<string, { active: number; inactive?: number }>;

/** Base config of quiz Q from specs/stage-d.md. */
export function quizQConfig(overrides: Record<string, any> = {}) {
  const base = validConfig(uniqueSlug('qd'));
  return {
    ...base,
    title: 'Quiz Q',
    durationSec: 60,
    questionsPerAttempt: 5,
    categories: [
      { id: 'gk', name: 'General', count: 3 },
      { id: 'sci', name: 'Science', count: 2 },
    ],
    languages: ['en', 'ur'],
    rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
    display: { shuffleOptions: true, autoSubmitAfterSwitches: 0, tabWarningText: { en: 'Stay on this tab', ur: 'اسی ٹیب پر رہیں' } },
    ...overrides,
  };
}

function makeQuestion(id: string, categoryId: string, n: number, active: boolean): SeededQuestion {
  return {
    id,
    categoryId,
    text: { en: `EN text ${id}`, ur: `UR متن ${id}` },
    options: {
      en: [0, 1, 2, 3].map((i) => `EN ${id} option ${i}`),
      ur: [0, 1, 2, 3].map((i) => `UR ${id} جواب ${i}`),
    },
    correctIndex: n % 4,
    active,
  };
}

/** Seed questions (Stage C doc shape) with the Admin SDK. Ids: `<cat>-<n>` active, `<cat>-x<n>` inactive. */
export async function seedBank(quizId: string, spec: BankSpec): Promise<Map<string, SeededQuestion>> {
  const db = adminDb();
  const out = new Map<string, SeededQuestion>();
  const batch = db.batch();
  const now = Timestamp.now();
  for (const [cat, { active, inactive = 0 }] of Object.entries(spec)) {
    const qs = [
      ...Array.from({ length: active }, (_, i) => makeQuestion(`${cat}-${i + 1}`, cat, i, true)),
      ...Array.from({ length: inactive }, (_, i) => makeQuestion(`${cat}-x${i + 1}`, cat, i, false)),
    ];
    for (const q of qs) {
      out.set(q.id, q);
      batch.set(db.doc(`quizzes/${quizId}/questions/${q.id}`), {
        externalId: q.id,
        categoryId: q.categoryId,
        text: q.text,
        options: q.options,
        correctIndex: q.correctIndex,
        image: null,
        active: q.active,
        importBatchId: null,
        createdAt: now,
        updatedAt: now,
      });
    }
  }
  await batch.commit();
  return out;
}

export type QuizSetup = {
  owner: TestUser;
  quizId: string;
  slug: string;
  bank: Map<string, SeededQuestion>;
  config: ReturnType<typeof quizQConfig>;
};

/** Fresh owner (signed up + admins doc). Call after resetEmulators(). */
export async function newOwner(prefix = 'owner'): Promise<TestUser> {
  const u = await newUser(prefix);
  await seedAdmin(adminDb(), u);
  return u;
}

/**
 * Seed quiz Q (or a variant) and its bank. `open: 'manual'` opens it with setManualState (owner),
 * `open: 'none'` leaves manualState null (closed unless a window is seeded).
 * Slugs are unique per call: function instances may cache quizzes by slug/id across emulator resets.
 */
export async function setupQuiz(
  owner: TestUser,
  opts: { overrides?: Record<string, any>; bank?: BankSpec; open?: 'manual' | 'none'; extra?: Record<string, unknown> } = {},
): Promise<QuizSetup> {
  const config = quizQConfig(opts.overrides);
  const quizId = await seedQuiz(adminDb(), owner.uid, { ...config, ...(opts.extra ?? {}) } as any);
  const bank = await seedBank(quizId, opts.bank ?? { gk: { active: 10 }, sci: { active: 6 } });
  if ((opts.open ?? 'manual') === 'manual') {
    expectOk(await callFn('setManualState', { quizId, state: 'open' }, owner.idToken));
  }
  return { owner, quizId, slug: config.slug, bank, config };
}

/** Seed a windows/{id} doc (D1 stored shape) directly. */
export async function seedWindow(quizId: string, id: string, startAt: number, endAt: number, label: string | null = null) {
  await adminDb()
    .doc(`quizzes/${quizId}/windows/${id}`)
    .set({ label, startAt: Timestamp.fromMillis(startAt), endAt: Timestamp.fromMillis(endAt) });
}

export async function freshQuizQ(opts: Parameters<typeof setupQuiz>[1] = {}): Promise<QuizSetup> {
  await resetEmulators();
  const owner = await newOwner();
  return setupQuiz(owner, opts);
}

// ---------- identities ----------

let phoneSeq = 0;
const phoneBase = Math.floor(Math.random() * 5_000_000);
/** A unique valid Pakistani mobile number in local format, e.g. '0333 1234567'. */
export function uniquePhone(): string {
  phoneSeq += 1;
  return `0333 ${String((phoneBase + phoneSeq) % 10_000_000).padStart(7, '0')}`;
}
export function phoneNormOf(local: string): string {
  return '92' + local.replace(/\D/g, '').replace(/^0/, '');
}

export type Identity = { name: string; fatherName: string; phone: string; backupPhone?: string; email?: string; dob?: string };

/** A valid date of birth (Stage I §I3: `dob` is required on every start from typed identity). */
export const DOB = '2010-05-15';

/** Submission ID format (Stage I §I4): `XXXX-XXXX` from SUBMISSION_ID_ALPHABET (no 0, 1, I, L, O). */
export const SUBMISSION_ID_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}-[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$/;
/** Asymmetric matcher for a submissionId in a candidate response (Stage I §I4). */
export const SID = expect.stringMatching(SUBMISSION_ID_RE);
/** A copy of a candidate response without `submissionId` (where Stage I leaves its presence open). */
export function withoutSid<T extends Record<string, any>>(r: T): Omit<T, 'submissionId'> {
  const { submissionId: _sid, ...rest } = r;
  return rest;
}

let nameSeq = 0;
/** ASCII-only identity so normalisation is unambiguous: nameNorm = lowercase letters/digits. */
export function identity(over: Partial<Identity> = {}): Identity {
  nameSeq += 1;
  // letters only: names must be English letters (§D10), so the sequence is spelled a, b, ..., z, ba, bb, ...
  let n = nameSeq, word = '';
  do { word = String.fromCharCode(97 + (n % 26)) + word; n = Math.floor(n / 26); } while (n > 0);
  return { name: `Candidate ${word}`, fatherName: 'Father', phone: uniquePhone(), dob: DOB, ...over };
}

/** Expected candidate key for ASCII identities: sha256 hex of `${phoneNorm}|${nameNorm}|${fatherNorm}`. */
export function expectedKey(phoneNorm: string, nameNorm: string, fatherNorm: string): string {
  return createHash('sha256').update(`${phoneNorm}|${nameNorm}|${fatherNorm}`, 'utf8').digest('hex');
}
export const asciiNorm = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

// ---------- candidate calls ----------

export type QuestionView = { id: string; text: string; options: string[]; image: string | null };
export type StartResult =
  | {
      status: 'started' | 'resumed';
      attemptId: string;
      attemptToken: string;
      deadlineAt: number;
      serverNow: number;
      questionCount: number;
      questionIndex: number;
      question: QuestionView;
      submissionId: string | null;
    }
  | { status: 'pending'; attemptId: string; attemptToken: string; submissionId: string | null };

export function start(slug: string, id: Identity, extra: Record<string, unknown> = {}) {
  return cand<StartResult>('startAttempt', { slug, language: 'en', ...id, ...extra });
}

export async function startOk(slug: string, id: Identity, extra: Record<string, unknown> = {}) {
  const r = expectOk(await start(slug, id, extra));
  return r as Extract<StartResult, { status: 'started' | 'resumed' }>;
}

export type Token = { attemptId: string; attemptToken: string };
export const tok = (r: { attemptId: string; attemptToken: string }): Token => ({
  attemptId: r.attemptId,
  attemptToken: r.attemptToken,
});

export function saveAnswer(t: Token, questionIndex: number, selectedIndex: number | null) {
  return cand('saveAnswer', { ...t, questionIndex, selectedIndex });
}

// ---------- docs ----------

export const attemptsCol = (quizId: string) => adminDb().collection(`quizzes/${quizId}/attempts`);
export async function attemptDoc(quizId: string, attemptId: string): Promise<DocumentData> {
  const snap = await attemptsCol(quizId).doc(attemptId).get();
  expect(snap.exists, `attempt doc quizzes/${quizId}/attempts/${attemptId} should exist`).toBe(true);
  return snap.data()!;
}
export async function setAttempt(quizId: string, attemptId: string, patch: Record<string, unknown>) {
  await attemptsCol(quizId).doc(attemptId).update(patch);
}
/** Move an attempt's deadline to `ms` (kept in the same stored form). */
export async function setDeadline(quizId: string, attemptId: string, ms: number) {
  const d = await attemptDoc(quizId, attemptId);
  await setAttempt(quizId, attemptId, { deadlineAt: sameTimeForm(d.deadlineAt, ms) });
}

/** Options as displayed for question `qid`, computed from the doc's optionOrder (display pos → canonical index). */
export function displayedOptions(bank: Map<string, SeededQuestion>, att: DocumentData, qid: string, lang = 'en'): string[] {
  const order: number[] = att.optionOrder[qid];
  return order.map((c) => bank.get(qid)!.options[lang]![c]!);
}

export function errorCodes(res: CallResult): string[] {
  return ((res.error?.details?.errors ?? []) as { code: string }[]).map((e) => e.code);
}
