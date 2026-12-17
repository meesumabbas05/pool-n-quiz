// Firebase app + callable functions client, shared by the candidate page and the admin app.
// Only firebase/app and firebase/functions are imported here: the candidate page must never load Auth or
// Firestore (Stage E, E1). Emulators are used only by the dev server and `--mode emulator` builds (see
// .env.example); production builds need the real VITE_FIREBASE_* values and refuse to start without them.
import { initializeApp } from 'firebase/app'
import { connectFunctionsEmulator, getFunctions } from 'firebase/functions'
import { resolveFirebaseSetup } from './admin/firebase-env.js'

// Constant-false in production builds, so everything emulator-related is tree-shaken out.
export const emulatorBuild = import.meta.env.MODE === 'emulator' || import.meta.env.DEV
export const setup = resolveFirebaseSetup(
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
export const functions = getFunctions(app, 'asia-south1')

if (emulatorBuild && setup.emulators) {
  connectFunctionsEmulator(functions, '127.0.0.1', 5001)
}
