import { getApps, initializeApp } from 'firebase-admin/app'
import { getFirestore } from 'firebase-admin/firestore'

export const REGION = 'asia-south1'

/**
 * The Firestore client of the default admin app, initialising that app on first use.
 * Checks for the default app by name: firebase-functions creates its own *named* app while
 * verifying a callable's auth token, so "no apps yet" is not a safe test.
 */
export function db() {
  if (!getApps().some((app) => app.name === '[DEFAULT]')) initializeApp()
  return getFirestore()
}
