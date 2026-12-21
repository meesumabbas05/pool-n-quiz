import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { defaultConfig } from './quiz-form.js'

vi.mock('./firebase.js', () => ({ firestore: {}, auth: {}, functions: {} }))
vi.mock('./api.js', () => ({
  saveQuestion: vi.fn(),
  setQuestionActive: vi.fn(),
  undoImportBatch: vi.fn(),
}))

type Snap = { docs: { id: string; data: () => Record<string, unknown> }[] }
const state = vi.hoisted(() => ({
  quiz: null as Record<string, unknown> | null,
  listeners: {} as Record<string, (s: Snap) => void>,
}))
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...p: string[]) => p.join('/'),
  collection: (_db: unknown, path: string) => path,
  onSnapshot: (path: string, ...rest: unknown[]) => {
    const next = rest.find((r) => typeof r === 'function') as (s: Snap) => void
    if (path === 'quizzes/quiz1') {
      // the quiz document itself (useQuizRow): delivered like a snapshot
      queueMicrotask(() =>
        next({
          metadata: { fromCache: false },
          exists: () => state.quiz !== null,
          id: 'quiz1',
          data: () => state.quiz,
        } as never),
      )
      return () => undefined
    }
    state.listeners[path.split('/').pop()!] = next
    return () => undefined
  },
}))

const { setQuestionActive, undoImportBatch } = await import('./api.js')
const { QuestionBank } = await import('./QuestionBank.js')

const docOf = (id: string, data: Record<string, unknown>) => ({ id, data: () => data })
const question = (id: string, categoryId: string, active = true) =>
  docOf(id, {
    externalId: id,
    categoryId,
    text: { ur: `سوال ${id}` },
    options: { ur: ['ا', 'ب'] },
    correctIndex: 0,
    image: null,
    active,
    importBatchId: null,
  })

beforeEach(() => {
  vi.mocked(setQuestionActive).mockReset().mockResolvedValue({ ok: true })
  vi.mocked(undoImportBatch).mockReset().mockResolvedValue({ deleted: 1, restored: 0 })
  state.listeners = {}
  state.quiz = {
    ...defaultConfig(),
    title: 'Audition',
    slug: 'a',
    languages: ['ur'],
    questionsPerAttempt: 2,
    categories: [{ id: 'fiqh', name: 'Fiqh', count: 2 }],
    rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
    archived: false,
    lockedAt: null,
  }
})

async function open() {
  render(<QuestionBank quizId="quiz1" />)
  await screen.findByRole('heading', { name: /^Questions$/ })
  state.listeners.questions!({
    docs: [question('A', 'fiqh'), question('B', 'fiqh', false), question('C', 'fiqh')],
  })
  state.listeners.importBatches!({
    docs: [
      docOf('b1', {
        fileName: 'bank.csv',
        problemCount: 2,
        createdIds: ['A', 'C'],
        updatedIds: [],
        undone: false,
        createdAt: { toMillis: () => 5 },
      }),
      docOf('b0', { fileName: 'old.csv', createdIds: [], updatedIds: [], undone: true }),
    ],
  })
}

describe('QuestionBank', () => {
  it('lists questions by category, with inactive ones marked', async () => {
    await open()
    const section = await screen.findByText(/Fiqh \(3\)/)
    expect(section).toBeTruthy()
    expect(document.querySelector('[data-question="B"]')?.textContent).toMatch(/Inactive/)
    expect(document.querySelector('[data-question="A"]')?.textContent).toMatch(/سوال A/)
  })

  it('question rows: id first, text clamped with the full text in title, actions in their own column (A6, A8)', async () => {
    await open()
    await screen.findByText(/Fiqh \(3\)/)
    const row = document.querySelector('[data-question="A"]') as HTMLElement
    expect(row.className).toContain('row-split')
    expect(row.firstElementChild?.tagName).toBe('CODE')
    const text = row.querySelector('.main') as HTMLElement
    expect(text.getAttribute('title')).toBe('سوال A')
    expect(text.getAttribute('dir')).toBe('rtl')
    const acts = row.querySelector('.row-acts') as HTMLElement
    expect(
      within(acts)
        .getAllByRole('button')
        .map((b) => b.textContent),
    ).toEqual(['Edit', 'Deactivate'])
    expect(document.querySelector('summary')?.getAttribute('dir')).toBe('auto')
  })

  it('shows the bank-size panel with a warning when the bank is short', async () => {
    await open()
    // 2 active, needed 2 x 3 = 6
    const row = await waitFor(() => {
      const r = document.querySelector('[data-category="fiqh"]') as HTMLElement
      expect(within(r).getByText('Bank too small')).toBeTruthy()
      return r
    })
    expect(
      within(row)
        .getAllByRole('cell')
        .map((c) => c.textContent)
        .slice(0, 4),
    ).toEqual(['Fiqh', '2', '6', '1'])
  })

  it('activates and deactivates a question', async () => {
    await open()
    fireEvent.click(
      within(document.querySelector('[data-question="A"]') as HTMLElement).getByRole('button', {
        name: 'Deactivate',
      }),
    )
    expect(setQuestionActive).toHaveBeenCalledWith('quiz1', 'A', false)
    fireEvent.click(
      within(document.querySelector('[data-question="B"]') as HTMLElement).getByRole('button', {
        name: 'Activate',
      }),
    )
    expect(setQuestionActive).toHaveBeenCalledWith('quiz1', 'B', true)
  })

  it('lists import batches and undoes one after confirmation', async () => {
    await open()
    const batch = document.querySelector('[data-batch="b1"]') as HTMLElement
    expect(batch.textContent).toMatch(/bank\.csv: 2 new, 0 updated, 2 problem rows/)
    expect(
      within(document.querySelector('[data-batch="b0"]') as HTMLElement).queryByRole('button'),
    ).toBeNull()
    vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true)
    fireEvent.click(within(batch).getByRole('button', { name: 'Undo' }))
    expect(undoImportBatch).not.toHaveBeenCalled()
    fireEvent.click(within(batch).getByRole('button', { name: 'Undo' }))
    await waitFor(() => expect(undoImportBatch).toHaveBeenCalledWith('quiz1', 'b1'))
    expect((await screen.findByText(/Undone: 1/)).getAttribute('role')).toBe('status')
    expect((await screen.findByText(/Undone: 1/)).textContent).toMatch(
      /Undone: 1 deleted, 0 restored/,
    )
  })

  it('opens the add-question form', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Add question' }))
    expect(screen.getByRole('form', { name: 'Add question' })).toBeTruthy()
  })

  it('says so when the quiz is missing', async () => {
    state.quiz = null
    render(<QuestionBank quizId="quiz1" />)
    expect((await screen.findByRole('alert')).textContent).toMatch(/not found/)
  })
})
