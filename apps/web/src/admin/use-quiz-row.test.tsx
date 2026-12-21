import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen } from '@testing-library/preact'
import { defaultConfig } from './quiz-form.js'

vi.mock('./firebase.js', () => ({ firestore: {} }))
type Next = (s: unknown) => void
type Fail = (e: unknown) => void
const sub = vi.hoisted(() => ({
  calls: [] as { next: Next; fail: Fail; off: ReturnType<typeof vi.fn> }[],
}))
vi.mock('firebase/firestore', () => ({
  doc: () => 'ref',
  onSnapshot: (_ref: unknown, _opts: unknown, next: Next, fail: Fail) => {
    const off = vi.fn()
    sub.calls.push({ next, fail, off })
    return off
  },
}))
const last = () => sub.calls[sub.calls.length - 1]!

const { PERMISSION_RETRY_MS, STALL_MS, QuizLoadError, QuizLoading, QuizNotFound, useQuizRow } =
  await import('./use-quiz-row.js')

function Harness({ id = 'q1' }: { id?: string }) {
  const { quiz, retry, stalled } = useQuizRow(id)
  if (quiz === null) return <QuizLoading stalled={stalled} onRetry={retry} />
  if (quiz === 'missing') return <QuizNotFound />
  if (quiz === 'error') return <QuizLoadError onRetry={retry} />
  return <p>Loaded {quiz.config.title}</p>
}

const snap = (exists: boolean, fromCache = false) => ({
  metadata: { fromCache },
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
  sub.calls.length = 0
  vi.useFakeTimers({ shouldAdvanceTime: true })
})
afterEach(() => vi.useRealTimers())

describe('useQuizRow (Review J-H1, J-H1b)', () => {
  it('a document that does not exist shows "not found"', async () => {
    render(<Harness />)
    last().next(snap(false))
    expect(await screen.findByText(/Quiz not found/)).toBeTruthy()
  })

  it('a cached "does not exist" snapshot keeps loading; the server snapshot then renders the form (J-H1c)', async () => {
    render(<Harness />)
    last().next(snap(false, true))
    await vi.advanceTimersByTimeAsync(50)
    expect(screen.queryByText(/Quiz not found/)).toBeNull()
    expect(screen.getByText('Loading…')).toBeTruthy()
    last().next(snap(true, false))
    expect(await screen.findByText('Loaded Audition')).toBeTruthy()
  })

  it('a server-confirmed missing document is "not found"', async () => {
    render(<Harness />)
    last().next(snap(false, true))
    last().next(snap(false, false))
    expect(await screen.findByText(/Quiz not found/)).toBeTruthy()
  })

  it('a snapshot that arrives late (slow connection) still renders the quiz', async () => {
    render(<Harness />)
    expect(screen.getByText('Loading…')).toBeTruthy()
    await vi.advanceTimersByTimeAsync(30_000)
    expect(screen.getByText(/Still connecting/)).toBeTruthy()
    last().next(snap(true))
    expect(await screen.findByText('Loaded Audition')).toBeTruthy()
  })

  it('a non-permission error shows a Retry button, not "not found", and Retry subscribes again', async () => {
    render(<Harness />)
    last().fail({ code: 'unavailable' })
    expect(await screen.findByText(/Could not load the quiz/)).toBeTruthy()
    expect(screen.queryByText(/Quiz not found/)).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    last().next(snap(true))
    expect(await screen.findByText('Loaded Audition')).toBeTruthy()
  })

  it('a permission-denied error re-subscribes once after a pause and then recovers', async () => {
    render(<Harness />)
    last().fail({ code: 'permission-denied' })
    expect(sub.calls.length).toBe(1)
    await vi.advanceTimersByTimeAsync(PERMISSION_RETRY_MS + 50)
    expect(sub.calls.length).toBe(2)
    last().next(snap(true))
    expect(await screen.findByText('Loaded Audition')).toBeTruthy()
  })

  it('permission-denied twice means "not found"', async () => {
    render(<Harness />)
    last().fail({ code: 'permission-denied' })
    await vi.advanceTimersByTimeAsync(PERMISSION_RETRY_MS + 50)
    last().fail({ code: 'permission-denied' })
    expect(await screen.findByText(/Quiz not found/)).toBeTruthy()
  })

  it('resets to loading when quizId changes, so the old quiz is never shown for the new id (J-L1)', async () => {
    const { rerender } = render(<Harness id="q1" />)
    last().next(snap(true))
    expect(await screen.findByText('Loaded Audition')).toBeTruthy()
    const first = last()
    rerender(<Harness id="q2" />)
    expect(first.off).toHaveBeenCalled()
    expect(await screen.findByText('Loading…')).toBeTruthy()
    expect(screen.queryByText('Loaded Audition')).toBeNull()
  })

  it('a pending permission retry is cleared on unmount (J-L1)', async () => {
    const { unmount } = render(<Harness />)
    last().fail({ code: 'permission-denied' })
    unmount()
    await vi.advanceTimersByTimeAsync(PERMISSION_RETRY_MS + 50)
    expect(sub.calls.length).toBe(1)
  })

  it('after a stall it says "Still connecting…" with a Retry that subscribes again (J-L2)', async () => {
    render(<Harness />)
    expect(screen.getByText('Loading…')).toBeTruthy()
    await vi.advanceTimersByTimeAsync(STALL_MS + 100)
    expect(screen.getByText(/Still connecting/)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }))
    expect(sub.calls.length).toBe(2)
    expect(await screen.findByText('Loading…')).toBeTruthy()
  })

  it('unsubscribes when the page unmounts', () => {
    const { unmount } = render(<Harness />)
    const { off } = last()
    unmount()
    expect(off).toHaveBeenCalled()
  })
})
