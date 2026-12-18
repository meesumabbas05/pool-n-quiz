import type { User } from 'firebase/auth'

/**
 * Re-reads the account and forces a fresh ID token, so `emailVerified` and the token's
 * email_verified / email claims are current (a person who just set their password through the
 * emailed link is verified now), then asks the server to refresh co-admin display flags.
 * Used after the sign-in form and once when a session is restored. Never throws.
 */
export async function refreshSession(
  user: Pick<User, 'reload' | 'getIdToken' | 'displayName'>,
  ensureAdmin: (name: string) => Promise<unknown>,
): Promise<void> {
  try {
    await user.reload()
    await user.getIdToken(true)
  } catch {
    // offline or revoked: carry on with what we have
  }
  await ensureAdmin(user.displayName ?? '').catch(() => undefined)
}
