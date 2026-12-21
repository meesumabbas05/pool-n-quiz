import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/preact'
import { ApiError } from './api-error.js'
import { defaultConfig } from './quiz-form.js'
import type { QuizRow } from './quiz-doc.js'

vi.mock('./firebase.js', () => ({ firestore: {}, auth: {}, functions: {} }))
vi.mock('./api.js', () => ({ importQuestions: vi.fn(), updateQuiz: vi.fn() }))
vi.mock('./read-table.js', async (orig) => ({
  ...(await orig<typeof import('./read-table.js')>()),
  readTable: vi.fn(),
}))

const { importQuestions, updateQuiz } = await import('./api.js')
const { readTable, FileReadError } = await import('./read-table.js')
const { ImportWizard } = await import('./ImportWizard.js')

const headers = [
  'ID',
  'Category',
  'Question (Urdu)',
  'Question (English)',
  'A urdu',
  'B urdu',
  'A english',
  'B english',
  'Answer',
]
const rows = [
  ['Q1', 'Fiqh', 'سوال ایک', 'Question one', 'ا', 'ب', 'a', 'b', 'B'],
  ['Q2', 'Hadith', 'سوال دو', 'Question two', 'ا', 'ب', 'a', 'b', 'A'],
  ['Q3', 'Hadith', 'سوال تین', 'Question three', 'ا', 'ب', 'a', 'b', 'C'],
]

function quiz(over: Partial<QuizRow> = {}): QuizRow {
  return {
    id: 'quiz1',
    config: {
      ...defaultConfig(),
      title: 'Audition',
      slug: 'audition',
      languages: ['ur', 'en'],
      questionsPerAttempt: 4,
      categories: [
        { id: 'fiqh', name: 'Fiqh', count: 3 },
        { id: 'seerah', name: 'Seerah', count: 1 },
      ],
    },
    archived: false,
    locked: false,
    createdAtMs: 0,
    ownerUid: 'owner',
    ownerEmail: '',
    admins: [],
    ...over,
  }
}

async function upload() {
  vi.mocked(readTable).mockResolvedValue({ headers, rows })
  const input = screen.getByLabelText(/file/i) as HTMLInputElement
  fireEvent.change(input, {
    target: { files: [new File(['x'], 'bank.csv')] },
  })
  await screen.findByText(/3 rows, 9 columns/)
}
const next = () => fireEvent.click(screen.getByRole('button', { name: /^next$/i }))

beforeEach(() => {
  vi.mocked(importQuestions).mockReset()
  vi.mocked(updateQuiz).mockReset()
  vi.mocked(readTable).mockReset()
})

describe('ImportWizard', () => {
  it('page heading is "Import questions" with the quiz title as a clamped subtitle (Review J-M2)', () => {
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set()} />)
    expect(screen.getByRole('heading', { name: 'Import questions' })).toBeTruthy()
    const sub = document.querySelector('.subtitle') as HTMLElement
    expect(sub.getAttribute('title')).toBe(sub.textContent)
  })

  it('shows a readable message for a file that cannot be read', async () => {
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set()} />)
    vi.mocked(readTable).mockRejectedValue(new FileReadError('not_utf8'))
    fireEvent.change(screen.getByLabelText(/file/i), {
      target: { files: [new File(['x'], 'a.csv')] },
    })
    expect((await screen.findByRole('alert')).textContent).toMatch(/not UTF-8/)
    expect((screen.getByRole('button', { name: /^next$/i }) as HTMLButtonElement).disabled).toBe(
      true,
    )
  })

  it('shows the header and first rows after upload', async () => {
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set()} />)
    await upload()
    expect(screen.getByText('Question (Urdu)')).toBeTruthy()
    expect(screen.getByText('سوال ایک')).toBeTruthy()
  })

  it('auto-fills the column mapping and marks each match automatic or manual', async () => {
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set()} />)
    await upload()
    next()
    const select = screen.getByLabelText('Column for Question text (Urdu)') as HTMLSelectElement
    expect(select.value).toBe('col:2')
    const row = select.closest('tr')!
    expect(within(row).getByText('automatic')).toBeTruthy()
    fireEvent.change(select, { target: { value: 'col:3' } })
    expect(within(select.closest('tr')!).getByText('manual')).toBeTruthy()
    fireEvent.change(select, { target: { value: 'col:2' } })
  })

  it('blocks Next until the required fields are mapped, and supports fixed values', async () => {
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set()} />)
    await upload()
    next()
    fireEvent.change(screen.getByLabelText('Column for Category'), { target: { value: '' } })
    expect((screen.getByRole('button', { name: /^next$/i }) as HTMLButtonElement).disabled).toBe(
      true,
    )
    expect(screen.getByText(/Still needed: Category/)).toBeTruthy()
    fireEvent.change(screen.getByLabelText('Column for Category'), { target: { value: 'fixed' } })
    fireEvent.input(screen.getByLabelText('Fixed value for Category'), {
      target: { value: 'Fiqh' },
    })
    expect((screen.getByRole('button', { name: /^next$/i }) as HTMLButtonElement).disabled).toBe(
      false,
    )
  })

  it('requires a category choice, creates a new category via updateQuiz, previews and imports', async () => {
    vi.mocked(updateQuiz).mockResolvedValue({ ok: true })
    vi.mocked(importQuestions).mockResolvedValue({
      batchId: 'b1',
      created: 1,
      updated: 0,
      skipped: 0,
    })
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set(['Q1'])} />)
    await upload()
    next()
    next()
    // step 3: "Fiqh" matches, "Hadith" does not
    expect((screen.getByLabelText(/Category "Fiqh"/) as HTMLSelectElement).value).toBe('cat:fiqh')
    expect((screen.getByLabelText(/Category "Hadith"/) as HTMLSelectElement).value).toBe('')
    expect((screen.getByLabelText(/written as/) as HTMLSelectElement).value).toBe('letter')
    next()
    expect(await screen.findByText('Choose a category for this value.')).toBeTruthy()
    expect(updateQuiz).not.toHaveBeenCalled()

    fireEvent.change(screen.getByLabelText(/Category "Hadith"/), { target: { value: 'new' } })
    fireEvent.input(screen.getByLabelText('Questions per attempt from Hadith'), {
      target: { value: '0' },
    })
    next()
    expect(await screen.findByText(/whole number, at least 1/)).toBeTruthy()
    fireEvent.input(screen.getByLabelText('Questions per attempt from Hadith'), {
      target: { value: '2' },
    })
    next()

    // preview (step 4): the correct option is highlighted, Urdu is right-to-left
    await screen.findByRole('heading', { name: /4\. Preview/ })
    expect(updateQuiz).toHaveBeenCalledTimes(1)
    const [quizId, sent] = vi.mocked(updateQuiz).mock.calls[0]!
    expect(quizId).toBe('quiz1')
    expect(sent.questionsPerAttempt).toBe(6)
    expect(sent.categories.map((c) => c.name)).toEqual(['Fiqh', 'Seerah', 'Hadith'])
    const article = document.querySelector('[data-row="2"]')!
    expect(article.querySelector('div[dir="rtl"]')).toBeTruthy()
    expect(article.querySelectorAll('.correct')).toHaveLength(2)
    expect(within(article as HTMLElement).getAllByText(/\(correct\)/)).toHaveLength(2)
    next()

    // step 5: 2 good rows (Q1, Q2), 1 problem row (Q3: correct "C" with two options)
    await screen.findByRole('heading', { name: /5\. Validate/ })
    expect(screen.getByTestId('counts').textContent).toMatch(
      /2 rows are ready.*1 rows have problems/,
    )
    expect(
      screen.getByText(/Row 4:.*Correct answer:.*points to an option that does not exist/),
    ).toBeTruthy()
    expect(screen.getByRole('button', { name: /download problem rows/i })).toBeTruthy()
    // Q1 already exists: the update/skip choice appears
    expect(await screen.findByText(/1 rows have a question ID that already exists/)).toBeTruthy()
    fireEvent.click(screen.getByLabelText('Skip them'))
    fireEvent.click(screen.getByRole('button', { name: /import 2 good rows/i }))
    await screen.findByTestId('result')

    expect(importQuestions).toHaveBeenCalledTimes(1)
    const call = vi.mocked(importQuestions).mock.calls[0]![0]
    expect(call).toMatchObject({
      quizId: 'quiz1',
      fileName: 'bank.csv',
      rowsTotal: 3,
      problemCount: 1,
      onExisting: 'skip',
    })
    expect(
      call.questions.map((q) => [q.externalId, q.categoryId === 'fiqh' ? 'fiqh' : 'new']),
    ).toEqual([
      ['Q1', 'fiqh'],
      ['Q2', 'new'],
    ])
    expect(call.questions[0]!.correctIndex).toBe(1)
    expect(call.mapping.category).toEqual({ column: 1 })
  })

  it('lists over-long cells as problems with readable messages before anything is sent', async () => {
    const long = [
      ['Q1', 'Fiqh', 'سوال', 'Question one', 'ا', 'ب'.repeat(501), 'a', 'b', 'B'],
      ['Q2', 'Fiqh', 'سوال', 'Question two', 'ا', 'ب', 'a', 'b', 'B'],
    ]
    vi.mocked(readTable).mockResolvedValue({ headers, rows: long })
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set()} />)
    fireEvent.change(screen.getByLabelText(/file/i), {
      target: { files: [new File(['x'], 'bank.csv')] },
    })
    await screen.findByText(/2 rows, 9 columns/)
    next()
    next()
    next()
    await screen.findByRole('heading', { name: /4\. Preview/ })
    next()
    await screen.findByRole('heading', { name: /5\. Validate/ })
    expect(screen.getByTestId('counts').textContent).toMatch(
      /1 rows are ready.*1 rows have problems/,
    )
    expect(
      screen.getByText(/Row 2:.*An option is too long \(500 characters at most\)/),
    ).toBeTruthy()
    expect(importQuestions).not.toHaveBeenCalled()
  })

  it('does not offer new categories on a locked quiz', async () => {
    render(<ImportWizard quiz={quiz({ locked: true })} loadExistingIds={async () => new Set()} />)
    await upload()
    next()
    next()
    const options = screen.getAllByRole('option', { name: 'Create new category' })
    expect(options).toHaveLength(2)
    expect(options.every((o) => (o as HTMLOptionElement).disabled)).toBe(true)
    expect(screen.getByText(/new categories cannot be added/)).toBeTruthy()
  })

  it('shows a readable message when creating the category is refused', async () => {
    vi.mocked(updateQuiz).mockRejectedValue(new ApiError('locked_fields', [], ['categories']))
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set()} />)
    await upload()
    next()
    next()
    fireEvent.change(screen.getByLabelText(/Category "Hadith"/), { target: { value: 'new' } })
    next()
    expect((await screen.findByRole('alert')).textContent).toMatch(/already has attempts/)
  })

  it('reports server validation errors by sheet row when the import is refused', async () => {
    vi.mocked(importQuestions).mockRejectedValue(
      new ApiError('validation_failed', [{ field: 'questions[1]', code: 'unknown_category' }]),
    )
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set()} />)
    await upload()
    next()
    next()
    fireEvent.change(screen.getByLabelText(/Category "Hadith"/), {
      target: { value: 'cat:seerah' },
    })
    next()
    await screen.findByRole('heading', { name: /4\. Preview/ })
    next()
    await screen.findByRole('heading', { name: /5\. Validate/ })
    fireEvent.click(screen.getByRole('button', { name: /import \d+ good rows/i }))
    await waitFor(() =>
      expect(screen.getByRole('alert').textContent).toMatch(/Row 3: This category does not exist/),
    )
  })

  it('suggests the number format and asks for the text language when answers are option text', async () => {
    vi.mocked(readTable).mockResolvedValue({
      headers,
      rows: rows.map((r) => [...r.slice(0, 8), '2']),
    })
    render(<ImportWizard quiz={quiz()} loadExistingIds={async () => new Set()} />)
    fireEvent.change(screen.getByLabelText(/file/i), {
      target: { files: [new File(['x'], 'a.csv')] },
    })
    await screen.findByText(/3 rows/)
    next()
    next()
    expect((screen.getByLabelText(/written as/) as HTMLSelectElement).value).toBe('number')
    fireEvent.change(screen.getByLabelText(/written as/), { target: { value: 'text' } })
    expect(screen.getByLabelText(/Option text in language/)).toBeTruthy()
  })
})
