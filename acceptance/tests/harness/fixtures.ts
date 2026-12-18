/** Shared fixtures for emulator-backed acceptance tests. */

let slugSeq = 0;
/** A slug unique per call (valid per the Stage A slug rule). */
export function uniqueSlug(prefix = 'quiz'): string {
  slugSeq += 1;
  return `${prefix}-${Date.now().toString(36)}-${slugSeq}`;
}

/** Valid quiz config (Stage A base config) with the given slug. */
export function validConfig(slug: string = uniqueSlug()) {
  return {
    title: 'Test',
    slug,
    durationSec: 600,
    questionsPerAttempt: 10,
    categories: [
      { id: 'a', name: 'Fiqh', count: 6 },
      { id: 'b', name: 'Seerah', count: 4 },
    ],
    languages: ['en', 'ur'],
    marksPerQuestion: 1,
    negativeMarking: { enabled: true, penalty: 0.25 },
    rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
    display: { shuffleOptions: true, autoSubmitAfterSwitches: 0, tabWarningText: {} as Record<string, string> },
  };
}

export type QuizConfigInput = ReturnType<typeof validConfig>;

/** The QuizConfig field names (used to compare stored docs with configs). */
export const CONFIG_FIELDS = Object.keys(validConfig('x-x-x')) as (keyof QuizConfigInput)[];

export function pickConfig(doc: Record<string, any>): Record<string, any> {
  const out: Record<string, any> = {};
  for (const k of CONFIG_FIELDS) out[k] = doc[k];
  return out;
}

/**
 * Seed a quiz doc directly with the Admin SDK (Stage B shape), bypassing createQuiz.
 * Returns the quizId.
 */
export async function seedQuiz(
  db: import('firebase-admin/firestore').Firestore,
  ownerUid: string,
  overrides: Partial<QuizConfigInput> & Record<string, unknown> = {},
  quizId?: string,
): Promise<string> {
  const { Timestamp } = await import('firebase-admin/firestore');
  const ref = quizId ? db.collection('quizzes').doc(quizId) : db.collection('quizzes').doc();
  const config = { ...validConfig(), ...overrides };
  const now = Timestamp.now();
  await ref.set({
    ...config,
    ownerUid,
    archived: false,
    lockedAt: null,
    manualState: { state: null, until: null, setAt: null },
    createdAt: now,
    updatedAt: now,
  });
  await db.doc(`slugs/${config.slug}`).set({ quizId: ref.id });
  return ref.id;
}

/** Seed an admins/{uid} doc directly. */
export async function seedAdmin(
  db: import('firebase-admin/firestore').Firestore,
  user: { uid: string; email: string },
  name = 'Admin',
): Promise<void> {
  const { Timestamp } = await import('firebase-admin/firestore');
  await db.doc(`admins/${user.uid}`).set({ name, email: user.email, role: 'creator', createdAt: Timestamp.now() });
}
