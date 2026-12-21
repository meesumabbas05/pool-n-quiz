import { act } from 'preact/test-utils'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { ApiError } from './api-error.js'

vi.mock('./firebase.js', () => ({ firestore: {}, auth: {}, functions: {} }))
vi.mock('./api.js', () => ({
  saveWindow: vi.fn(),
  deleteWindow: vi.fn(),
  setManualState: vi.fn(),
}))
const qr = vi.hoisted(() => ({ toDataURL: vi.fn() }))
vi.mock('qrcode', () => ({ default: qr }))

type Doc = {
  id: string
  metadata: { fromCache: boolean }
  exists(): boolean
  data(): Record<string, unknown> | undefined
}
type Snap = { docs: { id: string; data: () => Record<string, unknown> }[] }
const state = vi.hoisted(() => ({
  listeners: {} as Record<string, (s: never) => void>,
}))
vi.mock('firebase/firestore', () => ({
  doc: (_db: unknown, ...p: string[]) => p.join('/'),
  collection: (_db: unknown, path: string) => path,
  onSnapshot: (path: string, ...rest: unknown[]) => {
    // (ref, next, error) for collections; (ref, { includeMetadataChanges }, next, error) for the quiz doc
    state.listeners[path] = rest.find((r) => typeof r === 'function') as (s: never) => void
    return () => undefined
  },
}))

const { saveWindow, deleteWindow, setManualState } = await import('./api.js')
const { QuizLink } = await import('./QuizLink.js')

const ts = (ms: number) => ({ toMillis: () => ms })
const quizDoc = (manual: Record<string, unknown> | null = null): Doc => ({
  id: 'quiz1',
  metadata: { fromCache: false },
  exists: () => true,
  data: () => ({
    title: 'Audition',
    slug: 'ramzan-1',
    manualState: manual ?? { state: null, until: null, setAt: null },
  }),
})
const push = (path: string, snap: Doc | Snap) => act(() => state.listeners[path]!(snap as never))

async function open(manual: Record<string, unknown> | null = null, windows: Snap['docs'] = []) {
  render(<QuizLink quizId="quiz1" />)
  await push('quizzes/quiz1', quizDoc(manual))
  await push('quizzes/quiz1/windows', { docs: windows })
  await screen.findByRole('heading', { name: 'Link and opening times' })
}
const win = (id: string, label: string, start: number, end: number) => ({
  id,
  data: () => ({ label, startAt: ts(start), endAt: ts(end) }),
})
const typeInto = (label: string, value: string) =>
  fireEvent.input(screen.getByLabelText(label), { target: { value } })

beforeEach(() => {
  state.listeners = {}
  qr.toDataURL.mockReset().mockResolvedValue('data:image/png;base64,QRDATA')
  vi.mocked(saveWindow).mockReset().mockResolvedValue({ windowId: 'w' })
  vi.mocked(deleteWindow).mockReset().mockResolvedValue({ ok: true })
  vi.mocked(setManualState)
    .mockReset()
    .mockResolvedValue({
      manualState: { state: 'open', until: null, setAt: 1 },
    })
})

describe('link and QR code', () => {
  it('shows the fixed link and a QR code that downloads as a PNG', async () => {
    await open()
    const url = `${location.origin}/q/ramzan-1`
    expect((screen.getByLabelText('Quiz link') as HTMLInputElement).value).toBe(url)
    const img = await screen.findByAltText(`QR code for ${url}`)
    expect(img.getAttribute('src')).toBe('data:image/png;base64,QRDATA')
    expect(qr.toDataURL.mock.calls[0]![0]).toBe(url)
    const dl = screen.getByRole('link', { name: /Download QR code/ })
    expect(dl.getAttribute('download')).toBe('quiz-ramzan-1-qr.png')
    expect(dl.getAttribute('href')).toBe('data:image/png;base64,QRDATA')
  })

  it('says so when the QR code cannot be made', async () => {
    qr.toDataURL.mockRejectedValue(new Error('x'))
    await open()
    expect(await screen.findByText(/QR code could not be made/)).toBeTruthy()
    expect(screen.getByLabelText('Quiz link')).toBeTruthy()
  })

  it('says so when the quiz does not exist', async () => {
    render(<QuizLink quizId="quiz1" />)
    await push('quizzes/quiz1', {
      id: 'quiz1',
      metadata: { fromCache: false },
      exists: () => false,
      data: () => undefined,
    })
    expect(await screen.findByRole('alert')).toBeTruthy()
  })

  it('a cached "does not exist" keeps loading; the server snapshot then shows the page (Review J-M5)', async () => {
    render(<QuizLink quizId="quiz1" />)
    await push('quizzes/quiz1', {
      id: 'quiz1',
      metadata: { fromCache: true },
      exists: () => false,
      data: () => undefined,
    })
    expect(screen.queryByText(/Quiz not found/)).toBeNull()
    expect(screen.getByText('Loading…')).toBeTruthy()
    await push('quizzes/quiz1', quizDoc())
    await push('quizzes/quiz1/windows', { docs: [] })
    await screen.findByRole('heading', { name: 'Link and opening times' })
  })
})

describe('open state', () => {
  it('shows closed with nothing scheduled', async () => {
    await open()
    expect(screen.getByRole('status', { name: '' }).getAttribute('data-open')).toBe('no')
    expect(screen.getByText('Closed')).toBeTruthy()
  })

  it('shows open now inside a window, with its label', async () => {
    const now = Date.now()
    await open(null, [win('w1', 'Hall A', now - 60_000, now + 3_600_000)])
    expect(screen.getByText(/Open now: Hall A/)).toBeTruthy()
  })

  it('shows a manual open with its automatic close', async () => {
    const now = Date.now()
    await open({ state: 'open', setAt: ts(now - 1000), until: ts(now + 3_600_000) })
    expect(screen.getByText(/switched on by hand/)).toBeTruthy()
    expect(screen.getByText(/Closes automatically/)).toBeTruthy()
  })
})

describe('open state clock', () => {
  it('judges a switch set after the page was opened against the current time', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    try {
      const opened = new Date('2026-12-21T10:00:00Z').getTime()
      vi.setSystemTime(opened)
      await open()
      expect(screen.getByText('Closed')).toBeTruthy()
      // five seconds later the server stamped the switch (after the page was opened)
      vi.setSystemTime(opened + 5000)
      await push('quizzes/quiz1', quizDoc({ state: 'open', setAt: ts(opened + 3000), until: null }))
      expect(screen.getByText(/switched on by hand/)).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })
})

describe('manual switch', () => {
  it('opens now with no automatic close when the hours box is empty', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Open now' }))
    await waitFor(() => expect(setManualState).toHaveBeenCalledWith('quiz1', 'open', undefined))
  })

  it('opens now with close-after hours', async () => {
    await open()
    typeInto('Close after hours', '2.5')
    fireEvent.click(screen.getByRole('button', { name: 'Open now' }))
    await waitFor(() => expect(setManualState).toHaveBeenCalledWith('quiz1', 'open', 2.5))
  })

  it('refuses bad hours at the field without calling the server', async () => {
    await open()
    for (const bad of ['0', '-2', 'abc', '721']) {
      typeInto('Close after hours', bad)
      fireEvent.click(screen.getByRole('button', { name: 'Open now' }))
      const err = await screen.findByText(/hours above 0, up to 720/)
      expect(err.getAttribute('data-field')).toBe('closeAfterHours')
    }
    expect(setManualState).not.toHaveBeenCalled()
  })

  it('closes now, and clears the switch only when one is set', async () => {
    await open()
    expect(
      (screen.getByRole('button', { name: 'Clear manual switch' }) as HTMLButtonElement).disabled,
    ).toBe(true)
    fireEvent.click(screen.getByRole('button', { name: 'Close now' }))
    await waitFor(() => expect(setManualState).toHaveBeenCalledWith('quiz1', 'closed', undefined))
    await push('quizzes/quiz1', quizDoc({ state: 'closed', setAt: ts(Date.now()), until: null }))
    fireEvent.click(screen.getByRole('button', { name: 'Clear manual switch' }))
    await waitFor(() => expect(setManualState).toHaveBeenCalledWith('quiz1', null, undefined))
  })

  it('shows a server field error at the hours box and other errors as a message', async () => {
    await open()
    vi.mocked(setManualState).mockRejectedValueOnce(
      new ApiError('validation_failed', [
        { field: 'closeAfterHours', code: 'close_after_invalid' },
      ]),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Open now' }))
    expect((await screen.findByText(/hours above 0/)).getAttribute('data-field')).toBe(
      'closeAfterHours',
    )
    vi.mocked(setManualState).mockRejectedValueOnce(new ApiError('not_owner'))
    fireEvent.click(screen.getByRole('button', { name: 'Close now' }))
    expect(await screen.findByText(/not the owner/)).toBeTruthy()
  })
})

describe('windows editor', () => {
  it('lists windows in time order', async () => {
    await open(null, [win('b', 'Later', 5000, 9000), win('a', 'Sooner', 1000, 2000)])
    const items = screen.getAllByRole('listitem')
    expect(items.map((li) => li.getAttribute('data-window'))).toEqual(['a', 'b'])
  })

  it('adds a window with the entered times', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Add window' }))
    typeInto('Window label', ' Hall A ')
    typeInto('Window start', '2026-12-21T18:00')
    typeInto('Window end', '2026-12-21T20:30')
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }))
    await waitFor(() =>
      expect(saveWindow).toHaveBeenCalledWith('quiz1', {
        label: 'Hall A',
        startAt: new Date(2026, 11, 21, 18, 0).getTime(),
        endAt: new Date(2026, 11, 21, 20, 30).getTime(),
      }),
    )
    await waitFor(() => expect(screen.queryByRole('form', { name: 'Add window' })).toBeNull())
  })

  it('blocks an end that is not after the start, with the message on the window', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Add window' }))
    typeInto('Window start', '2026-12-21T18:00')
    typeInto('Window end', '2026-12-21T18:00')
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }))
    const err = await screen.findByText('The end must be after the start.')
    expect(err.getAttribute('data-field')).toBe('window')
    expect(saveWindow).not.toHaveBeenCalled()
  })

  it('asks for empty times at their fields', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Add window' }))
    typeInto('Window start', '')
    typeInto('Window end', '')
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }))
    const errs = await screen.findAllByText('This field is required.')
    expect(errs.map((e) => e.getAttribute('data-field')).sort()).toEqual([
      'window.endAt',
      'window.startAt',
    ])
  })

  it('places server errors at the right field', async () => {
    await open()
    fireEvent.click(screen.getByRole('button', { name: 'Add window' }))
    vi.mocked(saveWindow).mockRejectedValueOnce(
      new ApiError('validation_failed', [
        { field: 'window.label', code: 'label_too_long' },
        { field: 'window', code: 'window_invalid' },
      ]),
    )
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }))
    expect((await screen.findByText(/label is too long/)).getAttribute('data-field')).toBe(
      'window.label',
    )
    expect(screen.getByText('The end must be after the start.').getAttribute('data-field')).toBe(
      'window',
    )
    vi.mocked(saveWindow).mockRejectedValueOnce(new ApiError('not_owner'))
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }))
    expect(await screen.findByText(/not the owner/)).toBeTruthy()
  })

  it('edits an existing window in place (same id)', async () => {
    await open(null, [
      win(
        'w1',
        'Hall',
        new Date(2026, 11, 21, 9, 0).getTime(),
        new Date(2026, 11, 21, 11, 0).getTime(),
      ),
    ])
    fireEvent.click(within(screen.getByRole('listitem')).getByRole('button', { name: 'Edit' }))
    expect((screen.getByLabelText('Window label') as HTMLInputElement).value).toBe('Hall')
    typeInto('Window end', '2026-12-21T12:00')
    fireEvent.click(screen.getByRole('button', { name: 'Save window' }))
    await waitFor(() =>
      expect(saveWindow).toHaveBeenCalledWith('quiz1', {
        id: 'w1',
        label: 'Hall',
        startAt: new Date(2026, 11, 21, 9, 0).getTime(),
        endAt: new Date(2026, 11, 21, 12, 0).getTime(),
      }),
    )
  })

  it('deletes a window after confirming', async () => {
    await open(null, [win('w1', 'Hall', 1000, 2000)])
    const confirm = vi.spyOn(window, 'confirm')
    confirm.mockReturnValueOnce(false)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(deleteWindow).not.toHaveBeenCalled()
    confirm.mockReturnValueOnce(true)
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    await waitFor(() => expect(deleteWindow).toHaveBeenCalledWith('quiz1', 'w1'))
    confirm.mockRestore()
  })

  it('shows a delete failure', async () => {
    await open(null, [win('w1', 'Hall', 1000, 2000)])
    vi.spyOn(window, 'confirm').mockReturnValue(true)
    vi.mocked(deleteWindow).mockRejectedValueOnce(new ApiError('window_not_found'))
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }))
    expect(await screen.findByText(/no longer exists/)).toBeTruthy()
  })
})
