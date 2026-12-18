import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { ApiError } from './api-error.js'
import { defaultConfig } from './quiz-form.js'

vi.mock('./firebase.js', () => ({ firestore: {}, auth: { id: 'auth' }, functions: {} }))
vi.mock('./api.js', () => ({ addQuizAdmin: vi.fn(), removeQuizAdmin: vi.fn() }))
vi.mock('firebase/auth', () => ({ sendPasswordResetEmail: vi.fn() }))
const state = vi.hoisted(() => ({ listener: null as null | ((s: never) => void) }))
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...p: string[]) => p.join('/'),
  onSnapshot: (_p: string, next: (s: never) => void) => {
    state.listener = next
    return () => undefined
  },
}))

const { addQuizAdmin, removeQuizAdmin } = await import('./api.js')
const { sendPasswordResetEmail } = await import('firebase/auth')
const { QuizAdminsCard } = await import('./QuizAdmins.js')

const quizSnap = (over: Record<string, unknown> = {}) => ({
  exists: () => true,
  id: 'q1',
  data: () => ({
    ...defaultConfig(),
    ownerUid: 'owner',
    ownerEmail: 'owner@x.co',
    adminUids: ['co1'],
    coAdmins: { co1: { email: 'co1@x.co', verified: true } },
    ...over,
  }),
})
const push = (snap = quizSnap()) => act(() => state.listener!(snap as never))
async function open(uid: string, snap = quizSnap()) {
  render(<QuizAdminsCard quizId="q1" uid={uid} />)
  await push(snap)
  await screen.findByRole('heading', { name: 'Quiz admins' })
}
const addBox = () => screen.getByLabelText('Admin email')
const typeEmail = (v: string) => fireEvent.input(addBox(), { target: { value: v } })

beforeEach(() => {
  state.listener = null
  vi.mocked(addQuizAdmin).mockReset()
  vi.mocked(removeQuizAdmin).mockReset().mockResolvedValue({ ok: true })
  vi.mocked(sendPasswordResetEmail).mockReset().mockResolvedValue(undefined)
})

describe('Quiz admins card, owner', () => {
  it('lists the creator with their email and each co-admin, with Add and Remove controls', async () => {
    await open('owner')
    expect(screen.getByText('owner@x.co')).toBeTruthy()
    expect(screen.getByText('Creator')).toBeTruthy()
    expect(screen.getByText('co1@x.co')).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Add admin' })).toBeTruthy()
    expect(screen.getByRole('button', { name: 'Remove' })).toBeTruthy()
    expect(screen.queryByText('Only the creator can add or remove admins.')).toBeNull()
  })

  it('adding an existing account says they can sign in with their existing password', async () => {
    vi.mocked(addQuizAdmin).mockResolvedValue({
      uid: 'u2',
      email: 'new@x.co',
      created: false,
      verified: true,
    })
    await open('owner')
    typeEmail('new@x.co')
    fireEvent.click(screen.getByRole('button', { name: 'Add admin' }))
    const msg = await screen.findByRole('status')
    expect(addQuizAdmin).toHaveBeenCalledWith('q1', 'new@x.co')
    expect(msg.textContent).toBe(
      `new@x.co was added. They can sign in at ${window.location.origin}/admin with their existing password.`,
    )
    expect(sendPasswordResetEmail).not.toHaveBeenCalled()
  })

  it('adding a new account emails a password link and says so', async () => {
    vi.mocked(addQuizAdmin).mockResolvedValue({
      uid: 'u2',
      email: 'new@x.co',
      created: true,
      verified: false,
    })
    await open('owner')
    typeEmail('new@x.co')
    fireEvent.click(screen.getByRole('button', { name: 'Add admin' }))
    const msg = await screen.findByRole('status')
    expect(sendPasswordResetEmail).toHaveBeenCalledWith({ id: 'auth' }, 'new@x.co')
    expect(msg.textContent).toBe(
      `new@x.co was added. We emailed them a link to set their password; they then sign in at ${window.location.origin}/admin.`,
    )
  })

  it('if the email fails it says so and offers to send the link again', async () => {
    vi.mocked(addQuizAdmin).mockResolvedValue({
      uid: 'u2',
      email: 'new@x.co',
      created: true,
      verified: false,
    })
    vi.mocked(sendPasswordResetEmail).mockRejectedValueOnce(new Error('boom'))
    await open('owner')
    typeEmail('new@x.co')
    fireEvent.click(screen.getByRole('button', { name: 'Add admin' }))
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/could not send/)
    fireEvent.click(within(alert).getByRole('button', { name: 'Send the link again' }))
    await waitFor(() => expect(sendPasswordResetEmail).toHaveBeenCalledTimes(2))
    expect((await screen.findByRole('status')).textContent).toMatch(/We emailed them a link/)
  })

  it.each([
    ['email_invalid', 'Enter a valid email address.'],
    ['already_owner', 'That is the quiz creator, who already has full access.'],
    ['already_admin', 'That person is already an admin of this quiz.'],
    ['too_many_admins', 'A quiz can have at most 20 co-admins.'],
    ['owner_only', 'Only the creator can add or remove admins.'],
  ])('maps the server code %s to a plain message', async (code, text) => {
    const err =
      code === 'too_many_admins' || code === 'owner_only'
        ? new ApiError(code)
        : new ApiError('validation_failed', [{ field: 'email', code }])
    vi.mocked(addQuizAdmin).mockRejectedValue(err)
    await open('owner')
    typeEmail('x@x.co')
    fireEvent.click(screen.getByRole('button', { name: 'Add admin' }))
    expect((await screen.findByRole('alert')).textContent).toBe(text)
  })

  it('Remove asks for confirmation naming the email, and only then removes', async () => {
    await open('owner')
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    const dialog = screen.getByRole('alertdialog')
    expect(dialog.textContent).toContain('co1@x.co will lose access to this quiz at once.')
    expect(removeQuizAdmin).not.toHaveBeenCalled()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(screen.queryByRole('alertdialog')).toBeNull()
    expect(removeQuizAdmin).not.toHaveBeenCalled()
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }))
    fireEvent.click(within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Remove' }))
    await waitFor(() => expect(removeQuizAdmin).toHaveBeenCalledWith('q1', 'co1'))
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })
})

describe('Quiz admins card, unverified co-admins (H6)', () => {
  const waiting = () =>
    quizSnap({
      adminUids: ['co1', 'co2'],
      coAdmins: {
        co1: { email: 'co1@x.co', verified: true },
        co2: { email: 'co2@x.co', verified: false },
      },
    })

  it('marks an unverified co-admin as waiting and lets the owner send the link again', async () => {
    await open('owner', waiting())
    expect(screen.getAllByText('Waiting for them to set their password')).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'Send the link again' }))
    await waitFor(() =>
      expect(sendPasswordResetEmail).toHaveBeenCalledWith({ id: 'auth' }, 'co2@x.co'),
    )
    expect((await screen.findByRole('status')).textContent).toMatch(/We emailed them a link/)
  })

  it('a co-admin sees the waiting status but no Send the link again button', async () => {
    await open('co1', waiting())
    expect(screen.getByText('Waiting for them to set their password')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Send the link again' })).toBeNull()
  })

  it('adding an existing but unverified account sends the link and does not claim an existing password', async () => {
    vi.mocked(addQuizAdmin).mockResolvedValue({
      uid: 'u3',
      email: 'old@x.co',
      created: false,
      verified: false,
    })
    await open('owner')
    typeEmail('old@x.co')
    fireEvent.click(screen.getByRole('button', { name: 'Add admin' }))
    const msg = await screen.findByRole('status')
    expect(sendPasswordResetEmail).toHaveBeenCalledWith({ id: 'auth' }, 'old@x.co')
    expect(msg.textContent).toMatch(/We emailed them a link to set their password/)
    expect(msg.textContent).not.toMatch(/existing password/)
  })
})

describe('Quiz admins card, co-admin', () => {
  it('is read-only with the note, and shows the list', async () => {
    await open('co1')
    expect(screen.getByText('owner@x.co')).toBeTruthy()
    expect(screen.getByText('co1@x.co')).toBeTruthy()
    expect(screen.getByText('Only the creator can add or remove admins.')).toBeTruthy()
    expect(screen.queryByRole('button', { name: 'Add admin' })).toBeNull()
    expect(screen.queryByLabelText('Admin email')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull()
  })

  it('shows just "Creator" when the creator email is not known', async () => {
    await open('co1', quizSnap({ ownerEmail: undefined }))
    expect(screen.getByText('Creator')).toBeTruthy()
  })
})
