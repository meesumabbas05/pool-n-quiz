import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { ApiError } from './api-error.js'
import { QuestionEditor } from './QuestionEditor.js'
import { emptyDraft } from './question-form.js'

const categories = [
  { id: 'fiqh', name: 'Fiqh', count: 3 },
  { id: 'seerah', name: 'Seerah', count: 1 },
]

function setup(onSave = vi.fn().mockResolvedValue(undefined)) {
  render(
    <QuestionEditor
      initial={emptyDraft(['ur', 'en'], 'fiqh')}
      languages={['ur', 'en']}
      categories={categories}
      onSave={onSave}
      onCancel={vi.fn()}
    />,
  )
  return onSave
}
const type = (label: string, value: string) =>
  fireEvent.input(screen.getByLabelText(label), { target: { value } })

function fillValid() {
  type('Question text (Urdu)', 'سوال')
  type('Question text (English)', 'Question')
  type('Option A (Urdu)', 'ا')
  type('Option B (Urdu)', 'ب')
  type('Option A (English)', 'a')
  type('Option B (English)', 'b')
}

describe('QuestionEditor', () => {
  it('shows each client-side problem next to its field and does not save', () => {
    const onSave = setup()
    fireEvent.click(screen.getByRole('button', { name: /save question/i }))
    expect(onSave).not.toHaveBeenCalled()
    expect(document.querySelector('[data-field="text.ur"]')?.textContent).toMatch(
      /question text is empty/,
    )
    expect(document.querySelector('[data-field="options.en.0"]')?.textContent).toMatch(
      /option is empty/,
    )
  })

  it('saves a valid question with a trimmed payload', async () => {
    const onSave = setup()
    fillValid()
    fireEvent.change(screen.getByLabelText('Correct option'), { target: { value: '1' } })
    fireEvent.click(screen.getByRole('button', { name: /save question/i }))
    await waitFor(() => expect(onSave).toHaveBeenCalled())
    expect(onSave.mock.calls[0]![0]).toEqual({
      externalId: null,
      categoryId: 'fiqh',
      text: { ur: 'سوال', en: 'Question' },
      options: { ur: ['ا', 'ب'], en: ['a', 'b'] },
      correctIndex: 1,
      image: null,
      active: true,
    })
  })

  it('adds an option for every language and limits to six', () => {
    setup()
    for (let i = 0; i < 6; i++) fireEvent.click(screen.getByRole('button', { name: /add option/i }))
    expect(screen.getAllByLabelText(/^Option [A-F] \(Urdu\)$/)).toHaveLength(6)
    expect(screen.getAllByLabelText(/^Option [A-F] \(English\)$/)).toHaveLength(6)
    expect(
      (screen.getByRole('button', { name: /add option/i }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it('places server errors at the right field with a readable message', async () => {
    const onSave = vi.fn().mockRejectedValue(
      new ApiError('validation_failed', [
        { field: 'question', code: 'unknown_category' },
        { field: 'question', code: 'invalid_id' },
      ]),
    )
    setup(onSave)
    fillValid()
    fireEvent.click(screen.getByRole('button', { name: /save question/i }))
    await waitFor(() => expect(document.querySelector('[data-field="categoryId"]')).toBeTruthy())
    expect(document.querySelector('[data-field="categoryId"]')?.textContent).toMatch(
      /does not exist/,
    )
    expect(document.querySelector('[data-field="externalId"]')?.textContent).toMatch(
      /letters, digits/,
    )
  })

  it('shows other failures at the top of the form', async () => {
    setup(vi.fn().mockRejectedValue(new ApiError('not_owner')))
    fillValid()
    fireEvent.click(screen.getByRole('button', { name: /save question/i }))
    await waitFor(() =>
      expect(document.querySelector('[data-field="question"]')?.textContent).toMatch(
        /not the owner/,
      ),
    )
  })
})
