/**
 * Shared harness for emulator-backed acceptance tests (stages B, C, D, ...).
 * Assumes the emulators were started from the app repo (auth 9099, firestore 8080, functions 5001),
 * unless overridden by env (see HOSTS).
 */
import { getApps, initializeApp, type App } from 'firebase-admin/app';
import { getAuth, type Auth } from 'firebase-admin/auth';
import { getFirestore, type Firestore, type Query } from 'firebase-admin/firestore';
import { expect } from 'vitest';

export const PROJECT_ID = 'demo-quiz';
export const REGION = 'asia-south1';
/**
 * Emulator endpoints. Default to the app's standard ports; override with
 * FIREBASE_AUTH_EMULATOR_HOST, FIRESTORE_EMULATOR_HOST (host:port) and
 * FUNCTIONS_EMULATOR_ORIGIN (e.g. http://127.0.0.1:15001), so these tests can run
 * against emulators on other ports.
 */
const stripScheme = (h: string) => h.replace(/^https?:\/\//, '').replace(/\/$/, '');
export const HOSTS = {
  auth: stripScheme(process.env.FIREBASE_AUTH_EMULATOR_HOST ?? '127.0.0.1:9099'),
  firestore: stripScheme(process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080'),
  functions: stripScheme(process.env.FUNCTIONS_EMULATOR_ORIGIN ?? '127.0.0.1:5001'),
} as const;

// Point the Admin SDK at the emulators (emulators:exec sets these too; keep any existing values).
process.env.FIRESTORE_EMULATOR_HOST ??= HOSTS.firestore;
process.env.FIREBASE_AUTH_EMULATOR_HOST ??= HOSTS.auth;
process.env.GCLOUD_PROJECT ??= PROJECT_ID;

// ---------- Callable functions ----------

export type CallError = { status: string; message: string; details?: any };
export type CallResult<T = any> = { httpStatus: number; result?: T; error?: CallError; raw: unknown };

export function functionUrl(name: string): string {
  return `http://${HOSTS.functions}/${PROJECT_ID}/${REGION}/${name}`;
}

/** Call a v2 onCall function over HTTP using the callable protocol. */
export async function callFn<T = any>(name: string, data: unknown, idToken?: string): Promise<CallResult<T>> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (idToken) headers.Authorization = `Bearer ${idToken}`;
  const res = await fetch(functionUrl(name), { method: 'POST', headers, body: JSON.stringify({ data }) });
  const text = await res.text();
  let body: any;
  try {
    body = JSON.parse(text);
  } catch {
    body = undefined;
  }
  if (body && typeof body === 'object' && 'result' in body) return { httpStatus: res.status, result: body.result, raw: body };
  if (body && typeof body === 'object' && body.error) return { httpStatus: res.status, error: body.error, raw: body };
  return {
    httpStatus: res.status,
    error: { status: `HTTP_${res.status}`, message: `Unexpected response from ${name}: ${text.slice(0, 500)}` },
    raw: text,
  };
}

/** Plain HTTP request to an onRequest function (e.g. `health`). */
export async function httpFn(name: string, init?: RequestInit): Promise<Response> {
  return fetch(functionUrl(name), init);
}

/** Assert a successful callable result and return it. */
export function expectOk<T>(res: CallResult<T>): T {
  expect(res.error, `expected success, got ${JSON.stringify(res.error)}`).toBeUndefined();
  return res.result as T;
}

/** Assert a callable error with the given canonical status (e.g. 'INVALID_ARGUMENT') and details.code. */
export function expectCallError(res: CallResult, status: string, code: string): CallError {
  expect(res.result, `expected error ${status}/${code}, got result ${JSON.stringify(res.result)}`).toBeUndefined();
  expect(res.error, 'expected an error response').toBeDefined();
  expect(res.error!.status).toBe(status);
  expect(res.error!.details?.code).toBe(code);
  return res.error!;
}

// ---------- Auth emulator ----------

export type TestUser = { uid: string; idToken: string; email: string };

/** Create an email/password user through the Auth emulator REST API. */
export async function signUp(email: string, password = 'password123'): Promise<TestUser> {
  const res = await fetch(`http://${HOSTS.auth}/identitytoolkit.googleapis.com/v1/accounts:signUp?key=fake`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password, returnSecureToken: true }),
  });
  const body: any = await res.json();
  if (!res.ok) throw new Error(`signUp(${email}) failed: ${JSON.stringify(body)}`);
  return { uid: body.localId, idToken: body.idToken, email };
}

let userSeq = 0;
/** Sign up a user with a unique email (prefix is for readability only). */
export async function newUser(prefix = 'user'): Promise<TestUser> {
  userSeq += 1;
  return signUp(`${prefix}-${Date.now()}-${userSeq}@example.test`);
}

export async function clearAuth(): Promise<void> {
  const res = await fetch(`http://${HOSTS.auth}/emulator/v1/projects/${PROJECT_ID}/accounts`, { method: 'DELETE' });
  if (!res.ok) throw new Error(`clearAuth failed: ${res.status} ${await res.text()}`);
}

// ---------- Firestore emulator ----------

export async function clearFirestore(): Promise<void> {
  const res = await fetch(
    `http://${HOSTS.firestore}/emulator/v1/projects/${PROJECT_ID}/databases/(default)/documents`,
    { method: 'DELETE' },
  );
  if (!res.ok) throw new Error(`clearFirestore failed: ${res.status} ${await res.text()}`);
}

/** Clear Firestore and Auth emulator data. */
export async function resetEmulators(): Promise<void> {
  await Promise.all([clearFirestore(), clearAuth()]);
}

// ---------- Admin SDK ----------

let app: App | undefined;
function adminApp(): App {
  app ??= getApps().find((a) => a.name === 'acceptance') ?? initializeApp({ projectId: PROJECT_ID }, 'acceptance');
  return app;
}
export function adminDb(): Firestore {
  return getFirestore(adminApp());
}
export function adminAuth(): Auth {
  return getAuth(adminApp());
}

/** All auditLog entries, optionally filtered by action. */
export async function auditLogs(filter: { action?: string; quizId?: string } = {}): Promise<Record<string, any>[]> {
  let q: Query = adminDb().collection('auditLog');
  if (filter.action) q = q.where('action', '==', filter.action);
  if (filter.quizId) q = q.where('quizId', '==', filter.quizId);
  const snap = await q.get();
  return snap.docs.map((d) => d.data());
}

export const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
