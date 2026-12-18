// Sanity checks for the shared emulator harness (not a spec case).
import { describe, expect, it } from 'vitest';
import { adminDb, callFn, clearAuth, clearFirestore, httpFn, newUser } from '../harness/emulators';

describe('harness', () => {
  it('Auth emulator signUp returns uid and idToken; clearAuth works', async () => {
    const u = await newUser('harness');
    expect(u.uid).toMatch(/\S+/);
    expect(u.idToken.split('.')).toHaveLength(3);
    await clearAuth();
  });

  it('Admin SDK writes and clearFirestore removes data', async () => {
    await adminDb().doc('harness/x').set({ a: 1 });
    expect((await adminDb().doc('harness/x').get()).data()).toEqual({ a: 1 });
    await clearFirestore();
    expect((await adminDb().doc('harness/x').get()).exists).toBe(false);
  });

  it('functions emulator is reachable (health)', async () => {
    const res = await httpFn('health');
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
  });

  it('callFn returns a structured error for a missing function', async () => {
    const res = await callFn('doesNotExist', {});
    expect(res.result).toBeUndefined();
    expect(res.error).toBeDefined();
  });
});
