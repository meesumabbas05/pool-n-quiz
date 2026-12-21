import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/preact'
import { defaultConfig } from './quiz-form.js'

vi.mock('./firebase.js', () => ({ firestore: {} }))
const getDoc = vi.hoisted(() => vi.fn())
vi.mock('firebase/firestore', () => ({ doc: () => 'ref', getDoc }))

const { PERMISSION_RETRY_MS, QuizLoadError, QuizNotFound, useQuizRow } =
  await import('./use-quiz-row.js')

function Harness() {
  const { quiz, retry } = useQuizRow('q1')
  if (quiz === null) return <p>Loading…</p>
  if (quiz === 'missing') return <QuizNotFound />
  if (quiz === 'error') return <QuizLoadError onRetry={retry} />
  return <p>Loaded {quiz.config.title}</p>
}

const snap = (exists: boolean) => ({
  exists: () => exists,
  id: 'q1',
  data: () => ({
    ...defaultConfig(),
    title: 'Audition',
    slug: 'a',
    archived: false,
    lockedAt: null,
    ownerUid: 'u',
  }),
})

beforeEach(() => {
  getDoc.mockReset()
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => vi.useRealTimers())

describe('useQuizRow (Review J-H1)', () => {
  it('a document that does not exist shows "not found"', async () => {
    getDoc.mockResolvedValue(snap(false))
    render(<Harness />)
    expect(await screen.findByText(/Quiz not found/)).toBeTruthy()
  })

  it('a non-permission error shows a Retry button, not "not found", and Retry reads again', async () => {
    getDoc.mockRejectedValueOnce({ code: 'unavailable' }).mockResolvedValueOnce(snap(true))
    render(<Harness />)
    expect(await screen.findByText(/Could not load the quiz/)).toBeTruthy()
    expect(screen.queryByText(/Quiz not found/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(await screen.findByText('Loaded Audition')).toBeTruthy()
  })

  it('a permission-denied read is retried once (token refresh race) and then recovers', async () => {
    getDoc.mockRejectedValueOnce({ code: 'permission-denied' }).mockResolvedValueOnce(snap(true))
    render(<Harness />)
    await vi.advanceTimersByTimeAsync(PERMISSION_RETRY_MS + 50)
    expect(await screen.findByText('Loaded Audition')).toBeTruthy()
  })

  it('permission-denied twice means "not found"', async () => {
    getDoc.mockRejectedValue({ code: 'permission-denied' })
    render(<Harness />)
    await vi.advanceTimersByTimeAsync(PERMISSION_RETRY_MS + 50)
    expect(await screen.findByText(/Quiz not found/)).toBeTruthy()
  })
})
