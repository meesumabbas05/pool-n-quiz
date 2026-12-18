import { deleteApp, getApps, initializeApp } from 'firebase-admin/app'
import { afterEach, describe, expect, it } from 'vitest'
import { db } from '../../src/lib/firebase.js'

// Production bug (2026-12-18, live project): firebase-functions creates a *named* admin app while
// verifying a callable's auth token, before our handler runs. db() used to initialise the default
// app only when no app at all existed, so on a live server every callable failed with app/no-app.
describe('db()', () => {
  afterEach(async () => {
    await Promise.all(getApps().map((a) => deleteApp(a)))
  })

  it('initialises the default app even when a named app already exists', () => {
    initializeApp({ projectId: 'demo-quiz' }, '__FIREBASE_FUNCTIONS_SDK__')
    expect(() => db()).not.toThrow()
    expect(getApps().some((a) => a.name === '[DEFAULT]')).toBe(true)
  })

  it('reuses an existing default app', () => {
    initializeApp({ projectId: 'demo-quiz' })
    db()
    expect(getApps().filter((a) => a.name === '[DEFAULT]')).toHaveLength(1)
  })
})
