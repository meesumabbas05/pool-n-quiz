import type { CallableOptions } from 'firebase-functions/v2/https'

/**
 * D5: App Check is enforced on the candidate callables when ENFORCE_APP_CHECK=true
 * (default off, so the emulators and local development run without it).
 */
export function candidateOptions(
  env: Record<string, string | undefined> = process.env,
): CallableOptions {
  return { enforceAppCheck: env.ENFORCE_APP_CHECK?.trim().toLowerCase() === 'true' }
}
