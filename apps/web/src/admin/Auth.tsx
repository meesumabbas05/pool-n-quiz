import { useState } from 'preact/hooks'
import {
  createUserWithEmailAndPassword,
  sendPasswordResetEmail,
  signInWithEmailAndPassword,
  updateProfile,
} from 'firebase/auth'
import { ensureAdmin } from './api.js'
import { auth } from './firebase.js'
import { refreshSession } from './session.js'
import { link, navigate } from '../router.js'

function authMessage(err: unknown): string {
  const code = (err as { code?: string }).code ?? ''
  if (code.includes('email-already-in-use')) return 'An account with this email already exists.'
  if (code.includes('weak-password')) return 'Password must be at least 6 characters.'
  if (code.includes('invalid-email')) return 'Enter a valid email address.'
  if (
    code.includes('invalid-credential') ||
    code.includes('wrong-password') ||
    code.includes('user-not-found')
  ) {
    return 'Wrong email or password.'
  }
  if (code.includes('admin-restricted-operation') || code.includes('operation-not-allowed')) {
    return 'New admin accounts are by invitation only. Ask a quiz creator to add your email.'
  }
  if (code.includes('network')) return 'Network problem. Check your connection.'
  return 'Something went wrong. Please try again.'
}

export function SignUp() {
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function submit(e: Event) {
    e.preventDefault()
    if (name.trim() === '') return setError('Enter your name.')
    setBusy(true)
    setError(null)
    try {
      const cred = await createUserWithEmailAndPassword(auth, email, password)
      await updateProfile(cred.user, { displayName: name.trim() })
      await ensureAdmin(name.trim())
      navigate('/admin', true)
    } catch (err) {
      setError(authMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form class="card" onSubmit={submit}>
      <h1>Create admin account</h1>
      <label>
        Name{' '}
        <input value={name} onInput={(e) => setName(e.currentTarget.value)} autoComplete="name" />
      </label>
      <label>
        Email{' '}
        <input
          type="email"
          value={email}
          onInput={(e) => setEmail(e.currentTarget.value)}
          autoComplete="email"
        />
      </label>
      <label>
        Password{' '}
        <input
          type="password"
          value={password}
          onInput={(e) => setPassword(e.currentTarget.value)}
          autoComplete="new-password"
        />
      </label>
      {error && (
        <p role="alert" class="error">
          {error}
        </p>
      )}
      <button type="submit" disabled={busy}>
        Sign up
      </button>
      <p>
        Already have an account?{' '}
        <a href="/admin/signin" onClick={link}>
          Sign in
        </a>
      </p>
    </form>
  )
}

export const RESET_SENT = 'If an account exists for that email, we sent a link'

export function SignIn() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [info, setInfo] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  /** Always the same answer, so it never reveals whether an account exists for the email. */
  async function sendReset() {
    setError(null)
    setInfo(null)
    if (email.trim() === '') return setError('Type your email above first.')
    setBusy(true)
    try {
      await sendPasswordResetEmail(auth, email.trim())
      setInfo(RESET_SENT)
    } catch (err) {
      const code = (err as { code?: string }).code ?? ''
      if (code.includes('network')) setError(authMessage(err))
      else setInfo(RESET_SENT)
    } finally {
      setBusy(false)
    }
  }

  async function submit(e: Event) {
    e.preventDefault()
    setBusy(true)
    setError(null)
    try {
      const cred = await signInWithEmailAndPassword(auth, email, password)
      // Fresh token and account (a just-verified invitee), and repairs a sign-up that was
      // interrupted before admins/{uid} was written.
      await refreshSession(cred.user, ensureAdmin)
      navigate('/admin', true)
    } catch (err) {
      setError(authMessage(err))
    } finally {
      setBusy(false)
    }
  }

  return (
    <form class="card" onSubmit={submit}>
      <h1>Admin sign in</h1>
      <label>
        Email{' '}
        <input
          type="email"
          value={email}
          onInput={(e) => setEmail(e.currentTarget.value)}
          autoComplete="email"
        />
      </label>
      <label>
        Password{' '}
        <input
          type="password"
          value={password}
          onInput={(e) => setPassword(e.currentTarget.value)}
          autoComplete="current-password"
        />
      </label>
      {error && (
        <p role="alert" class="error">
          {error}
        </p>
      )}
      {info && (
        <p role="status" class="notice">
          {info}
        </p>
      )}
      <button type="submit" disabled={busy}>
        Sign in
      </button>
      <p>
        <button type="button" class="linkbtn" disabled={busy} onClick={() => void sendReset()}>
          Forgot or never set your password?
        </button>
      </p>
      <p>
        New here?{' '}
        <a href="/admin/signup" onClick={link}>
          Create an account
        </a>
      </p>
    </form>
  )
}
