import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, within } from '@testing-library/preact'
import { defaultConfig } from './quiz-form.js'

vi.mock('./firebase.js', () => ({ firestore: {}, auth: {}, functions: {} }))
vi.mock('./api.js', () => ({ archiveQuiz: vi.fn(), duplicateQuiz: vi.fn() }))

type Snap = { docs: { id: string; data: () => Record<string, unknown> }[] }
const state = vi.hoisted(() => ({
  listeners: {} as Record<string, (s: never) => void>,
  failures: {} as Record<string, () => void>,
}))
vi.mock('firebase/firestore', () => ({
  collection: (_db: unknown, path: string) => path,
  where: (field: string, op: string, value: string) => ({ field, op, value }),
  query: (_c: string, w: { field: string }) => w.field,
  onSnapshot: (field: string, next: (s: never) => void, err: () => void) => {
    state.listeners[field] = next
    state.failures[field] = err
    return () => undefined
  },
}))

const { QuizList } = await import('./QuizList.js')

const quiz = (id: string, over: Record<string, unknown>) => ({
  id,
  data: () => ({
    ...defaultConfig(),
    slug: id,
    title: `Quiz ${id}`,
    archived: false,
    createdAt: { toMillis: () => 1 },
    ...over,
  }),
})
const push = (field: string, docs: Snap['docs']) =>
  act(() => state.listeners[field]!({ docs } as never))

beforeEach(() => {
  state.listeners = {}
  state.failures = {}
})

describe('QuizList (H4)', () => {
  it('runs the two queries: created by me and added to as a co-admin', () => {
    render(<QuizList uid="me" verified />)
    expect(Object.keys(state.listeners).sort()).toEqual(['adminUids', 'ownerUid'])
  })

  it('merges both lists without duplicates, newest first', async () => {
    render(<QuizList uid="me" verified />)
    await push('ownerUid', [
      quiz('mine', { ownerUid: 'me', createdAt: { toMillis: () => 5 } }),
      quiz('both', { ownerUid: 'me', createdAt: { toMillis: () => 9 } }),
    ])
    await push('adminUids', [
      quiz('both', { ownerUid: 'me', createdAt: { toMillis: () => 9 } }),
      quiz('theirs', {
        ownerUid: 'boss',
        ownerEmail: 'boss@x.co',
        createdAt: { toMillis: () => 7 },
      }),
    ])
    const titles = screen
      .getAllByRole('listitem')
      .map((li) => li.querySelector('.title')?.textContent)
    expect(titles).toEqual(['Quiz both', 'Quiz theirs', 'Quiz mine'])
  })

  it('badges co-admin quizzes with the owner email and hides Archive on them', async () => {
    render(<QuizList uid="me" verified />)
    await push('ownerUid', [quiz('mine', { ownerUid: 'me' })])
    await push('adminUids', [quiz('theirs', { ownerUid: 'boss', ownerEmail: 'boss@x.co' })])
    const items = screen.getAllByRole('listitem')
    const byTitle = (t: string) => items.find((li) => li.textContent?.includes(t)) as HTMLElement
    const mineLi = byTitle('Quiz mine')
    const theirsLi = byTitle('Quiz theirs')
    expect(within(mineLi).queryByText(/Shared with you/)).toBeNull()
    expect(within(mineLi).getByRole('button', { name: 'Archive' })).toBeTruthy()
    expect(within(theirsLi).getByText(/Shared with you/).textContent).toContain('boss@x.co')
    expect(within(theirsLi).queryByRole('button', { name: /archive/i })).toBeNull()
    expect(within(theirsLi).getByRole('button', { name: 'Duplicate' })).toBeTruthy()
    expect(within(theirsLi).getByRole('link', { name: 'Edit' })).toBeTruthy()
  })

  it('the badge works without an owner email', async () => {
    render(<QuizList uid="me" verified />)
    await push('ownerUid', [])
    await push('adminUids', [quiz('theirs', { ownerUid: 'boss' })])
    expect(screen.getByText('Shared with you')).toBeTruthy()
  })

  it('waits for both queries before showing the empty state, and reports a failed one', async () => {
    render(<QuizList uid="me" verified />)
    await push('ownerUid', [])
    expect(screen.queryByText('No quizzes yet.')).toBeNull()
    await push('adminUids', [])
    expect(screen.getByText('No quizzes yet.')).toBeTruthy()
    await act(() => state.failures.adminUids!())
    expect(screen.getByRole('alert').textContent).toMatch(/Could not load/)
  })
})

describe('QuizList failures and unverified accounts (M-1, H6)', () => {
  it('a failing listener does not blank the dashboard: the other list shows, the error stays', async () => {
    render(<QuizList uid="me" verified />)
    await push('ownerUid', [quiz('mine', { ownerUid: 'me' })])
    await act(() => state.failures.adminUids!())
    expect(screen.getByRole('alert').textContent).toMatch(/Could not load/)
    expect(screen.getByText('Quiz mine')).toBeTruthy()
    // and the other way round
    await act(() => state.failures.ownerUid!())
    await push('adminUids', [quiz('theirs', { ownerUid: 'boss' })])
    expect(screen.getByText('Quiz theirs')).toBeTruthy()
    expect(screen.getByRole('alert')).toBeTruthy()
  })

  it('an unverified account only runs the created-by-me query, with no error', async () => {
    render(<QuizList uid="me" verified={false} />)
    expect(Object.keys(state.listeners)).toEqual(['ownerUid'])
    await push('ownerUid', [quiz('mine', { ownerUid: 'me' })])
    expect(screen.getByText('Quiz mine')).toBeTruthy()
    expect(screen.queryByRole('alert')).toBeNull()
    expect(screen.getByTestId('verify-hint').textContent).toContain(
      "Added to someone's quiz? Set your password with the link we emailed you, then sign in again.",
    )
  })

  it('a verified account does not see the hint', () => {
    render(<QuizList uid="me" verified />)
    expect(screen.queryByTestId('verify-hint')).toBeNull()
  })

  it('shows the generic message when archive is refused with owner_only', async () => {
    const { archiveQuiz } = await import('./api.js')
    const { ApiError } = await import('./api-error.js')
    vi.mocked(archiveQuiz).mockRejectedValue(new ApiError('owner_only'))
    render(<QuizList uid="me" verified />)
    await push('ownerUid', [quiz('mine', { ownerUid: 'me' })])
    await push('adminUids', [])
    fireEvent.click(screen.getByRole('button', { name: 'Archive' }))
    expect((await screen.findByRole('alert')).textContent).toBe(
      'Only the quiz creator can do this.',
    )
  })
})
