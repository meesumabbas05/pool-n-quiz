// Firebase Web SDK setup for the admin app (lazily loaded /admin chunk): the shared app and functions
// client plus Auth and Firestore, which the candidate page never loads.
import { connectAuthEmulator, getAuth } from 'firebase/auth'
import { connectFirestoreEmulator, getFirestore } from 'firebase/firestore'
import { app, emulatorBuild, functions, setup } from '../firebase-core.js'

export { app, functions }
export const auth = getAuth(app)
export const firestore = getFirestore(app)

if (emulatorBuild && setup.emulators) {
  connectAuthEmulator(auth, 'http://127.0.0.1:9099', { disableWarnings: true })
  connectFirestoreEmulator(firestore, '127.0.0.1', 8080)
}
