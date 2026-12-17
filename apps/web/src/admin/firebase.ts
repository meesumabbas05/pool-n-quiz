// Firebase Web SDK setup (modular imports). Lives in the lazily loaded /admin chunk.
// Emulators are used only by the dev server (see .env.example); production builds need
// the real VITE_FIREBASE_* values and refuse to start without them.
import { initializeApp } from 'firebase/app'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore'
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions'
import { resolveFirebaseSetup } from './firebase-env.js'

const setup = resolveFirebaseSetup(import.meta.env, import.meta.env.DEV)

export const app = initializeApp(setup.config)
export const auth = getAuth(app)
export const firestore = getFirestore(app)
export const functions = getFunctions(app, 'asia-south1')

if (import.meta.env.DEV && setup.emulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(firestore, '127.0.0.1', 8080)
  connectFunctionsEmulator(functions, '127.0.0.1', 5001)
}
