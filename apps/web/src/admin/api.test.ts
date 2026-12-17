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

describe('link and window callables', () => {
  it('sends windows and the manual switch with the contract field names', async () => {
    await api.saveWindow('q', { label: 'Hall', startAt: 1, endAt: 2 })
    await api.deleteWindow('q', 'w1')
    await api.setManualState('q', 'open', 2)
    await api.setManualState('q', 'closed')
    await api.setManualState('q', null)
    expect(httpsCallable.mock.calls.map((c) => c[1])).toEqual([
      'saveWindow',
      'deleteWindow',
      'setManualState',
      'setManualState',
      'setManualState',
    ])
    expect(callable.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      { quizId: 'q', window: { label: 'Hall', startAt: 1, endAt: 2 } },
      { quizId: 'q', windowId: 'w1' },
      { quizId: 'q', state: 'open', closeAfterHours: 2 },
      { quizId: 'q', state: 'closed' },
      { quizId: 'q', state: null },
    ])
  })
})

describe('results callables', () => {
  it('grades with a long client timeout and sends the contract field names', async () => {
    await api.gradeQuiz('q')
    await api.decidePending('q', 'a1', 'approve')
    await api.decidePending('q', 'a2', 'reject', 'wrong person')
    await api.grantExtraAttempt('q', 'k1')
    await api.voidAttempt('q', 'a3', 'stuck')
    await api.setDisqualified('q', { attemptId: 'a4' }, true, 'cheating')
    await api.setDisqualified('q', { candidateKey: 'k2' }, false)
    expect(httpsCallable.mock.calls.map((c) => [c[1], c[2]])).toEqual([
      ['gradeQuiz', { timeout: 540_000 }],
      ['decidePending', undefined],
      ['decidePending', undefined],
      ['grantExtraAttempt', undefined],
      ['voidAttempt', undefined],
      ['setDisqualified', undefined],
      ['setDisqualified', undefined],
    ])
    expect(callable.mock.calls.map((c) => (c as unknown[])[0])).toEqual([
      { quizId: 'q' },
      { quizId: 'q', attemptId: 'a1', decision: 'approve' },
      { quizId: 'q', attemptId: 'a2', decision: 'reject', note: 'wrong person' },
      { quizId: 'q', candidateKey: 'k1' },
      { quizId: 'q', attemptId: 'a3', reason: 'stuck' },
      { quizId: 'q', target: { attemptId: 'a4' }, disqualified: true, reason: 'cheating' },
      { quizId: 'q', target: { candidateKey: 'k2' }, disqualified: false },
    ])
  })
})
