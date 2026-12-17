// Decides how the admin app connects to Firebase. Pure so it can be tested and reused by
// vite.config.ts (production builds fail when the config is missing).
export const REQUIRED_FIREBASE_ENV = [
  'VITE_FIREBASE_API_KEY',
  'VITE_FIREBASE_AUTH_DOMAIN',
  'VITE_FIREBASE_PROJECT_ID',
  'VITE_FIREBASE_APP_ID',
] as const

type Env = Record<string, unknown>

export function missingFirebaseEnv(env: Env): string[] {
  return REQUIRED_FIREBASE_ENV.filter((k) => typeof env[k] !== 'string' || env[k].trim() === '')
}

export type FirebaseSetup = {
  config: { apiKey: string; authDomain?: string; projectId: string; appId?: string }
  emulators: boolean
}

/**
 * Emulator mode exists only in dev (`dev` = import.meta.env.DEV) and is on there unless
 * VITE_USE_EMULATORS=false. Production always needs the real VITE_FIREBASE_* values and
 * throws a clear error otherwise; it never falls back to demo credentials.
 */
export function resolveFirebaseSetup(env: Env, dev: boolean): FirebaseSetup {
  const emulators = dev && env.VITE_USE_EMULATORS !== 'false'
  if (emulators) {
    return {
      emulators,
      config: {
        apiKey: (env.VITE_FIREBASE_API_KEY as string) || 'demo-key',
        projectId: (env.VITE_FIREBASE_PROJECT_ID as string) || 'demo-quiz',
      },
    }
  }
  const missing = missingFirebaseEnv(env)
  if (missing.length > 0) {
    throw new Error(`Missing Firebase configuration: set ${missing.join(', ')} (see .env.example).`)
  }
  return {
    emulators: false,
    config: {
      apiKey: env.VITE_FIREBASE_API_KEY as string,
      authDomain: env.VITE_FIREBASE_AUTH_DOMAIN as string,
      projectId: env.VITE_FIREBASE_PROJECT_ID as string,
      appId: env.VITE_FIREBASE_APP_ID as string,
    },
  }
}
