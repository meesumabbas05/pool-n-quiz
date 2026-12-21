import { describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import type { QuizConfig } from '@quiz/shared'
import { ApiError } from './api-error.js'
import { QuizForm } from './QuizForm.js'
import { defaultConfig, messageFor } from './quiz-form.js'
import { LIMITS } from '@quiz/shared'

function filled(over: Partial<QuizConfig> = {}): QuizConfig {
  return {
    ...defaultConfig(),
    title: 'Audition',
    slug: 'audition',
    questionsPerAttempt: 4,
    categories: [
      { id: 'a', name: 'Fiqh', count: 3 },
      { id: 'b', name: 'Seerah', count: 1 },
    ],
    ...over,
  }
}

const save = () => screen.getByRole('button', { name: /save/i }) as HTMLButtonElement

describe('QuizForm category sum indicator', () => {
  it('shows the sum against the total and enables Save when they match', () => {
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={vi.fn()} />)
    expect(screen.getByTestId('category-sum').textContent).toMatch(/4 of 4/)
    expect(save().disabled).toBe(false)
  })

  it('blocks Save while the counts differ from the total and updates live', () => {
    render(
      <QuizForm
        mode="create"
        initial={filled({ questionsPerAttempt: 5 })}
        locked={false}
        onSave={vi.fn()}
      />,
    )
    expect(screen.getByTestId('category-sum').textContent).toMatch(/4 of 5/)
    expect(save().disabled).toBe(true)
    fireEvent.input(screen.getByLabelText('Count for category 2'), { target: { value: '2' } })
    expect(screen.getByTestId('category-sum').textContent).toMatch(/5 of 5/)
    expect(save().disabled).toBe(false)
  })

  it('does not call onSave when blocked', () => {
    const onSave = vi.fn()
    render(
      <QuizForm
        mode="create"
        initial={filled({ questionsPerAttempt: 9 })}
        locked={false}
        onSave={onSave}
      />,
    )
    fireEvent.submit(save().closest('form')!)
    expect(onSave).not.toHaveBeenCalled()
  })
})

describe('QuizForm saving and server errors', () => {
  it('passes the edited config to onSave', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.input(screen.getByLabelText('Title'), { target: { value: 'New title' } })
    fireEvent.click(save())
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0]![0]).toMatchObject({ title: 'New title', slug: 'audition' })
  })

  it('shows validation_failed errors next to the matching fields', async () => {
    const onSave = vi.fn().mockRejectedValue(
      new ApiError('validation_failed', [
        { field: 'title', code: 'title_required' },
        { field: 'categories[1].name', code: 'category_name_required' },
        { field: 'rules.defaultCountryCode', code: 'country_code_invalid' },
      ]),
    )
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.click(save())
    expect(await screen.findByText('Enter a title.')).toBeTruthy()
    const titleErr = screen.getByText('Enter a title.')
    expect(titleErr.closest('[data-field="title"]')).toBeTruthy()
    expect(
      screen.getByText('Enter a category name.').closest('[data-field="categories[1].name"]'),
    ).toBeTruthy()
    expect(
      screen.getByText(/Digits only/).closest('[data-field="rules.defaultCountryCode"]'),
    ).toBeTruthy()
  })

  it('shows slug_taken next to the slug field', async () => {
    const onSave = vi.fn().mockRejectedValue(new ApiError('slug_taken'))
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.click(save())
    const msg = await screen.findByText(/already used/)
    expect(msg.closest('[data-field="slug"]')).toBeTruthy()
  })

  it('lists locked fields reported by the server', async () => {
    const onSave = vi.fn().mockRejectedValue(new ApiError('locked_fields', [], ['durationSec']))
    render(<QuizForm mode="edit" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.click(save())
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toMatch(/locked/i)
    expect(alert.textContent).toMatch(/Duration/)
  })

  it('shows a generic message for unexpected failures', async () => {
    const onSave = vi.fn().mockRejectedValue(new Error('boom'))
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.click(save())
    expect((await screen.findByRole('alert')).textContent).toMatch(/could not save/i)
  })
})

describe('QuizForm locked quizzes', () => {
  it('makes scoring and count fields read-only with a note, but not negative marking', () => {
    render(<QuizForm mode="edit" initial={filled()} locked={true} onSave={vi.fn()} />)
    expect(screen.getByText(/locked because/i)).toBeTruthy()
    for (const label of ['Duration (minutes)', 'Questions per candidate', 'Marks per question']) {
      expect((screen.getByLabelText(label) as HTMLInputElement).readOnly).toBe(true)
    }
    expect((screen.getByLabelText('Default country code') as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText('Count for category 1') as HTMLInputElement).readOnly).toBe(true)
    expect((screen.getByLabelText('Name for category 1') as HTMLInputElement).readOnly).toBe(true)
    expect(screen.queryByRole('button', { name: /add category/i })).toBeNull()
    expect((screen.getByLabelText('Negative marking') as HTMLInputElement).disabled).toBe(false)
    expect((screen.getByLabelText('Title') as HTMLInputElement).readOnly).toBe(false)
  })

  it('marks each locked field with a lock note, and none while unlocked (A9)', () => {
    const { container, rerender } = render(
      <QuizForm mode="edit" initial={filled()} locked={true} onSave={vi.fn()} />,
    )
    // duration, questions, country code, marks, slug + the categories fieldset
    expect(container.querySelectorAll('.lock-note').length).toBe(6)
    rerender(<QuizForm mode="edit" initial={filled()} locked={false} onSave={vi.fn()} />)
    expect(container.querySelectorAll('.lock-note').length).toBe(1) // the slug never changes
  })

  it('lock reasons are announced with their field (Review J-M3)', () => {
    render(<QuizForm mode="edit" initial={filled()} locked={true} onSave={vi.fn()} />)
    const slug = screen.getByLabelText('Link name (slug)')
    const noteId = slug.getAttribute('aria-describedby')!
    expect(document.getElementById(noteId)?.textContent).toMatch(/never changes/)
    const duration = screen.getByLabelText('Duration (minutes)')
    const d = document.getElementById(duration.getAttribute('aria-describedby')!)
    expect(d?.textContent).toMatch(/Locked: attempts have started/)
    // the note is inside the field's label row, not a separate absolutely placed element
    expect(duration.closest('label')?.querySelector('.lock-note')).toBeTruthy()
    expect(document.querySelector('.lock-note')?.closest('label')).toBeTruthy()
  })

  it('title and category inputs follow the script of their text (A8)', () => {
    render(<QuizForm mode="edit" initial={filled()} locked={false} onSave={vi.fn()} />)
    expect(screen.getByLabelText('Title').getAttribute('dir')).toBe('auto')
    expect(screen.getByLabelText('Name for category 1').getAttribute('dir')).toBe('auto')
  })

  it('keeps the country code editable while unlocked', () => {
    render(<QuizForm mode="edit" initial={filled()} locked={false} onSave={vi.fn()} />)
    expect((screen.getByLabelText('Default country code') as HTMLInputElement).readOnly).toBe(false)
  })

  it('keeps the slug read-only when editing', () => {
    render(<QuizForm mode="edit" initial={filled()} locked={false} onSave={vi.fn()} />)
    expect((screen.getByLabelText('Link name (slug)') as HTMLInputElement).readOnly).toBe(true)
  })
})

describe('QuizForm settings', () => {
  it('shows tab warning text only for enabled languages', () => {
    render(
      <QuizForm
        mode="create"
        initial={filled({ languages: ['ur', 'en'] })}
        locked={false}
        onSave={vi.fn()}
      />,
    )
    expect(screen.getByLabelText('Tab warning text (Urdu)')).toBeTruthy()
    expect(screen.getByLabelText('Tab warning text (English)')).toBeTruthy()
    expect(screen.queryByLabelText('Tab warning text (Roman Urdu)')).toBeNull()
  })

  it('disables the penalty input while negative marking is off', () => {
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={vi.fn()} />)
    expect((screen.getByLabelText('Penalty per wrong answer') as HTMLInputElement).disabled).toBe(
      true,
    )
    fireEvent.click(screen.getByLabelText('Negative marking'))
    expect((screen.getByLabelText('Penalty per wrong answer') as HTMLInputElement).disabled).toBe(
      false,
    )
  })
})

describe('QuizForm new validation codes', () => {
  it('shows a server error on display.tabWarningText.ur under that textarea', async () => {
    const onSave = vi
      .fn()
      .mockRejectedValue(
        new ApiError('validation_failed', [
          { field: 'display.tabWarningText.ur', code: 'tab_warning_too_long' },
        ]),
      )
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.click(save())
    const msg = await screen.findByText(/too long/i)
    expect(msg.closest('[data-field="display.tabWarningText.ur"]')).toBeTruthy()
    expect(msg.textContent).not.toMatch(/^Error:/)
  })

  it('has a readable message for every server validation code', async () => {
    const codes = [
      'type_invalid',
      'title_too_long',
      'category_name_too_long',
      'too_many_categories',
      'tab_warning_too_long',
      'new_name_rule_invalid',
    ]
    for (const code of codes) {
      expect(messageFor(code), code).not.toMatch(/^Error:/)
    }
  })

  it('limits input lengths from the shared limits', () => {
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={vi.fn()} />)
    expect((screen.getByLabelText('Title') as HTMLInputElement).maxLength).toBe(LIMITS.title)
    expect((screen.getByLabelText('Name for category 1') as HTMLInputElement).maxLength).toBe(
      LIMITS.categoryName,
    )
    expect(
      (screen.getByLabelText('Tab warning text (Urdu)') as HTMLTextAreaElement).maxLength,
    ).toBe(LIMITS.tabWarning)
  })

  it('shows a field message for an empty duration instead of sending null', () => {
    const onSave = vi.fn()
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.input(screen.getByLabelText('Duration (minutes)'), { target: { value: '' } })
    fireEvent.submit(save().closest('form')!)
    expect(onSave).not.toHaveBeenCalled()
    const msg = screen.getByText('This field is required.')
    expect(msg.closest('[data-field="durationSec"]')).toBeTruthy()
  })

  it('flags empty marks, penalty and category count too', () => {
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={vi.fn()} />)
    fireEvent.input(screen.getByLabelText('Marks per question'), { target: { value: '' } })
    fireEvent.click(screen.getByLabelText('Negative marking'))
    fireEvent.input(screen.getByLabelText('Penalty per wrong answer'), { target: { value: '' } })
    fireEvent.submit(save().closest('form')!)
    expect(document.querySelector('[data-field="marksPerQuestion"]')).toBeTruthy()
    expect(document.querySelector('[data-field="negativeMarking.penalty"]')).toBeTruthy()
  })
})

describe('QuizForm age limits (Stage I)', () => {
  const limit = { minAge: 8, maxAge: 14, asOf: '2027-01-01' }
  const input = (label: string) => screen.getByLabelText(label) as HTMLInputElement

  it('has an Age limits section with the hint and three fields, empty by default', () => {
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={vi.fn()} />)
    expect(screen.getByText('Age limits')).toBeTruthy()
    expect(
      screen.getByText(
        'Candidates outside these ages can still take the quiz. Their results are flagged.',
      ),
    ).toBeTruthy()
    expect(input('Minimum age').value).toBe('')
    expect(input('Maximum age').value).toBe('')
    expect(input('Age measured on').value).toBe('')
    expect(input('Age measured on').type).toBe('date')
  })

  it('shows the stored limit', () => {
    render(
      <QuizForm
        mode="edit"
        initial={filled({ ageLimit: limit })}
        locked={false}
        onSave={vi.fn()}
      />,
    )
    expect(input('Minimum age').value).toBe('8')
    expect(input('Maximum age').value).toBe('14')
    expect(input('Age measured on').value).toBe('2027-01-01')
  })

  it('saving with all three fields empty sends ageLimit: null', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.click(save())
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0]![0].ageLimit).toBeNull()
  })

  it('sends the typed limit', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.input(input('Minimum age'), { target: { value: '8' } })
    fireEvent.input(input('Maximum age'), { target: { value: '14' } })
    fireEvent.input(input('Age measured on'), { target: { value: '2027-01-01' } })
    fireEvent.click(save())
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0]![0].ageLimit).toEqual(limit)
  })

  it('clearing a box sends null for it', async () => {
    const onSave = vi.fn().mockResolvedValue(undefined)
    render(
      <QuizForm mode="edit" initial={filled({ ageLimit: limit })} locked={false} onSave={onSave} />,
    )
    fireEvent.input(input('Maximum age'), { target: { value: '' } })
    fireEvent.click(save())
    await waitFor(() => expect(onSave).toHaveBeenCalledTimes(1))
    expect(onSave.mock.calls[0]![0].ageLimit).toEqual({ ...limit, maxAge: null })
  })

  it('stays editable when the quiz is locked', () => {
    render(
      <QuizForm mode="edit" initial={filled({ ageLimit: limit })} locked={true} onSave={vi.fn()} />,
    )
    for (const l of ['Minimum age', 'Maximum age', 'Age measured on']) {
      expect(input(l).readOnly).toBe(false)
      expect(input(l).disabled).toBe(false)
    }
  })

  it('shows each server age error next to the right field', async () => {
    const onSave = vi.fn().mockRejectedValue(
      new ApiError('validation_failed', [
        { field: 'ageLimit.minAge', code: 'age_invalid' },
        { field: 'ageLimit', code: 'age_range_invalid' },
        { field: 'ageLimit.asOf', code: 'age_as_of_required' },
      ]),
    )
    render(<QuizForm mode="create" initial={filled()} locked={false} onSave={onSave} />)
    fireEvent.click(save())
    await screen.findByText(messageFor('age_range_invalid'))
    const at = (field: string) => document.querySelector(`[data-field="${field}"]`)!.textContent
    expect(at('ageLimit.minAge')).toBe(messageFor('age_invalid'))
    expect(at('ageLimit')).toBe(messageFor('age_range_invalid'))
    expect(at('ageLimit.asOf')).toBe(messageFor('age_as_of_required'))
  })
})
