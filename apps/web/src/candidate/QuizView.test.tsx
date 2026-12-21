import { fireEvent, render, screen, waitFor } from '@testing-library/preact'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../admin/api-error.js'
import { en } from './i18n/en.js'
import { ur } from './i18n/ur.js'
import { createFlow } from './flow.js'
import { QuizView } from './QuizView.js'
import { createAttemptStore } from './store.js'
import type { CandidateApi, QuizPublic } from './types.js'

const info = (over: Partial<QuizPublic> = {}): QuizPublic => ({
  quizId: 'q1',
  title: 'Maths',
  languages: ['en'],
  open: true,
  windowLabel: null,
  durationSec: 600,
  questionsPerAttempt: 2,
  tabWarningText: {},
  ...over,
})
const question = {
  id: 'q0',
  text: 'What is 2+2?',
  options: ['3', '4', '5'],
  image: null,
}
const started = {
  status: 'started' as const,
  attemptId: 'a.1',
  attemptToken: 't',
  deadlineAt: Date.now() + 600_000,
  serverNow: Date.now(),
  questionCount: 2,
  questionIndex: 0,
  question,
}

function mount(quiz: QuizPublic, over: Partial<CandidateApi> = {}) {
  const store = new Map<string, string>()
  const api: CandidateApi = {
    getQuizPublic: vi.fn(async () => quiz),
    startAttempt: vi.fn(async () => started),
    getCurrentQuestion: vi.fn(),
    saveAnswer: vi.fn(),
    submitAttempt: vi.fn(),
    logTabEvent: vi.fn(),
    ...over,
  }
  const flow = createFlow({
    slug: 's',
    api,
    store: createAttemptStore('s', {
      getItem: (k) => store.get(k) ?? null,
      setItem: (k, v) => void store.set(k, v),
      removeItem: (k) => void store.delete(k),
    }),
  })
  const view = render(<QuizView flow={flow} />)
  return { flow, api, root: () => view.container.querySelector('.cq') as HTMLElement }
}

beforeEach(() => document.head.replaceChildren())

describe('QuizView', () => {
  it('closed screen: title and the message in every enabled language, Urdu in its own rtl block', async () => {
    const { root } = mount(info({ open: false, languages: ['ur', 'en'] }))
    await screen.findByText('This quiz is not accepting responses right now.')
    expect(
      screen
        .getByText('یہ امتحان اس وقت جواب موصول نہیں کر رہا۔')
        .closest('[dir]')!
        .getAttribute('dir'),
    ).toBe('rtl')
    expect(root().getAttribute('dir')).toBe('ltr')
    expect(screen.getByText('Maths')).toBeTruthy()
  })

  it('language picker requests the Urdu font; an English-only quiz never does', async () => {
    mount(info({ languages: ['ur', 'en', 'ro'] }))
    await screen.findByText('اردو')
    await waitFor(() => expect(document.getElementById('urdu-font')).not.toBeNull())

    document.head.replaceChildren()
    mount(info({ languages: ['en'] }))
    await screen.findByText('Your details')
    expect(document.getElementById('urdu-font')).toBeNull()
  })

  it('choosing Urdu switches the page to rtl with lang=ur', async () => {
    const { root } = mount(info({ languages: ['ur', 'en'] }))
    fireEvent.click(await screen.findByText('اردو'))
    await screen.findByText('آپ کی معلومات')
    expect(root().getAttribute('dir')).toBe('rtl')
    expect(root().getAttribute('lang')).toBe('ur')
  })

  it('shows a server field error next to its field, in the chosen language', async () => {
    mount(info(), {
      startAttempt: vi.fn(async () => {
        throw new ApiError('validation_failed', [{ field: 'phone', code: 'phone_invalid' }])
      }),
    })
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    const msg = await screen.findByText('This phone number is not valid.')
    expect(msg.closest('label')!.querySelector('input')!.getAttribute('name')).toBe('phone')
  })

  it('refuses a non-English name in the chosen language, and marks name inputs ltr/en', async () => {
    const startAttempt = vi.fn()
    mount(info({ languages: ['ur'] }), { startAttempt })
    await screen.findByText('آپ کی معلومات')
    const name = document.querySelector('input[name="name"]')!
    const father = document.querySelector('input[name="fatherName"]')!
    for (const el of [name, father]) {
      expect(el.getAttribute('dir')).toBe('ltr')
      expect(el.getAttribute('lang')).toBe('en')
    }
    fireEvent.input(name, { target: { value: 'علی' } })
    fireEvent.input(father, { target: { value: 'Khan' } })
    fireEvent.click(screen.getByText(ur.start))
    await screen.findByText(ur['err.name_not_english'])
    expect(document.querySelectorAll('.cq-err')).toHaveLength(1)
    expect(startAttempt).not.toHaveBeenCalled()
  })

  it('shows the same message for a server name_not_english', async () => {
    mount(info(), {
      startAttempt: vi.fn(async () => {
        throw new ApiError('validation_failed', [
          { field: 'fatherName', code: 'father_name_not_english' },
        ])
      }),
    })
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    const msg = await screen.findByText(en['err.father_name_not_english'])
    expect(msg.closest('label')!.querySelector('input')!.getAttribute('name')).toBe('fatherName')
  })

  it('question screen: options as radios, progress, no Back button, Next enabled without a selection', async () => {
    mount(info())
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    await screen.findByText('What is 2+2?')
    expect(screen.getByText('1 / 2')).toBeTruthy()
    expect(screen.getAllByRole('radio')).toHaveLength(3)
    expect((screen.getByText('Next Question') as HTMLButtonElement).disabled).toBe(false)
    expect(screen.queryByRole('button', { name: /back/i })).toBeNull()
    fireEvent.click(screen.getByText('4'))
    expect(screen.getByText('4').getAttribute('aria-checked')).toBe('true')
  })

  it('quiz bar keeps the full title in a title attribute and tags it by script (docs/ui-audit.md C2, C6)', async () => {
    const long = 'Annual qualifier '.repeat(10).trim()
    const { root } = mount(info({ title: long }))
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    await screen.findByText('What is 2+2?')
    const t = root().querySelector('.cq-top .t') as HTMLElement
    expect(t.getAttribute('title')).toBe(long)
    expect(t.getAttribute('dir')).toBe('ltr')
  })

  it('shows the Reconnecting banner and disables Next while a save retries', async () => {
    const saveAnswer = vi.fn(async () => {
      throw new ApiError('unavailable')
    })
    mount(info(), { saveAnswer })
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    await screen.findByText('What is 2+2?')
    fireEvent.click(screen.getByText('Next Question'))
    await screen.findByText('Reconnecting…')
    await waitFor(() => expect(screen.getByText('Saving your answer…')).toBeTruthy())
    expect((screen.getByText('Saving your answer…') as HTMLButtonElement).disabled).toBe(true)
  })

  it('tab warning uses the quiz text when set, else the built-in one', async () => {
    const { flow } = mount(info({ tabWarningText: { en: 'No peeking!' } }))
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    await screen.findByText('What is 2+2?')
    flow.tabLeave()
    flow.tabBack()
    await screen.findByText('No peeking!')
  })

  it('done screen has a "Register a new candidate on this phone." button that opens a fresh form', async () => {
    mount(info({ questionsPerAttempt: 2 }), {
      saveAnswer: vi.fn(async () => ({ status: 'last_answered' as const })),
      submitAttempt: vi.fn(async () => ({ status: 'submitted' as const })),
    })
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    await screen.findByText('What is 2+2?')
    fireEvent.click(screen.getByText('Next Question'))
    fireEvent.click(await screen.findByText('Submit'))
    fireEvent.click(await screen.findByText('Register a new candidate on this phone.'))
    await screen.findByText('Your details')
  })

  it('attempt_voided shows the cancelled message', async () => {
    mount(info(), {
      startAttempt: vi.fn(async () => {
        throw new ApiError('attempt_voided')
      }),
    })
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    await screen.findByText(/cancelled this attempt, so it does not count/)
  })

  it.each([
    ['already_attempted', 'Try again'],
    ['quiz_closed', 'Try again'],
    ['pending_rejected', 'Check again'],
    ['attempt_voided', 'Check again'],
  ])('the %s error screen offers %s', async (code, label) => {
    mount(info(), {
      startAttempt: vi.fn(async () => {
        throw new ApiError(code)
      }),
    })
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    await screen.findByText('Cannot continue')
    fireEvent.click(screen.getByText(label))
    await screen.findByText('Your details')
  })

  it('Submit screen shows the countdown', async () => {
    mount(info({ questionsPerAttempt: 2 }), {
      saveAnswer: vi.fn(async () => ({ status: 'last_answered' as const })),
    })
    await screen.findByText('Your details')
    fireEvent.click(screen.getByText('Start quiz'))
    await screen.findByText('What is 2+2?')
    fireEvent.click(screen.getByText('Next Question'))
    await screen.findByText('You have answered all the questions')
    expect(screen.getByText(/Time left/)).toBeTruthy()
  })

  it('holds a screen wake lock on the question screen and releases it when done', async () => {
    const release = vi.fn(async () => {})
    const request = vi.fn(async () => ({ released: false, release }))
    Object.defineProperty(navigator, 'wakeLock', { value: { request }, configurable: true })
    try {
      mount(info({ questionsPerAttempt: 2 }), {
        saveAnswer: vi.fn(async () => ({ status: 'last_answered' as const })),
        submitAttempt: vi.fn(async () => ({ status: 'submitted' as const })),
      })
      await screen.findByText('Your details')
      expect(request).not.toHaveBeenCalled()
      fireEvent.click(screen.getByText('Start quiz'))
      await screen.findByText('What is 2+2?')
      await waitFor(() => expect(request).toHaveBeenCalledWith('screen'))
      fireEvent.click(screen.getByText('Next Question'))
      fireEvent.click(await screen.findByText('Submit'))
      await screen.findByText('Submitted')
      await waitFor(() => expect(release).toHaveBeenCalled())
      expect(request).toHaveBeenCalledTimes(1) // held across question -> Submit
    } finally {
      delete (navigator as unknown as Record<string, unknown>).wakeLock
    }
  })

  describe('date of birth and submission ID (Stage I)', () => {
    const choose = (name: string, value: string) =>
      fireEvent.change(document.querySelector(`select[name="${name}"]`)!, { target: { value } })

    it('shows Day, Month and Year selects: 1-31, month names, 101 years newest first', async () => {
      mount(info())
      await screen.findByText('Your details')
      const day = document.querySelector('select[name="dobDay"]') as HTMLSelectElement
      const month = document.querySelector('select[name="dobMonth"]') as HTMLSelectElement
      const year = document.querySelector('select[name="dobYear"]') as HTMLSelectElement
      expect(screen.getByText('Date of birth')).toBeTruthy()
      expect(day.options).toHaveLength(32) // placeholder + 31
      expect(day.options[31]!.textContent).toBe('31')
      expect(
        Array.from(month.options)
          .slice(1, 3)
          .map((o) => o.textContent),
      ).toEqual(['January', 'February'])
      expect(year.options).toHaveLength(102)
      expect(Number(year.options[1]!.value)).toBeGreaterThan(Number(year.options[2]!.value))
      expect(Number(year.options[1]!.value)).toBe(new Date().getFullYear())
    })

    it('month names follow the chosen language and the form is rtl in Urdu', async () => {
      const { root } = mount(info({ languages: ['ur'] }))
      await screen.findByText(ur['identity.title'])
      const month = document.querySelector('select[name="dobMonth"]') as HTMLSelectElement
      expect(month.options[1]!.textContent).toBe(ur['month.1'])
      expect(screen.getByText(ur['field.dob'])).toBeTruthy()
      expect(root().getAttribute('dir')).toBe('rtl')
    })

    it('sends dob as YYYY-MM-DD', async () => {
      const startAttempt = vi.fn(async () => started)
      mount(info(), { startAttempt })
      await screen.findByText('Your details')
      choose('dobDay', '6')
      choose('dobMonth', '5')
      choose('dobYear', '2012')
      fireEvent.click(screen.getByText('Start quiz'))
      await screen.findByText('What is 2+2?')
      expect(startAttempt).toHaveBeenCalledWith(expect.objectContaining({ dob: '2012-05-06' }))
    })

    it('catches 31 April on the client, with the message next to the date', async () => {
      const startAttempt = vi.fn()
      mount(info(), { startAttempt })
      await screen.findByText('Your details')
      choose('dobDay', '31')
      choose('dobMonth', '4')
      choose('dobYear', '2012')
      fireEvent.click(screen.getByText('Start quiz'))
      await screen.findByText(en['err.dob_invalid'])
      expect(startAttempt).not.toHaveBeenCalled()
    })

    it('shows a server dob_required message', async () => {
      mount(info(), {
        startAttempt: vi.fn(async () => {
          throw new ApiError('validation_failed', [{ field: 'dob', code: 'dob_required' }])
        }),
      })
      await screen.findByText('Your details')
      fireEvent.click(screen.getByText('Start quiz'))
      await screen.findByText(en['err.dob_required'])
    })

    it('never mentions age limits', async () => {
      mount(info())
      await screen.findByText('Your details')
      expect(document.body.textContent).not.toMatch(/age limit|too young|too old/i)
    })

    it('the done screen shows the submission ID large, left to right, with its label', async () => {
      mount(info({ questionsPerAttempt: 2 }), {
        startAttempt: vi.fn(async () => ({ ...started, submissionId: 'ABCD-2345' })),
        saveAnswer: vi.fn(async () => ({ status: 'last_answered' as const })),
        submitAttempt: vi.fn(async () => ({
          status: 'submitted' as const,
          submissionId: 'ABCD-2345',
        })),
      })
      await screen.findByText('Your details')
      fireEvent.click(screen.getByText('Start quiz'))
      await screen.findByText('What is 2+2?')
      fireEvent.click(screen.getByText('Next Question'))
      fireEvent.click(await screen.findByText('Submit'))
      const id = (await screen.findByText('ABCD-', { exact: false })).closest(
        '.cq-sid-code',
      ) as HTMLElement
      expect(id.getAttribute('dir')).toBe('ltr')
      // two nowrap halves, hyphen kept at the end of the first, so it can only break there
      const parts = Array.from(id.querySelectorAll('.cq-sid-part'))
      expect(parts.map((p) => p.textContent)).toEqual(['ABCD-', '2345'])
      expect(screen.getByText(en['done.submissionId'])).toBeTruthy()
      expect(screen.getByText(en['done.keepId'])).toBeTruthy()
      // read as plain text, not an image: no role and no aria-label; the visible text is the full ID
      expect(id.hasAttribute('role')).toBe(false)
      expect(id.hasAttribute('aria-label')).toBe(false)
      expect(id.textContent).toBe('ABCD-2345')
      const group = id.closest('[role="group"]')!
      expect(document.getElementById(group.getAttribute('aria-labelledby')!)?.textContent).toBe(
        en['done.submissionId'],
      )
    })

    it('without an ID the label and the ID are not shown', async () => {
      mount(info({ questionsPerAttempt: 2 }), {
        saveAnswer: vi.fn(async () => ({ status: 'last_answered' as const })),
        submitAttempt: vi.fn(async () => ({ status: 'submitted' as const, submissionId: null })),
      })
      await screen.findByText('Your details')
      fireEvent.click(screen.getByText('Start quiz'))
      await screen.findByText('What is 2+2?')
      fireEvent.click(screen.getByText('Next Question'))
      fireEvent.click(await screen.findByText('Submit'))
      await screen.findByText('Submitted')
      expect(screen.queryByText(en['done.submissionId'])).toBeNull()
    })
  })
})
