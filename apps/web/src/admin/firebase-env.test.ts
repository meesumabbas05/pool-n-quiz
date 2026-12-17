import { describe, expect, it } from 'vitest'
import { missingFirebaseEnv, resolveFirebaseSetup } from './firebase-env.js'

const full = {
  VITE_FIREBASE_API_KEY: 'k',
  VITE_FIREBASE_AUTH_DOMAIN: 'x.firebaseapp.com',
  VITE_FIREBASE_PROJECT_ID: 'p',
  VITE_FIREBASE_APP_ID: 'a',
}

describe('missingFirebaseEnv', () => {
  it('lists unset or blank variables', () => {
    expect(missingFirebaseEnv({})).toHaveLength(4)
    expect(missingFirebaseEnv({ ...full, VITE_FIREBASE_APP_ID: ' ' })).toEqual([
      'VITE_FIREBASE_APP_ID',
    ])
    expect(missingFirebaseEnv(full)).toEqual([])
  })
})

describe('resolveFirebaseSetup', () => {
  it('production: requires real config and never uses emulators', () => {
    expect(() => resolveFirebaseSetup({}, false)).toThrow(/VITE_FIREBASE_API_KEY/)
    const s = resolveFirebaseSetup({ ...full, VITE_USE_EMULATORS: 'true' }, false)
    expect(s.emulators).toBe(false)
    expect(s.config.projectId).toBe('p')
  })

  it('dev: uses emulators with demo config by default', () => {
    const s = resolveFirebaseSetup({}, true)
    expect(s.emulators).toBe(true)
    expect(s.config.projectId).toBe('demo-quiz')
  })

  it('dev with VITE_USE_EMULATORS=false needs real config', () => {
    expect(() => resolveFirebaseSetup({ VITE_USE_EMULATORS: 'false' }, true)).toThrow(
      /VITE_FIREBASE/,
    )
    expect(resolveFirebaseSetup({ ...full, VITE_USE_EMULATORS: 'false' }, true).emulators).toBe(
      false,
    )
  })
})
