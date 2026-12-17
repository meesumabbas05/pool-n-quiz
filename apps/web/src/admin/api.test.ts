import { beforeEach, describe, expect, it, vi } from 'vitest'

const callable = vi.fn(async () => ({ data: { ok: true } }))
const httpsCallable = vi.fn((..._args: unknown[]) => callable)
vi.mock('firebase/functions', () => ({ httpsCallable }))
vi.mock('./firebase.js', () => ({ functions: { name: 'fns' } }))

const api = await import('./api.js')

beforeEach(() => {
  httpsCallable.mockClear()
  callable.mockClear()
})

describe('callable timeouts', () => {
  it('creates importQuestions and undoImportBatch with a 300 s timeout', async () => {
    await api.importQuestions({
      quizId: 'q',
      fileName: 'f.csv',
      mapping: {},
      rowsTotal: 0,
      problemCount: 0,
      onExisting: 'skip',
      questions: [],
    })
    await api.undoImportBatch('q', 'b')
    expect(httpsCallable.mock.calls).toEqual([
      [{ name: 'fns' }, 'importQuestions', { timeout: 300_000 }],
      [{ name: 'fns' }, 'undoImportBatch', { timeout: 300_000 }],
    ])
  })

  it('leaves other callables on the default timeout', async () => {
    await api.archiveQuiz('q', true)
    expect(httpsCallable.mock.calls).toEqual([[{ name: 'fns' }, 'archiveQuiz', undefined]])
  })
})
