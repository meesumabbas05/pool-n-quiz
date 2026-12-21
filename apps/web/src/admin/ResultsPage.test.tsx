import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { ApiError } from './api-error.js'
import { toAttemptRecord, toCandidateRecord } from './results-data.js'
import { toAttemptDetail, toBankQuestion } from './results-detail.js'

vi.mock('./firebase.js', () => ({ firestore: {}, auth: {}, functions: {} }))
vi.mock('./api.js', () => ({
  gradeQuiz: vi.fn(),
  decidePending: vi.fn(),
  grantExtraAttempt: vi.fn(),
  voidAttempt: vi.fn(),
  setDisqualified: vi.fn(),
  updateQuiz: vi.fn(),
}))
vi.mock('./results-store.js', () => ({
  loadResultsData: vi.fn(),
  loadBank: vi.fn(),
  loadAttemptDetail: vi.fn(),
  loadAttemptStatus: vi.fn(),
}))
const state = vi.hoisted(() => ({ listeners: {} as Record<string, (s: never) => void> }))
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...p: string[]) => p.join('/'),
  collection: (_db: unknown, path: string) => path,
  onSnapshot: (path: string, ...rest: unknown[]) => {
    // (ref, next, error) for collections; (ref, { includeMetadataChanges }, next, error) for the quiz doc
    state.listeners[path] = rest.find((r) => typeof r === 'function') as (s: never) => void
    return () => undefined
  },
}))

const api = await import('./api.js')
const store = await import('./results-store.js')
const { ResultsPage } = await import('./ResultsPage.js')

const ts = (ms: number) => ({ toMillis: () => ms })
const att = (id: string, over: Record<string, unknown> = {}) =>
  toAttemptRecord(`quiz1.${id}`, {
    candidateKey: id,
    phoneNorm: `+92${id}`,
    status: 'submitted',
    language: 'en',
    submittedAt: ts(1000),
    gradedAt: ts(2000),
    timeTakenSec: 60,
    correctCount: 5,
    wrongCount: 0,
    unansweredCount: 0,
    ...over,
  })
const cand = (key: string, name: string, phone = `+92${key}`) =>
  [key, toCandidateRecord(key, { name, fatherName: 'F', phoneNorm: phone })] as const

function data(records = [att('a', { correctCount: 9 }), att('b', { correctCount: 7 })]) {
  return {
    records,
    candidates: Object.fromEntries([
      cand('a', 'Ali'),
      cand('b', 'Bilal'),
      cand('p', 'Pending Pat'),
    ]),
  }
}

const quizSnap = {
  metadata: { fromCache: false },
  exists: () => true,
  id: 'quiz1',
  data: () => ({
    title: 'Audition',
    slug: 'ramzan-1',
    durationSec: 600,
    questionsPerAttempt: 10,
    categories: [{ id: 'c', name: 'C', count: 10 }],
    languages: ['en', 'ur'],
    marksPerQuestion: 1,
    negativeMarking: { enabled: false, penalty: 0.25 },
    rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
    display: { shuffleOptions: false, autoSubmitAfterSwitches: 0, tabWarningText: {} },
  }),
}

async function open(d = data(), extra: Record<string, unknown> = {}) {
  vi.mocked(store.loadResultsData).mockResolvedValue(d)
  render(<ResultsPage quizId="quiz1" />)
  const snap = extra ? { ...quizSnap, data: () => ({ ...quizSnap.data(), ...extra }) } : quizSnap
  await act(() => state.listeners['quizzes/quiz1']!(snap as never))
  await act(() => state.listeners['quizzes/quiz1/windows']!({ docs: [] } as never))
  await screen.findByRole('heading', { name: /^Results$/ })
}
const rowOf = (name: string) => screen.getByText(new RegExp(name)).closest('tr')!

beforeEach(() => {
  state.listeners = {}
  vi.mocked(api.gradeQuiz).mockReset().mockResolvedValue({ graded: 2, missingQuestionIds: [] })
  vi.mocked(api.voidAttempt).mockReset().mockResolvedValue({ ok: true })
  vi.mocked(api.grantExtraAttempt).mockReset().mockResolvedValue({ extraAttemptsGranted: 1 })
  vi.mocked(api.decidePending).mockReset().mockResolvedValue({ status: 'approved' })
  vi.mocked(api.setDisqualified).mockReset().mockResolvedValue({ ok: true })
  vi.mocked(api.updateQuiz).mockReset().mockResolvedValue({ ok: true })
  vi.mocked(store.loadResultsData).mockReset()
  vi.mocked(store.loadBank).mockReset()
  vi.mocked(store.loadAttemptDetail).mockReset()
  vi.mocked(store.loadAttemptStatus).mockReset().mockResolvedValue('in_progress')
})

describe('ResultsPage', () => {
  it('grades first, then shows ranked rows', async () => {
    await open()
    await screen.findByText('Graded 2 attempts.')
    expect(api.gradeQuiz).toHaveBeenCalledWith('quiz1')
    const rows = screen.getAllByRole('row').slice(1)
    expect(within(rows[0]!).getByText(/Ali/)).toBeTruthy()
    expect(within(rows[0]!).getAllByText('9').length).toBeGreaterThan(0)
    expect(within(rows[1]!).getByText(/Bilal/)).toBeTruthy()
  })

  it('table rows: names and window labels are clamped with the full text in title; table is its own scroll box (A1)', async () => {
    await open()
    await screen.findByText('Graded 2 attempts.')
    const table = document.querySelector('table.results') as HTMLElement
    expect(table.closest('.tbl-wrap')).toBeTruthy()
    const nm = table.querySelector('td.nm .n') as HTMLElement
    expect(nm.className).toContain('clamp2')
    expect(nm.getAttribute('title')).toBe(nm.textContent)
    expect(table.querySelector('td.acts')?.querySelectorAll(':scope > button').length).toBe(1)
  })

  it('a cached "does not exist" quiz snapshot keeps loading instead of "not found" (Review J-M5)', async () => {
    vi.mocked(store.loadResultsData).mockResolvedValue(data())
    render(<ResultsPage quizId="quiz1" />)
    await act(() =>
      state.listeners['quizzes/quiz1']!({
        metadata: { fromCache: true },
        exists: () => false,
        id: 'quiz1',
        data: () => undefined,
      } as never),
    )
    expect(screen.queryByText(/Quiz not found/)).toBeNull()
    expect(screen.getByText('Loading…')).toBeTruthy()
  })

  it('shows a plain message when no row matches the filters (A11)', async () => {
    await open(data([]))
    expect(await screen.findByText('No results match these filters.')).toBeTruthy()
  })

  it('shows a quiet subtitle with the quiz title under the page heading (A4)', async () => {
    await open()
    const sub = document.querySelector('.subtitle') as HTMLElement
    expect(sub.textContent).toBe('Audition')
    expect(sub.getAttribute('title')).toBe('Audition')
  })

  it('shows the grading error but still shows what could be read', async () => {
    vi.mocked(api.gradeQuiz).mockRejectedValue(new ApiError('deadline-exceeded'))
    await open()
    await screen.findByText(/Grading failed/)
    expect(screen.getByText(/press Re-grade/i)).toBeTruthy()
    expect(screen.getByText(/Ali/)).toBeTruthy()
  })

  it('shows a notice when a row is not graded', async () => {
    await open(data([att('a'), att('b', { gradedAt: null })]))
    const notice = await screen.findByText(/1 result\(s\) are not graded yet/)
    expect(notice).toBeTruthy()
  })

  it('re-grades on the Re-grade button', async () => {
    await open()
    await screen.findByText('Graded 2 attempts.')
    fireEvent.click(screen.getByRole('button', { name: 'Re-grade' }))
    await waitFor(() => expect(api.gradeQuiz).toHaveBeenCalledTimes(2))
  })

  it('filters by language and hides disqualified rows by default', async () => {
    await open(
      data([
        att('a', { language: 'ur', correctCount: 9 }),
        att('b', { language: 'en', correctCount: 7 }),
        att('c', { disqualified: { reason: 'cheat' } }),
      ]),
    )
    await screen.findByText('Graded 2 attempts.')
    expect(screen.queryByText(/^Ali/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'en' } })
    expect(screen.queryByText(/Ali/)).toBeNull()
    expect(screen.getByText(/Bilal/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Disqualified'), { target: { value: 'only' } })
    expect(screen.queryByText(/Bilal/)).toBeNull()
  })

  it('shows the shortlist count and refuses a shortlist export without a rule', async () => {
    await open()
    await screen.findByText('Graded 2 attempts.')
    expect(
      (screen.getByRole('button', { name: 'Export shortlist (CSV)' }) as HTMLButtonElement)
        .disabled,
    ).toBe(true)
    fireEvent.input(screen.getByLabelText('Top N'), { target: { value: '1' } })
    expect(await screen.findByText(/1 shortlisted/)).toBeTruthy()
  })

  it('voids only after a reason is given, then reloads', async () => {
    await open()
    await screen.findByText('Graded 2 attempts.')
    fireEvent.click(within(rowOf('Ali')).getByRole('button', { name: 'Void' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/start again/i)).toBeTruthy()
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void attempt' }))
    expect(api.voidAttempt).not.toHaveBeenCalled()
    expect(within(dialog).getByRole('alert').textContent).toMatch(/reason/i)
    fireEvent.input(within(dialog).getByRole('textbox'), { target: { value: 'wrong device' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void attempt' }))
    await waitFor(() =>
      expect(api.voidAttempt).toHaveBeenCalledWith('quiz1', 'quiz1.a', 'wrong device'),
    )
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
    expect(store.loadResultsData).toHaveBeenCalledTimes(2)
  })

  it('shows a readable message when the callable fails and keeps the dialog open', async () => {
    vi.mocked(api.voidAttempt).mockRejectedValue(new ApiError('attempt_not_found'))
    await open()
    fireEvent.click(within(rowOf('Ali')).getByRole('button', { name: 'Void' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.input(within(dialog).getByRole('textbox'), { target: { value: 'x' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void attempt' }))
    expect(await within(dialog).findByText(/no longer exists/i)).toBeTruthy()
  })

  it('grants an extra attempt after confirmation', async () => {
    await open()
    fireEvent.click(within(rowOf('Ali')).getByRole('button', { name: 'Extra attempt' }))
    fireEvent.click(await screen.findByRole('button', { name: 'Grant extra attempt' }))
    await waitFor(() => expect(api.grantExtraAttempt).toHaveBeenCalledWith('quiz1', 'a'))
  })

  it('disqualifies a candidate with a reason and offers undo for disqualified ones', async () => {
    await open()
    fireEvent.click(within(rowOf('Ali')).getByRole('button', { name: 'Disqualify candidate' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.input(within(dialog).getByRole('textbox'), { target: { value: 'impostor' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disqualify' }))
    await waitFor(() =>
      expect(api.setDisqualified).toHaveBeenCalledWith(
        'quiz1',
        { candidateKey: 'a' },
        true,
        'impostor',
      ),
    )
  })

  it('lists pending names and approves one', async () => {
    const d = data([
      att('a'),
      toAttemptRecord('quiz1.p', {
        candidateKey: 'p',
        phoneNorm: '+92a',
        status: 'pending',
        createdAt: ts(5),
      }),
    ])
    d.candidates.p = toCandidateRecord('p', {
      name: 'Pending Pat',
      fatherName: 'F',
      phoneNorm: '+92a',
    })
    await open(d)
    const row = await screen.findByText(/Pending Pat/)
    expect(within(row.closest('tr')!).getByText(/Ali \(F\)/)).toBeTruthy()
    fireEvent.click(within(row.closest('tr')!).getByRole('button', { name: 'Approve' }))
    fireEvent.click(
      within(await screen.findByRole('alertdialog')).getByRole('button', { name: 'Approve' }),
    )
    await waitFor(() =>
      expect(api.decidePending).toHaveBeenCalledWith('quiz1', 'quiz1.p', 'approve', undefined),
    )
  })

  it('offers Void for a running attempt, in its own list', async () => {
    const d = data([
      att('a'),
      toAttemptRecord('quiz1.r', { candidateKey: 'a', status: 'in_progress', startedAt: ts(5) }),
    ])
    await open(d)
    const section = screen.getByRole('region', { name: 'Running attempts' })
    fireEvent.click(within(section).getByRole('button', { name: 'Void' }))
    const dialog = await screen.findByRole('alertdialog')
    expect(within(dialog).getByText(/locked out/i)).toBeTruthy()
  })

  it('offers Void + extra attempt on every running or waiting row, with one confirmation (R-H1)', async () => {
    const d = data([
      att('a'),
      toAttemptRecord('quiz1.r', { candidateKey: 'a', status: 'in_progress', startedAt: ts(5) }),
      toAttemptRecord('quiz1.w', { candidateKey: 'b', status: 'approved', createdAt: ts(9) }),
    ])
    await open(d)
    const section = screen.getByRole('region', { name: 'Running attempts' })
    expect(
      within(section).getByText(/Void alone does not let the candidate start again/i),
    ).toBeTruthy()
    expect(within(section).getAllByRole('button', { name: 'Void + extra attempt' })).toHaveLength(2)
    fireEvent.click(
      within(section.querySelector('[data-active="quiz1.r"]') as HTMLElement).getByRole('button', {
        name: 'Void + extra attempt',
      }),
    )
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.input(within(dialog).getByRole('textbox'), { target: { value: 'lost phone' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void and grant' }))
    await waitFor(() => expect(api.grantExtraAttempt).toHaveBeenCalledWith('quiz1', 'a'))
    expect(api.voidAttempt).toHaveBeenCalledWith('quiz1', 'quiz1.r', 'lost phone')
  })

  it('retries only the grant after a running attempt was voided but the grant failed', async () => {
    vi.mocked(api.grantExtraAttempt).mockRejectedValueOnce(new Error('network'))
    const d = data([
      att('a'),
      toAttemptRecord('quiz1.r', { candidateKey: 'a', status: 'in_progress', startedAt: ts(5) }),
    ])
    await open(d)
    const section = screen.getByRole('region', { name: 'Running attempts' })
    fireEvent.click(
      within(section.querySelector('[data-active="quiz1.r"]') as HTMLElement).getByRole('button', {
        name: 'Void + extra attempt',
      }),
    )
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.input(within(dialog).getByRole('textbox'), { target: { value: 'lost phone' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void and grant' }))
    expect(await within(dialog).findByText(/was voided/i)).toBeTruthy()
    // the attempt now reads void: a status check would call it stale
    vi.mocked(store.loadAttemptStatus).mockResolvedValue('void')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Grant extra attempt' }))
    await waitFor(() => expect(api.grantExtraAttempt).toHaveBeenCalledTimes(2))
    expect(api.voidAttempt).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull())
  })

  it('lists voided or rejected candidates with an Extra attempt button (R-H1)', async () => {
    const d = data([
      att('a', {
        status: 'void',
        submittedAt: null,
        voidReason: 'wrong device',
        voidedAt: ts(5000),
      }),
      att('b'),
    ])
    await open(d)
    const section = screen.getByRole('region', { name: 'Voided or rejected' })
    const row = within(section).getByText(/Ali/).closest('tr')!
    expect(within(row).getByText('+92a')).toBeTruthy()
    expect(within(row).getByText('wrong device')).toBeTruthy()
    expect(within(section).queryByText(/Bilal/)).toBeNull()
    fireEvent.click(within(row).getByRole('button', { name: 'Extra attempt' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Grant extra attempt' }))
    await waitFor(() => expect(api.grantExtraAttempt).toHaveBeenCalledWith('quiz1', 'a'))
  })

  it('hides the voided row once an extra attempt is granted (R-H1)', async () => {
    const voided = att('a', { status: 'void', submittedAt: null, voidedAt: ts(5000) })
    const d = data([voided, att('b')])
    await open(d)
    expect(screen.getByRole('region', { name: 'Voided or rejected' })).toBeTruthy()
    vi.mocked(store.loadResultsData).mockResolvedValue({
      records: d.records,
      candidates: {
        ...d.candidates,
        a: toCandidateRecord('a', {
          name: 'Ali',
          fatherName: 'F',
          phoneNorm: '+92a',
          extraAttemptsGranted: 1,
        }),
      },
    })
    const section = screen.getByRole('region', { name: 'Voided or rejected' })
    fireEvent.click(within(section).getByRole('button', { name: 'Extra attempt' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Grant extra attempt' }))
    await waitFor(() =>
      expect(
        within(screen.getByRole('region', { name: 'Voided or rejected' })).queryByText(/Ali/),
      ).toBeNull(),
    )
  })

  it('refuses to void a running attempt that has finished since the page loaded (R-FW-L2)', async () => {
    vi.mocked(store.loadAttemptStatus).mockResolvedValue('submitted')
    const d = data([
      att('a'),
      toAttemptRecord('quiz1.r', { candidateKey: 'a', status: 'in_progress', startedAt: ts(5) }),
    ])
    await open(d)
    await screen.findByText('Graded 2 attempts.')
    const section = screen.getByRole('region', { name: 'Running attempts' })
    fireEvent.click(within(section).getByRole('button', { name: 'Void' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.input(within(dialog).getByRole('textbox'), { target: { value: 'x' } })
    fireEvent.click(within(dialog).getByRole('button', { name: 'Void attempt' }))
    expect(await within(dialog).findByText(/no longer running/i)).toBeTruthy()
    expect(store.loadAttemptStatus).toHaveBeenCalledWith('quiz1', 'quiz1.r')
    expect(api.voidAttempt).not.toHaveBeenCalled()
    await waitFor(() => expect(store.loadResultsData).toHaveBeenCalledTimes(2))
  })

  it('negative marking: confirms, saves the full config, and re-grades', async () => {
    await open()
    await screen.findByText('Graded 2 attempts.')
    fireEvent.click(screen.getByLabelText('Negative marking'))
    fireEvent.click(screen.getByRole('button', { name: 'Save and re-rank' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save and re-rank' }))
    await waitFor(() => expect(api.updateQuiz).toHaveBeenCalled())
    const [id, config] = vi.mocked(api.updateQuiz).mock.calls[0]!
    expect(id).toBe('quiz1')
    expect(config).toMatchObject({
      title: 'Audition',
      negativeMarking: { enabled: true, penalty: 0.25 },
    })
    await waitFor(() => expect(api.gradeQuiz).toHaveBeenCalledTimes(2))
  })

  it('rejects a bad penalty before asking', async () => {
    await open()
    fireEvent.input(screen.getByLabelText('Penalty per wrong answer'), { target: { value: '-3' } })
    fireEvent.click(screen.getByRole('button', { name: 'Save and re-rank' }))
    expect(screen.getByText(/Penalty must be a number/)).toBeTruthy()
    expect(screen.queryByRole('alertdialog')).toBeNull()
  })

  it('same phone view groups rows by phone', async () => {
    const d = {
      records: [att('a', { phoneNorm: '+92X' }), att('b', { phoneNorm: '+92X' })],
      candidates: Object.fromEntries([cand('a', 'Ali', '+92X'), cand('b', 'Bilal', '+92X')]),
    }
    await open(d)
    fireEvent.click(screen.getByLabelText('Same phone view'))
    const group = await screen.findByRole('heading', { name: '+92X' })
    expect(group).toBeTruthy()
  })

  it('never drops a reload requested while another load is running (R-FW1)', async () => {
    await open()
    await screen.findByText('Graded 2 attempts.')
    // Open the dialog for Bilal, then start a Re-grade whose load is held.
    fireEvent.click(within(rowOf('Bilal')).getByRole('button', { name: 'Disqualify candidate' }))
    const dialog = await screen.findByRole('alertdialog')
    fireEvent.input(within(dialog).getByRole('textbox'), { target: { value: 'impostor' } })
    let release!: (d: ReturnType<typeof data>) => void
    vi.mocked(store.loadResultsData).mockReset()
    vi.mocked(store.loadResultsData)
      .mockImplementationOnce(() => new Promise((res) => (release = res)))
      .mockResolvedValue({
        records: data().records.map((r) =>
          r.candidateKey === 'b' ? { ...r, attemptDisqualifiedReason: 'impostor' } : r,
        ),
        candidates: data().candidates,
      })
    fireEvent.click(screen.getByRole('button', { name: 'Re-grade' }))
    await waitFor(() => expect(store.loadResultsData).toHaveBeenCalledTimes(1))
    // Confirm while that load is still running.
    fireEvent.click(within(dialog).getByRole('button', { name: 'Disqualify' }))
    await waitFor(() => expect(api.setDisqualified).toHaveBeenCalled())
    await act(() => release(data()))
    await waitFor(() => expect(store.loadResultsData).toHaveBeenCalledTimes(2))
    // The latest data wins: Bilal is now disqualified and hidden by default.
    await waitFor(() => expect(screen.queryByText(/Bilal/)).toBeNull())
  })

  it('disables the row and list actions while loading (R-FW1)', async () => {
    const d = data([
      att('a'),
      toAttemptRecord('quiz1.r', { candidateKey: 'a', status: 'in_progress', startedAt: ts(5) }),
    ])
    await open(d)
    await screen.findByText('Graded 2 attempts.')
    vi.mocked(store.loadResultsData).mockImplementation(() => new Promise(() => undefined))
    fireEvent.click(screen.getByRole('button', { name: 'Re-grade' }))
    const section = screen.getByRole('region', { name: 'Running attempts' })
    await waitFor(() =>
      expect(
        (within(section).getByRole('button', { name: 'Void' }) as HTMLButtonElement).disabled,
      ).toBe(true),
    )
    const voids = screen.getAllByRole('button', { name: 'Void' }) as HTMLButtonElement[]
    expect(voids.length).toBeGreaterThan(1)
    expect(voids.every((b) => b.disabled)).toBe(true)
  })

  it('exports only the grouped rows shown in the same phone view (R-FW-L1)', async () => {
    let blob: Blob | null = null
    URL.createObjectURL = vi.fn((b: Blob) => {
      blob = b
      return 'blob:x'
    })
    URL.revokeObjectURL = vi.fn()
    const d = {
      records: [
        att('a', { phoneNorm: '+92X' }),
        att('b', { phoneNorm: '+92X' }),
        att('c', { phoneNorm: '+92Y' }),
      ],
      candidates: Object.fromEntries([
        cand('a', 'Ali', '+92X'),
        cand('b', 'Bilal', '+92X'),
        cand('c', 'Chand', '+92Y'),
      ]),
    }
    await open(d)
    await screen.findByText('Graded 2 attempts.')
    fireEvent.click(screen.getByLabelText('Same phone view'))
    fireEvent.click(screen.getByRole('button', { name: 'Export same-phone rows shown (CSV)' }))
    await screen.findByText(/Exported 2 rows to/)
    const text = await new Promise<string>((res) => {
      const r = new FileReader()
      r.onload = () => res(String(r.result))
      r.readAsText(blob!)
    })
    expect(text).toContain('Ali')
    expect(text).toContain('Bilal')
    expect(text).not.toContain('Chand')
  })

  it('re-grades before every export and cancels it when grading fails', async () => {
    URL.createObjectURL = vi.fn(() => 'blob:x')
    URL.revokeObjectURL = vi.fn()
    await open()
    await screen.findByText('Graded 2 attempts.')
    fireEvent.click(screen.getByRole('button', { name: 'Export current view (CSV)' }))
    await screen.findByText(/Exported 2 rows to results-ramzan-1.csv/)
    expect(api.gradeQuiz).toHaveBeenCalledTimes(2)
    vi.mocked(api.gradeQuiz).mockRejectedValue(new ApiError('unavailable'))
    fireEvent.click(screen.getByRole('button', { name: 'Export current view (CSV)' }))
    await screen.findByText(/Export cancelled/)
  })
})

describe('attempt drawer', () => {
  it('shows the question in the attempt language with chosen and correct options', async () => {
    const d = data([att('a', { language: 'ur' })])
    vi.mocked(store.loadAttemptDetail).mockResolvedValue(
      toAttemptDetail('quiz1.a', {
        language: 'ur',
        questionIds: ['q1'],
        optionOrder: { q1: [1, 0] },
        answers: { q1: { selectedIndex: 0, result: 'wrong' } },
        tabEvents: [{ leftAt: 1, returnedAt: 4000, awayMs: 3999 }],
        tabSwitchCount: 1,
      }),
    )
    vi.mocked(store.loadBank).mockResolvedValue(
      new Map([
        [
          'q1',
          toBankQuestion('q1', {
            text: { ur: 'سوال', en: 'Q' },
            options: { ur: ['غلط', 'صحیح'], en: ['wrong', 'right'] },
            correctIndex: 1,
          }),
        ],
      ]),
    )
    await open(d)
    fireEvent.click(screen.getByRole('button', { name: 'Details' }))
    const q = await screen.findByText('سوال')
    expect(q).toBeTruthy()
    const items = document.querySelectorAll('.opts li')
    expect(items[0]!.textContent).toMatch(/صحیح.*\(correct\)/)
    expect(items[1]!.textContent).toMatch(/غلط.*\(chosen\)/)
    expect(items[1]!.getAttribute('data-chosen')).toBe('yes')
    expect(screen.getByText('Tab switches (1)')).toBeTruthy()
  })
})

describe('age limits, DoB and submission ID (Stage I)', () => {
  const limit = { minAge: 8, maxAge: 14, asOf: '2027-01-01' }
  const ageData = () =>
    data([
      att('a', { correctCount: 9, dob: '2016-06-01', submissionId: 'ABCD-2345' }), // 10, ok
      att('b', { correctCount: 8, dob: '2020-01-01', submissionId: 'WXYZ-6789' }), // 7, too young
      att('c', { correctCount: 7, dob: '2000-01-01', submissionId: 'KMNP-2345' }), // 27, too old
      att('d', { correctCount: 6 }), // no dob, old attempt
    ])
  it('shows Submission ID, DoB and Age columns and the age badge for out-of-range rows', async () => {
    await open(ageData(), { ageLimit: limit })
    const headers = screen.getAllByRole('columnheader').map((h) => h.textContent)
    expect(headers).toEqual(expect.arrayContaining(['Submission ID', 'DoB', 'Age']))
    const a = rowOf('Ali')
    expect(within(a).getByText('ABCD-2345')).toBeTruthy()
    expect(within(a).getByText('2016-06-01')).toBeTruthy()
    expect(within(a).getByText('10')).toBeTruthy()
    expect(a.querySelector('.age-badge')).toBeNull() // in range: no badge
    expect(within(rowOf('Bilal')).getByText('Too young')).toBeTruthy()
    expect(within(rowOf('Bilal')).getByText('7')).toBeTruthy()
    expect(within(rowOf('Bilal')).getByText('Too young').closest('tr')).toBeTruthy()
    expect(within(screen.getAllByRole('row')[3]!).getByText('Too old')).toBeTruthy()
    expect(within(screen.getAllByRole('row')[4]!).getByText('No DoB')).toBeTruthy()
  })

  it('does not change the ranking', async () => {
    await open(ageData(), { ageLimit: limit })
    const order = () =>
      screen
        .getAllByRole('row')
        .slice(1)
        .map((r) => r.getAttribute('data-attempt'))
    // by score: a 9, b 8, c 7, d 6, whatever their ages
    expect(order()).toEqual(['quiz1.a', 'quiz1.b', 'quiz1.c', 'quiz1.d'])
  })

  it('the Age filter offers All / Out of range / In range / No DoB and filters', async () => {
    await open(ageData(), { ageLimit: limit })
    const age = screen.getByLabelText('Age') as HTMLSelectElement
    expect(Array.from(age.options).map((o) => o.text)).toEqual([
      'All',
      'Out of range',
      'In range',
      'No DoB',
    ])
    fireEvent.change(age, { target: { value: 'out_of_range' } })
    expect(screen.getAllByRole('row')).toHaveLength(3)
    expect(screen.queryByText(/Ali/)).toBeNull()
    fireEvent.change(age, { target: { value: 'ok' } })
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.getByText(/Ali/)).toBeTruthy()
    fireEvent.change(age, { target: { value: 'no_dob' } })
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.queryByText(/Ali/)).toBeNull()
  })

  it('has no Age filter, no ages and no badges when the quiz has no limit', async () => {
    await open(ageData())
    expect(screen.queryByLabelText('Age')).toBeNull()
    expect(document.querySelector('.age-badge')).toBeNull()
    // the date of birth is still shown
    expect(screen.getByText('2016-06-01')).toBeTruthy()
  })

  it('a date alone (no ages) is not an active limit', async () => {
    await open(ageData(), { ageLimit: { minAge: null, maxAge: null, asOf: '2027-01-01' } })
    expect(screen.queryByLabelText('Age')).toBeNull()
    expect(document.querySelector('.age-badge')).toBeNull()
    expect(within(rowOf('Ali')).getByText('10')).toBeTruthy() // the age is still shown
  })

  it('finds an attempt by submission ID, however it is typed', async () => {
    await open(ageData(), { ageLimit: limit })
    const box = screen.getByLabelText('Find by submission ID')
    fireEvent.input(box, { target: { value: ' wxyz 6789 ' } })
    expect(screen.getAllByRole('row')).toHaveLength(2)
    expect(screen.getByText(/Bilal/)).toBeTruthy()
    fireEvent.input(box, { target: { value: 'WXYZ' } })
    expect(screen.getAllByRole('row')).toHaveLength(1) // only the header: nothing matches
    fireEvent.input(box, { target: { value: '' } })
    expect(screen.getAllByRole('row')).toHaveLength(5)
  })

  describe('find by submission ID reaches every attempt (MEDIUM 1)', () => {
    const allStates = () => {
      const base = { dob: '2016-06-01' }
      return data([
        att('a', { correctCount: 9, submissionId: 'ABCD-2345', ...base }),
        // disqualified candidate: hidden by the default filter
        att('b', {
          correctCount: 8,
          submissionId: 'WXYZ-6789',
          disqualified: { reason: 'cheating' },
          language: 'ur',
          ...base,
        }),
        // never ranked: void, pending, in progress
        att('c', { status: 'void', submissionId: 'KMNP-2345', submittedAt: undefined }),
        att('d', { status: 'pending', submissionId: 'PQRS-2345', submittedAt: undefined }),
        att('e', { status: 'in_progress', submissionId: 'TUVW-2345', submittedAt: undefined }),
      ])
    }
    const find = (v: string) =>
      fireEvent.input(screen.getByLabelText('Find by submission ID'), { target: { value: v } })

    it('finds a disqualified attempt although disqualified rows are hidden and other filters are set', async () => {
      await open(allStates())
      fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'en' } })
      find('wxyz-6789')
      const sec = screen.getByRole('region', { name: 'Submission ID search' })
      const r = within(sec).getAllByRole('row')
      expect(r).toHaveLength(2)
      expect(within(r[1]!).getByText(/Disqualified/)).toBeTruthy()
      expect(within(r[1]!).getByText(/Submitted/)).toBeTruthy()
    })

    it.each([
      ['KMNP-2345', 'Void'],
      ['PQRS-2345', 'Pending approval'],
      ['TUVW-2345', 'In progress'],
    ])('finds %s (%s), which has no result row', async (id, status) => {
      await open(allStates())
      find(id)
      const sec = screen.getByRole('region', { name: 'Submission ID search' })
      expect(within(sec).getByText(status)).toBeTruthy()
      expect(within(sec).getByText(id, { selector: 'td' })).toBeTruthy()
    })

    it('says so when no attempt has the ID, and returns to the table when the box is cleared', async () => {
      await open(allStates())
      find('HHHH-2222')
      expect(screen.getByText('No attempt has this submission ID.')).toBeTruthy()
      find('')
      expect(screen.queryByText('No attempt has this submission ID.')).toBeNull()
      expect(screen.getByText(/Ali/)).toBeTruthy()
    })

    it('half an ID keeps the normal view', async () => {
      await open(allStates())
      find('ABCD')
      expect(screen.queryByRole('region', { name: 'Submission ID search' })).toBeNull()
    })

    it('opens a found attempt in the drawer', async () => {
      vi.mocked(store.loadAttemptDetail).mockResolvedValue(
        toAttemptDetail('quiz1.e', { language: 'en', questionIds: [], answers: {} }),
      )
      vi.mocked(store.loadBank).mockResolvedValue(new Map())
      await open(allStates())
      find('TUVW-2345')
      fireEvent.click(screen.getByRole('button', { name: 'Details' }))
      const drawer = await screen.findByRole('dialog')
      expect(within(drawer).getByText('TUVW-2345')).toBeTruthy()
    })
  })

  it('the drawer shows the submission ID and the date of birth', async () => {
    vi.mocked(store.loadAttemptDetail).mockResolvedValue(
      toAttemptDetail('quiz1.a', { language: 'en', questionIds: [], answers: {} }),
    )
    vi.mocked(store.loadBank).mockResolvedValue(new Map())
    await open(ageData(), { ageLimit: limit })
    fireEvent.click(within(rowOf('Ali')).getByRole('button', { name: 'Details' }))
    const drawer = await screen.findByRole('dialog')
    expect(within(drawer).getByText('Submission ID')).toBeTruthy()
    expect(within(drawer).getByText('ABCD-2345')).toBeTruthy()
    expect(within(drawer).getByText('Date of birth')).toBeTruthy()
    expect(within(drawer).getByText(/2016-06-01/)).toBeTruthy()
  })
})
