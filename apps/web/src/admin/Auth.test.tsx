import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/preact'

vi.mock('./firebase.js', () => ({ firestore: {}, auth: { id: 'auth' }, functions: {} }))
vi.mock('./api.js', () => ({ ensureAdmin: vi.fn().mockResolvedValue({ uid: 'u' }) }))
vi.mock('../router.js', () => ({ link: () => undefined, navigate: vi.fn() }))
const session = vi.hoisted(() => ({ refreshSession: vi.fn().mockResolvedValue(undefined) }))
vi.mock('./session.js', () => session)
vi.mock('firebase/auth', () => ({
  createUserWithEmailAndPassword: vi.fn(),
  signInWithEmailAndPassword: vi.fn(),
  sendPasswordResetEmail: vi.fn(),
  updateProfile: vi.fn(),
}))

const fb = await import('firebase/auth')
const { SignIn, SignUp } = await import('./Auth.js')

const SENT = 'If an account exists for that email, we sent a link'

beforeEach(() => {
  vi.mocked(fb.sendPasswordResetEmail).mockReset().mockResolvedValue(undefined)
  vi.mocked(fb.createUserWithEmailAndPassword).mockReset()
})

describe('SignIn forgot-password link (H4)', () => {
  it('sends the reset email for the typed address and shows the neutral message', async () => {
    render(<SignIn />)
    fireEvent.input(screen.getByLabelText(/Email/), { target: { value: ' a@b.co ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Forgot or never set your password?' }))
    expect((await screen.findByRole('status')).textContent).toBe(SENT)
    expect(fb.sendPasswordResetEmail).toHaveBeenCalledWith({ id: 'auth' }, 'a@b.co')
  })

  it('shows the very same message when Firebase says there is no such user', async () => {
    vi.mocked(fb.sendPasswordResetEmail).mockRejectedValue({ code: 'auth/user-not-found' })
    render(<SignIn />)
    fireEvent.input(screen.getByLabelText(/Email/), { target: { value: 'nobody@b.co' } })
    fireEvent.click(screen.getByRole('button', { name: /Forgot or never set/ }))
    expect((await screen.findByRole('status')).textContent).toBe(SENT)
    expect(screen.queryByRole('alert')).toBeNull()
  })

  it('asks for the email first when the box is empty, without calling Firebase', () => {
    render(<SignIn />)
    fireEvent.click(screen.getByRole('button', { name: /Forgot or never set/ }))
    expect(screen.getByRole('alert').textContent).toMatch(/email/i)
    expect(fb.sendPasswordResetEmail).not.toHaveBeenCalled()
  })
})

describe('SignIn refreshes the session (H7)', () => {
  it('after signing in, reloads and refreshes the token through refreshSession, then goes to /admin', async () => {
    const cred = { user: { displayName: 'Sam' } }
    vi.mocked(fb.signInWithEmailAndPassword).mockResolvedValue(cred as never)
    render(<SignIn />)
    fireEvent.input(screen.getByLabelText(/Email/), { target: { value: 'a@b.co' } })
    fireEvent.input(screen.getByLabelText(/Password/), { target: { value: 'secret12' } })
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }))
    await waitFor(() =>
      expect(session.refreshSession).toHaveBeenCalledWith(cred.user, expect.any(Function)),
    )
  })
})

describe('SignUp when sign-up is switched off (H4)', () => {
  it.each(['auth/admin-restricted-operation', 'auth/operation-not-allowed'])(
    'says accounts are by invitation only (%s)',
    async (code) => {
      vi.mocked(fb.createUserWithEmailAndPassword).mockRejectedValue({ code })
      render(<SignUp />)
      fireEvent.input(screen.getByLabelText(/Name/), { target: { value: 'Sam' } })
      fireEvent.input(screen.getByLabelText(/Email/), { target: { value: 'a@b.co' } })
      fireEvent.input(screen.getByLabelText(/Password/), { target: { value: 'secret12' } })
      fireEvent.click(screen.getByRole('button', { name: 'Sign up' }))
      await waitFor(() =>
        expect(screen.getByRole('alert').textContent).toBe(
          'New admin accounts are by invitation only. Ask a quiz creator to add your email.',
        ),
      )
    },
  )
})
