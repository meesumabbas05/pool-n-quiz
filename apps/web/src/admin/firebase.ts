// Firebase Web SDK setup (modular imports). Lives in the lazily loaded /admin chunk.
// Emulators are used only by the dev server and `--mode emulator` builds (see .env.example); production builds need
// the real VITE_FIREBASE_* values and refuse to start without them.
import { initializeApp } from 'firebase/app'
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore'
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions'
import { resolveFirebaseSetup } from './firebase-env.js'

// Constant-false in production builds, so everything emulator-related is tree-shaken out.
const emulatorBuild = import.meta.env.MODE === 'emulator' || import.meta.env.DEV
const setup = resolveFirebaseSetup(
  {
    VITE_FIREBASE_API_KEY: import.meta.env.VITE_FIREBASE_API_KEY,
    VITE_FIREBASE_AUTH_DOMAIN: import.meta.env.VITE_FIREBASE_AUTH_DOMAIN,
    VITE_FIREBASE_PROJECT_ID: import.meta.env.VITE_FIREBASE_PROJECT_ID,
    VITE_FIREBASE_APP_ID: import.meta.env.VITE_FIREBASE_APP_ID,
  },
  emulatorBuild,
  emulatorBuild && import.meta.env.VITE_USE_EMULATORS === 'false',
)

export const app = initializeApp(setup.config)
export const auth = getAuth(app)
export const firestore = getFirestore(app)
export const functions = getFunctions(app, 'asia-south1')

if (emulatorBuild && setup.emulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(firestore, '127.0.0.1', 8080)
  connectFunctionsEmulator(functions, '127.0.0.1', 5001)
}
