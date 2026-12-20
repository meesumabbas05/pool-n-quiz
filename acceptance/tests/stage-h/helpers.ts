/** Stage H helpers: owner / co-admin / stranger fixtures, direct co-admin seeding, Firestore REST reads as a user. */
import { FieldValue, Timestamp } from 'firebase-admin/firestore';
import { expect } from 'vitest';
import { HOSTS, PROJECT_ID, adminAuth, adminDb, auditLogs, resetEmulators, type CallResult, type TestUser } from '../harness/emulators';
import { newOwner, setupQuiz, type QuizSetup } from '../stage-d/helpers';

export type Cast = { owner: TestUser; co: TestUser; stranger: TestUser; q: QuizSetup };

export const approvalRules = { rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' } };

/**
 * Seed the H1 co-admin fields directly (Admin SDK), as addQuizAdmin would leave them.
 * Used where a test is about access checks, not about addQuizAdmin itself.
 */
export async function seedCoAdmins(quizId: string, ownerUid: string, users: { uid: string; email: string }[]): Promise<void> {
  const coAdmins: Record<string, unknown> = {};
  for (const u of users) coAdmins[u.uid] = { email: u.email.toLowerCase(), addedAt: Timestamp.now(), addedBy: ownerUid };
  await adminDb()
    .doc(`quizzes/${quizId}`)
    .update({ adminUids: users.map((u) => u.uid), coAdmins });
}

/** Remove a co-admin directly (Admin SDK), leaving the data as removeQuizAdmin would. */
export async function unseedCoAdmin(quizId: string, uid: string): Promise<void> {
  await adminDb()
    .doc(`quizzes/${quizId}`)
    .update({ adminUids: FieldValue.arrayRemove(uid), [`coAdmins.${uid}`]: FieldValue.delete() });
}

/**
 * Fresh emulators; owner, co-admin and stranger (all signed up, with admins docs); quiz Q open, co-admin seeded.
 * H6: the co-admin's and the stranger's emails are verified (fresh tokens); the owner's is not, as the owner branch needs no verification.
 */
export async function freshCast(opts: { coAdminSeeded?: boolean; overrides?: Record<string, any> } = {}): Promise<Cast> {
  await resetEmulators();
  const owner = await newOwner('owner');
  const co = await verify(await newOwner('co'));
  const stranger = await verify(await newOwner('stranger'));
  const q = await setupQuiz(owner, { overrides: opts.overrides ?? approvalRules });
  if (opts.coAdminSeeded ?? true) await seedCoAdmins(q.quizId, owner.uid, [co]);
  return { owner, co, stranger, q };
}

export async function quizData(quizId: string): Promise<Record<string, any>> {
  const snap = await adminDb().doc(`quizzes/${quizId}`).get();
  expect(snap.exists, `quizzes/${quizId} should exist`).toBe(true);
  return snap.data()!;
}

/** adminUids of a quiz, treating a missing field as []. */
export async function adminUidsOf(quizId: string): Promise<string[]> {
  return ((await quizData(quizId)).adminUids ?? []) as string[];
}

export async function auditCount(): Promise<number> {
  return (await adminDb().collection('auditLog').get()).size;
}

export async function auditBy(actorUid: string, filter: { action?: string; quizId?: string } = {}) {
  return (await auditLogs(filter)).filter((l) => l.actorUid === actorUid);
}

/** validation_failed with exactly this field error among details.errors. */
export function expectFieldError(res: CallResult, field: string, code: string): void {
  expect(res.result, `expected validation_failed ${field}/${code}, got ${JSON.stringify(res.result)}`).toBeUndefined();
  expect(res.error?.status, JSON.stringify(res.error)).toBe('INVALID_ARGUMENT');
  expect(res.error?.details?.code).toBe('validation_failed');
  expect(res.error?.details?.errors).toContainEqual({ field, code });
}

/** Sign up a user with no email (anonymous) on the Auth emulator; its ID token has no email claim. */
export async function anonymousUser(): Promise<{ uid: string; idToken: string }> {
  const res = await fetch(`http://${HOSTS.auth}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ returnSecureToken: true }),
  });
  const body: any = await res.json();
  if (!res.ok) throw new Error(`anonymous signUp failed: ${JSON.stringify(body)}`);
  return { uid: body.localId, idToken: body.idToken };
}

/** Sign in with email + password on the Auth emulator (fresh ID token). */
export async function signIn(email: string, password = 'password123'): Promise<string> {
  const res = await fetch(`http://${HOSTS.auth}/identitytoolkit.googleapis.com/v1/accounts:signInWithPassword?key=fake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const body: any = await res.json();
  if (!res.ok) throw new Error(`signIn(${email}) failed: ${JSON.stringify(body)}`);
  return body.idToken;
}

// ---------- Firestore REST as a signed-in user (rules apply: the app's firestore.rules in the emulator) ----------

const docsBase = () => `http://${HOSTS.firestore}/v1/projects/${PROJECT_ID}/databases/(default)/documents`;

/** GET a document as the user; returns the HTTP status (200 allowed, 403 refused). */
export async function restGet(path: string, idToken: string): Promise<number> {
  const res = await fetch(`${docsBase()}/${path}`, { headers: { Authorization: `Bearer ${idToken}` } });
  await res.text();
  return res.status;
}

/** Run `quizzes where adminUids array-contains uid` as the user; returns status and matched doc ids. */
export async function restListCoAdminQuizzes(uid: string, idToken: string): Promise<{ status: number; ids: string[] }> {
  const res = await fetch(`${docsBase()}:runQuery`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${idToken}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      structuredQuery: {
        from: [{ collectionId: 'quizzes' }],
        where: { fieldFilter: { field: { fieldPath: 'adminUids' }, op: 'ARRAY_CONTAINS', value: { stringValue: uid } } },
      },
    }),
  });
  const body: any = await res.json().catch(() => null);
  const ids = Array.isArray(body)
    ? body.filter((r: any) => r.document).map((r: any) => String(r.document.name).split('/').pop()!)
    : [];
  return { status: res.status, ids };
}

// ---------- H6: verified email ----------

/** Mark the user's email verified (Auth emulator via Admin SDK), then sign in again so idToken carries email_verified: true. */
export async function verify<T extends TestUser>(user: T, password = 'password123'): Promise<T> {
  await adminAuth().updateUser(user.uid, { emailVerified: true });
  user.idToken = await signIn(user.email, password);
  expect(tokenClaims(user.idToken).email_verified).toBe(true);
  return user;
}

/** Decoded (unverified) payload of an ID token. */
export function tokenClaims(idToken: string): Record<string, any> {
  const part = idToken.split('.')[1] ?? '';
  return JSON.parse(Buffer.from(part, 'base64url').toString('utf8'));
}

/** Ask the Auth emulator to "send" a password-reset email (as the client's sendPasswordResetEmail does). */
export async function sendPasswordReset(email: string): Promise<void> {
  const res = await fetch(`http://${HOSTS.auth}/identitytoolkit.googleapis.com/v1/accounts:sendOobCode?key=fake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ requestType: 'PASSWORD_RESET', email }),
  });
  if (!res.ok) throw new Error(`sendOobCode(${email}) failed: ${res.status} ${await res.text()}`);
}

/** Latest oobCode of this type the Auth emulator "sent" to this email. */
export async function latestOobCode(email: string, requestType = 'PASSWORD_RESET'): Promise<string> {
  const res = await fetch(`http://${HOSTS.auth}/emulator/v1/projects/${PROJECT_ID}/oobCodes`);
  const body: any = await res.json();
  const codes = ((body?.oobCodes ?? []) as any[]).filter(
    (c) => String(c.email).toLowerCase() === email.toLowerCase() && c.requestType === requestType,
  );
  if (codes.length === 0) throw new Error(`no ${requestType} oobCode for ${email}: ${JSON.stringify(body)}`);
  return codes[codes.length - 1].oobCode;
}
export const latestResetCode = (email: string) => latestOobCode(email, 'PASSWORD_RESET');

/** Complete the set-password link: what the inbox owner does. */
export async function completePasswordReset(email: string, newPassword: string): Promise<void> {
  await sendPasswordReset(email);
  const oobCode = await latestResetCode(email);
  const res = await fetch(`http://${HOSTS.auth}/identitytoolkit.googleapis.com/v1/accounts:resetPassword?key=fake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ oobCode, newPassword }),
  });
  if (!res.ok) throw new Error(`resetPassword(${email}) failed: ${res.status} ${await res.text()}`);
}

// ---------- H7: raw Identity Toolkit calls a squatter could make ----------

const idtk = (op: string) => `http://${HOSTS.auth}/identitytoolkit.googleapis.com/v1/accounts:${op}?key=fake`;

export type RawResult = { ok: boolean; status: number; body: any };
async function post(url: string, body: unknown, form = false): Promise<RawResult> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json' },
    body: form ? new URLSearchParams(body as Record<string, string>).toString() : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: any = text;
  try {
    parsed = JSON.parse(text);
  } catch {
    /* keep text */
  }
  return { ok: res.ok, status: res.status, body: parsed };
}

/** Self-register with email + password; keeps the refresh token too. */
export async function signUpWithRefresh(email: string, password: string) {
  const r = await post(idtk('signUp'), { email, password, returnSecureToken: true });
  if (!r.ok) throw new Error(`signUp(${email}) failed: ${JSON.stringify(r.body)}`);
  return { uid: r.body.localId as string, email, idToken: r.body.idToken as string, refreshToken: r.body.refreshToken as string };
}

/** Exchange a refresh token for a new ID token (securetoken API on the Auth emulator). */
export async function refreshIdToken(refreshToken: string): Promise<{ ok: boolean; idToken?: string; refreshToken?: string; body: any }> {
  const r = await post(
    `http://${HOSTS.auth}/securetoken.googleapis.com/v1/token?key=fake`,
    { grant_type: 'refresh_token', refresh_token: refreshToken },
    true,
  );
  return { ok: r.ok, idToken: r.body?.id_token, refreshToken: r.body?.refresh_token, body: r.body };
}

/** accounts:update with an ID token (e.g. change the account email). */
export function updateAccount(idToken: string, fields: Record<string, unknown>): Promise<RawResult> {
  return post(idtk('update'), { idToken, returnSecureToken: true, ...fields });
}

/** Verify the account's current email through the emulator's VERIFY_EMAIL oobCode (what clicking the link does). */
export async function verifyEmailViaLink(idToken: string, email: string): Promise<RawResult> {
  const sent = await post(idtk('sendOobCode'), { requestType: 'VERIFY_EMAIL', idToken });
  if (!sent.ok) return sent;
  const oobCode = await latestOobCode(email, 'VERIFY_EMAIL');
  return post(idtk('update'), { oobCode });
}
