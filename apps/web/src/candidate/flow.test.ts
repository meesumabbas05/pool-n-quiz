import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../admin/api-error.js'
import { createServerClock, type ServerClock } from './clock.js'
import { createFlow, type Flow } from './flow.js'
import { createAttemptStore } from './store.js'
import type { CandidateApi, Credentials, Progress, QuizPublic } from './types.js'

const NOW = 1_700_000_000_000
const info = (over: Partial<QuizPublic> = {}): QuizPublic => ({
  quizId: 'q1',
  title: 'Maths',
  languages: ['en'],
  open: true,
  windowLabel: null,
  durationSec: 600,
  questionsPerAttempt: 3,
  tabWarningText: {},
  ...over,
})
const q = (i: number) => ({
  id: `q${i}`,
  text: `Question ${i}`,
  options: ['a', 'b', 'c'],
  image: null,
})
const progress = (index: number, over: Partial<Progress> = {}): Progress => ({
  deadlineAt: NOW + 600_000,
  serverNow: NOW,
  questionCount: 3,
  questionIndex: index,
  question: index < 3 ? q(index) : null,
  ...over,
})
const creds: Credentials = { attemptId: 'a.1', attemptToken: 'tok' }
const err = (code: string, errors: { field: string; code: string }[] = []) =>
  new ApiError(code, errors)

function memoryStorage() {
  const m = new Map<string, string>()
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}

function setup(over: Partial<CandidateApi> = {}, quiz: QuizPublic = info()) {
  const storage = memoryStorage()
  const api: CandidateApi = {
    getQuizPublic: vi.fn(async () => quiz),
    startAttempt: vi.fn(async () => ({ status: 'started' as const, ...creds, ...progress(0) })),
    getCurrentQuestion: vi.fn(async () => ({ status: 'in_progress' as const, ...progress(1) })),
    saveAnswer: vi.fn(async (r) => ({
      status: 'in_progress' as const,
      questionIndex: r.questionIndex + 1,
      question: q(r.questionIndex + 1),
      deadlineAt: NOW + 600_000,
      serverNow: NOW,
      questionCount: 3,
    })),
    submitAttempt: vi.fn(async () => ({ status: 'submitted' as const })),
    logTabEvent: vi.fn(async () => ({ tabSwitchCount: 1, autoSubmitted: false })),
    ...over,
  }
  const flow = createFlow({
    slug: 'maths',
    api,
    store: createAttemptStore('maths', storage),
    random: () => 0,
  })
  return { flow, api, storage }
}

const DOB = { dobDay: '6', dobMonth: '5', dobYear: '2012' }
const fill = (flow: Flow) =>
  flow.setIdentity({ name: 'Ali', fatherName: 'Ahmed', phone: '0300 1234567', ...DOB })
const flush = () => vi.advanceTimersByTimeAsync(0)

/** Starts a one-language quiz and answers nothing yet: the question screen at index 0. */
async function atQuestion(over: Partial<CandidateApi> = {}) {
  const s = setup(over)
  await s.flow.init()
  fill(s.flow)
  await s.flow.submitIdentity()
  expect(s.flow.state().screen).toBe('question')
  return s
}

beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(NOW)
})
afterEach(() => vi.useRealTimers())

describe('opening the page (E2 1–3)', () => {
  it('unknown slug → not found', async () => {
    const { flow } = setup({
      getQuizPublic: vi.fn(async () => {
        throw err('quiz_not_found')
      }),
    })
    await flow.init()
    expect(flow.state().screen).toBe('not_found')
  })

  it('closed quiz → closed screen with the info', async () => {
    const { flow } = setup({}, info({ open: false, languages: ['ur', 'en'] }))
    await flow.init()
    expect(flow.state().screen).toBe('closed')
    expect(flow.state().info?.languages).toEqual(['ur', 'en'])
  })

  it('a network failure → error screen that retry() recovers from', async () => {
    let fail = true
    const { flow } = setup({
      getQuizPublic: vi.fn(async () => {
        if (fail) throw err('unavailable')
        return info()
      }),
    })
    await flow.init()
    expect(flow.state()).toMatchObject({ screen: 'error', errorCode: 'network' })
    fail = false
    await flow.retry()
    expect(flow.state().screen).toBe('identity')
  })

  it('one language skips the picker; several show it', async () => {
    const one = setup()
    await one.flow.init()
    expect(one.flow.state()).toMatchObject({ screen: 'identity', lang: 'en' })

    const many = setup({}, info({ languages: ['ur', 'en', 'ro'] }))
    await many.flow.init()
    expect(many.flow.state().screen).toBe('language')
    many.flow.chooseLanguage('ur')
    expect(many.flow.state()).toMatchObject({ screen: 'identity', lang: 'ur' })
    expect(many.storage.m.get('quiz-lang:maths')).toBe('ur')
  })
})

describe('identity and starting (E2 3, 7)', () => {
  it('sends the identity and language, stores the attempt, shows question 1', async () => {
    const { flow, api, storage } = setup()
    await flow.init()
    flow.setIdentity({
      name: ' Ali ',
      fatherName: 'Ahmed',
      phone: '0300',
      email: '',
      ...DOB,
    })
    await flow.submitIdentity()
    expect(api.startAttempt).toHaveBeenCalledWith({
      slug: 'maths',
      language: 'en',
      name: 'Ali',
      fatherName: 'Ahmed',
      phone: '0300',
      dob: '2012-05-06',
    })
    expect(JSON.parse(storage.m.get('quiz-attempt:maths')!)).toEqual(creds)
    expect(flow.state()).toMatchObject({
      screen: 'question',
      question: { index: 0, count: 3, deadlineAt: NOW + 600_000 },
    })
    expect(flow.state().question!.view.text).toBe('Question 0')
  })

  it('sends optional fields only when filled', async () => {
    const { flow, api } = setup()
    await flow.init()
    flow.setIdentity({
      name: 'Ali',
      fatherName: 'Ahmed',
      phone: '1',
      backupPhone: '2',
      email: 'a@b.co',
      ...DOB,
    })
    await flow.submitIdentity()
    expect(vi.mocked(api.startAttempt).mock.calls[0]![0]).toMatchObject({
      backupPhone: '2',
      email: 'a@b.co',
    })
  })

  it('validation_failed puts each code next to its field and stays on the form', async () => {
    const { flow } = setup({
      startAttempt: vi.fn(async () => {
        throw err('validation_failed', [
          { field: 'name', code: 'name_required' },
          { field: 'phone', code: 'phone_invalid' },
        ])
      }),
    })
    await flow.init()
    await flow.submitIdentity()
    expect(flow.state()).toMatchObject({
      screen: 'identity',
      starting: false,
      fieldErrors: { name: 'name_required', phone: 'phone_invalid' },
    })
    flow.setIdentity({ name: 'x' })
    expect(flow.state().fieldErrors.name).toBeUndefined() // editing a field clears its error
    expect(flow.state().fieldErrors.phone).toBe('phone_invalid')
  })

  it('non-English names are refused before startAttempt, per field, and empty ones go to the server', async () => {
    const { flow, api } = setup()
    await flow.init()
    flow.setIdentity({ name: 'علی', fatherName: 'Ahmed2', phone: '0300 1234567', ...DOB })
    await flow.submitIdentity()
    expect(api.startAttempt).not.toHaveBeenCalled()
    expect(flow.state()).toMatchObject({
      screen: 'identity',
      starting: false,
      fieldErrors: { name: 'name_not_english', fatherName: 'father_name_not_english' },
    })
    flow.setIdentity({ name: 'Ali' })
    expect(flow.state().fieldErrors.name).toBeUndefined()
    flow.setIdentity({ fatherName: 'Ahmed' })
    await flow.submitIdentity()
    expect(api.startAttempt).toHaveBeenCalledTimes(1)
    // empty names are left to the server (name_required)
    const e = setup()
    await e.flow.init()
    await e.flow.submitIdentity()
    expect(e.api.startAttempt).toHaveBeenCalledTimes(1)
  })

  it.each([
    'quiz_closed',
    'already_attempted',
    'attempt_in_progress_elsewhere',
    'pending_approval',
    'pending_rejected',
    'attempt_voided',
    'bank_too_small',
  ])('%s → its own error screen', async (code) => {
    const { flow } = setup({
      startAttempt: vi.fn(async () => {
        throw err(code)
      }),
    })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state()).toMatchObject({ screen: 'error', errorCode: code })
  })

  it.each(['deadline_passed', 'attempt_finished'])('%s → done screen', async (code) => {
    const { flow } = setup({
      startAttempt: vi.fn(async () => {
        throw err(code)
      }),
    })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state().screen).toBe('done')
  })

  it('a pending attempt shows the pending screen; "check again" resumes with the token', async () => {
    const startAttempt = vi
      .fn()
      .mockResolvedValueOnce({ status: 'pending', ...creds })
      .mockResolvedValueOnce({ status: 'pending', ...creds })
      .mockResolvedValueOnce({ status: 'started', ...creds, ...progress(0) })
    const { flow, storage } = setup({ startAttempt })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state().screen).toBe('pending')
    expect(storage.m.has('quiz-attempt:maths')).toBe(true)

    await flow.checkPending()
    expect(flow.state().screen).toBe('pending')
    expect(startAttempt.mock.calls[1]![0]).toMatchObject({
      slug: 'maths',
      language: 'en',
      name: 'Ali',
      fatherName: 'Ahmed',
      phone: '0300 1234567',
      attemptId: 'a.1',
      attemptToken: 'tok',
    })
    await flow.checkPending()
    expect(flow.state().screen).toBe('question')
  })

  it('every question already answered (question null, index = count) → submit screen', async () => {
    const { flow } = setup({
      startAttempt: vi.fn(async () => ({ status: 'resumed' as const, ...creds, ...progress(3) })),
    })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state().screen).toBe('submit')
  })
})

describe('rate_limited on start (E2 7)', () => {
  it('shows "busy", retries after a random 3–8 s up to 5 times, then offers Retry', async () => {
    const startAttempt = vi.fn(async () => {
      throw err('rate_limited')
    })
    const { flow } = setup({ startAttempt })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state()).toMatchObject({ screen: 'busy', busyExhausted: false })
    expect(startAttempt).toHaveBeenCalledTimes(1)

    for (let i = 2; i <= 6; i++) {
      await vi.advanceTimersByTimeAsync(2999)
      expect(startAttempt).toHaveBeenCalledTimes(i - 1) // random() = 0 → 3 s exactly
      await vi.advanceTimersByTimeAsync(1)
      expect(startAttempt).toHaveBeenCalledTimes(i)
    }
    expect(flow.state()).toMatchObject({ screen: 'busy', busyExhausted: true })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(startAttempt).toHaveBeenCalledTimes(6) // no more automatic tries

    await flow.submitIdentity() // the Retry button
    expect(startAttempt).toHaveBeenCalledTimes(7)
    expect(flow.state()).toMatchObject({ screen: 'busy', busyExhausted: false })
  })

  it('treats the server code busy (start contention, G7) like rate_limited', async () => {
    const startAttempt = vi
      .fn()
      .mockRejectedValueOnce(err('busy'))
      .mockResolvedValueOnce({ status: 'started', ...creds, ...progress(0) })
    const { flow } = setup({ startAttempt })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state()).toMatchObject({ screen: 'busy', busyExhausted: false })
    await vi.advanceTimersByTimeAsync(3000)
    expect(startAttempt).toHaveBeenCalledTimes(2)
    expect(flow.state().screen).toBe('question')
  })

  it('goes on to the question when a retry gets through', async () => {
    const startAttempt = vi
      .fn()
      .mockRejectedValueOnce(err('rate_limited'))
      .mockResolvedValueOnce({ status: 'started', ...creds, ...progress(0) })
    const { flow } = setup({ startAttempt })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    await vi.advanceTimersByTimeAsync(3000)
    expect(flow.state().screen).toBe('question')
  })
})

describe('answering (E2 5, E4)', () => {
  it('Next sends the selection, shows the next question and clears the selection', async () => {
    const { flow, api } = await atQuestion()
    flow.select(2)
    expect(flow.state().selected).toBe(2)
    await flow.next()
    expect(api.saveAnswer).toHaveBeenCalledWith({ ...creds, questionIndex: 0, selectedIndex: 2 })
    expect(flow.state().question).toMatchObject({ index: 1, count: 3 })
    expect(flow.state().selected).toBeNull()
    expect(flow.state().saving).toBe(false)
  })

  it('a candidate may skip: Next without a selection sends null', async () => {
    const { flow, api } = await atQuestion()
    await flow.next()
    expect(api.saveAnswer).toHaveBeenCalledWith({ ...creds, questionIndex: 0, selectedIndex: null })
  })

  it('ignores a second Next while one is in flight', async () => {
    let release!: () => void
    const saveAnswer = vi.fn(
      () =>
        new Promise<never>((_res, rej) => {
          release = () => rej(err('attempt_finished'))
        }),
    )
    const { flow } = await atQuestion({ saveAnswer })
    const first = flow.next()
    void flow.next()
    expect(saveAnswer).toHaveBeenCalledTimes(1)
    release()
    await first
  })

  it('last_answered → submit screen', async () => {
    const { flow } = await atQuestion({
      saveAnswer: vi.fn(async () => ({ status: 'last_answered' as const })),
    })
    await flow.next()
    expect(flow.state().screen).toBe('submit')
  })

  it('Submit calls submitAttempt and shows done; the stored attempt stays for a reload', async () => {
    const { flow, api, storage } = await atQuestion({
      saveAnswer: vi.fn(async () => ({ status: 'last_answered' as const })),
    })
    await flow.next()
    await flow.submit()
    expect(api.submitAttempt).toHaveBeenCalledWith(creds)
    expect(flow.state().screen).toBe('done')
    expect(storage.m.has('quiz-attempt:maths')).toBe(true)
  })

  it('a failed save retries with the same payload at 0.5, 1, 2, then every 3 s, with a banner', async () => {
    const saveAnswer = vi.fn()
    saveAnswer.mockRejectedValue(err('unavailable'))
    const { flow } = await atQuestion({ saveAnswer })
    flow.select(1)
    const pending = flow.next()
    await flush()
    expect(flow.state()).toMatchObject({ reconnecting: true, saving: true, selected: 1 })
    expect(saveAnswer).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(500)
    expect(saveAnswer).toHaveBeenCalledTimes(2)
    await vi.advanceTimersByTimeAsync(1000)
    expect(saveAnswer).toHaveBeenCalledTimes(3)
    await vi.advanceTimersByTimeAsync(2000)
    expect(saveAnswer).toHaveBeenCalledTimes(4)
    await vi.advanceTimersByTimeAsync(3000)
    expect(saveAnswer).toHaveBeenCalledTimes(5)
    await vi.advanceTimersByTimeAsync(3000)
    expect(saveAnswer).toHaveBeenCalledTimes(6)
    for (const call of saveAnswer.mock.calls) {
      expect(call[0]).toEqual({ ...creds, questionIndex: 0, selectedIndex: 1 })
    }
    // the connection returns
    saveAnswer.mockResolvedValue({
      status: 'in_progress',
      questionIndex: 1,
      question: q(1),
      deadlineAt: NOW + 600_000,
      serverNow: NOW,
      questionCount: 3,
    })
    await vi.advanceTimersByTimeAsync(3000)
    await pending
    expect(flow.state()).toMatchObject({
      reconnecting: false,
      saving: false,
      question: { index: 1 },
    })
  })

  it('a non-retryable error stops the retries and re-enables Next', async () => {
    const saveAnswer = vi.fn(async () => {
      throw err('selected_invalid')
    })
    const { flow } = await atQuestion({ saveAnswer })
    await flow.next()
    expect(flow.state()).toMatchObject({
      saving: false,
      reconnecting: false,
      saveError: 'selected_invalid',
    })
    await vi.advanceTimersByTimeAsync(10_000)
    expect(saveAnswer).toHaveBeenCalledTimes(1)
  })

  it('deadline_passed / attempt_finished from a save → done', async () => {
    const { flow } = await atQuestion({
      saveAnswer: vi.fn(async () => {
        throw err('deadline_passed')
      }),
    })
    await flow.next()
    expect(flow.state().screen).toBe('done')
  })

  it('not_current_question resyncs from getCurrentQuestion', async () => {
    const { flow, api } = await atQuestion({
      saveAnswer: vi.fn(async () => {
        throw err('not_current_question')
      }),
      getCurrentQuestion: vi.fn(async () => ({ status: 'in_progress' as const, ...progress(2) })),
    })
    await flow.next()
    expect(api.getCurrentQuestion).toHaveBeenCalledWith(creds)
    expect(flow.state()).toMatchObject({ screen: 'question', question: { index: 2 } })
  })
})

describe('server timer (FR-30)', () => {
  it('submits by itself when the countdown reaches zero, using the server clock', async () => {
    // phone clock is 100 s behind the server: the deadline is only 500 s away on the phone
    const startAttempt = vi.fn(async () => ({
      status: 'started' as const,
      ...creds,
      ...progress(0, { serverNow: NOW + 100_000 }),
    }))
    const { flow, api } = setup({ startAttempt })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    await vi.advanceTimersByTimeAsync(499_999)
    expect(api.submitAttempt).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(api.submitAttempt).toHaveBeenCalledWith(creds)
    expect(flow.state().screen).toBe('done')
  })

  it('a save still retrying at the deadline keeps going until deadline + 7 s, then submits once', async () => {
    const saveAnswer = vi.fn(async () => {
      throw err('unavailable')
    })
    const { flow, api } = await atQuestion({ saveAnswer })
    void flow.next()
    await vi.advanceTimersByTimeAsync(600_000)
    expect(flow.state()).toMatchObject({ submitting: true, screen: 'question' })
    expect(api.submitAttempt).not.toHaveBeenCalled()
    const calls = saveAnswer.mock.calls.length
    await vi.advanceTimersByTimeAsync(5_000)
    expect(saveAnswer.mock.calls.length).toBeGreaterThan(calls) // still retrying in the grace
    await vi.advanceTimersByTimeAsync(1_999)
    expect(api.submitAttempt).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(api.submitAttempt).toHaveBeenCalledTimes(1)
    expect(flow.state().screen).toBe('done')
    const after = saveAnswer.mock.calls.length
    await vi.advanceTimersByTimeAsync(30_000)
    expect(saveAnswer).toHaveBeenCalledTimes(after)
  })

  it('a retrying save that gets through inside the grace is accepted before submitAttempt', async () => {
    const order: string[] = []
    let fails = 0
    const saveAnswer = vi.fn(async (r: { questionIndex: number }) => {
      if (Date.now() < NOW + 600_000 + 3_000) {
        fails++
        throw err('unavailable')
      }
      order.push('save')
      return {
        status: 'in_progress' as const,
        questionIndex: r.questionIndex + 1,
        question: q(r.questionIndex + 1),
        deadlineAt: NOW + 600_000,
        serverNow: NOW,
        questionCount: 3,
      }
    })
    const submitAttempt = vi.fn(async () => {
      order.push('submit')
      return { status: 'submitted' as const }
    })
    const { flow } = await atQuestion({ saveAnswer, submitAttempt })
    void flow.next()
    await vi.advanceTimersByTimeAsync(600_000 + 6_000)
    expect(fails).toBeGreaterThan(0)
    expect(order).toEqual(['save', 'submit'])
  })

  it('never submits while a save request is in flight; waits for it to settle', async () => {
    let finishSave!: () => void
    const order: string[] = []
    const saveAnswer = vi.fn(
      (r: { questionIndex: number }) =>
        new Promise<never>((_res, rej) => {
          finishSave = () => {
            order.push('save-settled')
            rej(err('not_current_question'))
          }
          void r
        }),
    )
    const submitAttempt = vi.fn(async () => {
      order.push('submit')
      return { status: 'submitted' as const }
    })
    const getCurrentQuestion = vi.fn(async () => ({
      status: 'in_progress' as const,
      ...progress(1),
    }))
    const { flow } = await atQuestion({ saveAnswer, submitAttempt, getCurrentQuestion })
    void flow.next()
    await vi.advanceTimersByTimeAsync(600_000 + 2_000)
    expect(submitAttempt).not.toHaveBeenCalled()
    finishSave()
    await vi.advanceTimersByTimeAsync(0)
    await vi.advanceTimersByTimeAsync(0)
    expect(order).toEqual(['save-settled', 'submit'])
  })

  it('during a deadline submit the state shows submitting and Next does nothing', async () => {
    const submitAttempt = vi.fn(() => new Promise<never>(() => {}))
    const { flow, api } = await atQuestion({ submitAttempt })
    await vi.advanceTimersByTimeAsync(600_000)
    expect(flow.state()).toMatchObject({ submitting: true })
    await flow.next()
    expect(api.saveAnswer).not.toHaveBeenCalled()
  })

  it('retries a failed submit until it gets through', async () => {
    const submitAttempt = vi
      .fn()
      .mockRejectedValueOnce(err('unavailable'))
      .mockResolvedValueOnce({ status: 'submitted' })
    const { flow } = await atQuestion({
      saveAnswer: vi.fn(async () => ({ status: 'last_answered' as const })),
      submitAttempt,
    })
    await flow.next()
    const p = flow.submit()
    await flush()
    expect(flow.state()).toMatchObject({ submitting: true, reconnecting: true })
    await vi.advanceTimersByTimeAsync(500)
    await p
    expect(flow.state().screen).toBe('done')
  })
})

describe('a leave still open when the attempt ends (E7.9)', () => {
  it('is closed at the deadline and sent before submitAttempt', async () => {
    const order: unknown[] = []
    const logTabEvent = vi.fn(async (r: { leftAt: number; returnedAt: number }) => {
      order.push(['tab', r.leftAt, r.returnedAt])
      return { tabSwitchCount: 1, autoSubmitted: false }
    })
    const submitAttempt = vi.fn(async () => {
      order.push('submit')
      return { status: 'submitted' as const }
    })
    const { flow } = await atQuestion({ logTabEvent, submitAttempt })
    await vi.advanceTimersByTimeAsync(599_999)
    flow.tabLeave()
    await vi.advanceTimersByTimeAsync(1) // the deadline timer fires while the candidate is away
    await vi.advanceTimersByTimeAsync(5)
    expect(order).toEqual([['tab', NOW + 599_999, NOW + 600_000], 'submit'])
    expect(flow.state().screen).toBe('done')
  })
})

describe('deadline re-checks (E7.4)', () => {
  it('submits when the page comes back after the deadline, even though the timer never fired', async () => {
    const { flow, api } = await atQuestion()
    vi.setSystemTime(NOW + 600_000 + 80_000) // asleep: the clock moved, the timer did not
    flow.tabLeave()
    flow.tabBack()
    await flush()
    expect(api.submitAttempt).toHaveBeenCalledTimes(1)
    expect(flow.state().screen).toBe('done')
    await vi.advanceTimersByTimeAsync(700_000) // the stale timer fires later: nothing more is sent
    expect(api.submitAttempt).toHaveBeenCalledTimes(1)
  })

  it('checkDeadline() (the countdown tick) submits at 0 and not before', async () => {
    const { flow, api } = await atQuestion()
    vi.setSystemTime(NOW + 599_999)
    flow.checkDeadline()
    await flush()
    expect(api.submitAttempt).not.toHaveBeenCalled()
    vi.setSystemTime(NOW + 600_000)
    flow.checkDeadline()
    flow.checkDeadline()
    await flush()
    expect(api.submitAttempt).toHaveBeenCalledTimes(1)
    await vi.advanceTimersByTimeAsync(700_000)
    expect(api.submitAttempt).toHaveBeenCalledTimes(1)
  })

  it('timer, tick and focus together still submit exactly once', async () => {
    const { flow, api } = await atQuestion({
      submitAttempt: vi.fn(async () => {
        await new Promise((r) => setTimeout(r, 1000))
        return { status: 'submitted' as const }
      }),
    })
    await vi.advanceTimersByTimeAsync(600_000)
    flow.checkDeadline()
    flow.tabBack()
    await vi.advanceTimersByTimeAsync(2000)
    expect(api.submitAttempt).toHaveBeenCalledTimes(1)
  })

  it('does nothing on the done screen or before an attempt runs', async () => {
    const { flow, api } = setup()
    await flow.init()
    vi.setSystemTime(NOW + 10_000_000)
    flow.checkDeadline()
    flow.tabBack()
    await flush()
    expect(api.submitAttempt).not.toHaveBeenCalled()
  })

  it('a deadline submit waits for queued tab events only until deadline + 8 s', async () => {
    const logTabEvent = vi.fn(async () => {
      throw err('unavailable')
    })
    const { flow, api } = await atQuestion({ logTabEvent })
    flow.tabLeave()
    flow.tabBack()
    await vi.advanceTimersByTimeAsync(600_000 + 7_999)
    expect(api.submitAttempt).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(api.submitAttempt).toHaveBeenCalledTimes(1)
  })
})

describe('resume on load (E3)', () => {
  const stored = (storage: ReturnType<typeof memoryStorage>) =>
    storage.m.set('quiz-attempt:maths', JSON.stringify(creds))

  it('in_progress → the question screen at the server index, even if the quiz is now closed', async () => {
    const s = setup({}, info({ open: false }))
    stored(s.storage)
    await s.flow.init()
    expect(s.api.getCurrentQuestion).toHaveBeenCalledWith(creds)
    expect(s.flow.state()).toMatchObject({ screen: 'question', question: { index: 1 } })
  })

  it('all answered (question null) → submit screen', async () => {
    const s = setup({
      getCurrentQuestion: vi.fn(async () => ({ status: 'in_progress' as const, ...progress(3) })),
    })
    stored(s.storage)
    await s.flow.init()
    expect(s.flow.state().screen).toBe('submit')
  })

  it.each(['submitted', 'timed_out'] as const)('%s → done, storage kept', async (status) => {
    const s = setup({ getCurrentQuestion: vi.fn(async () => ({ status })) })
    stored(s.storage)
    await s.flow.init()
    expect(s.flow.state().screen).toBe('done')
    expect(s.storage.m.has('quiz-attempt:maths')).toBe(true)
  })

  it('void (not a rejected pending one) → storage cleared and the attempt_voided screen (D11.4)', async () => {
    const s = setup({
      getCurrentQuestion: vi.fn(async () => ({ status: 'void' as const, rejectedPending: false })),
    })
    stored(s.storage)
    await s.flow.init()
    expect(s.storage.m.has('quiz-attempt:maths')).toBe(false)
    expect(s.flow.state()).toMatchObject({ screen: 'error', errorCode: 'attempt_voided' })
  })

  it('void with rejectedPending → pending_rejected screen after a reload, storage cleared (E7.1)', async () => {
    const s = setup({
      getCurrentQuestion: vi.fn(async () => ({ status: 'void' as const, rejectedPending: true })),
    })
    stored(s.storage)
    await s.flow.init()
    expect(s.flow.state()).toMatchObject({ screen: 'error', errorCode: 'pending_rejected' })
    expect(s.storage.m.has('quiz-attempt:maths')).toBe(false)
  })

  it('void without rejectedPending is attempt_voided, not pending_rejected, even if it was pending this session', async () => {
    const getCurrentQuestion = vi.fn(async () => ({
      status: 'void' as const,
      rejectedPending: false,
    }))
    const startAttempt = vi.fn(async () => ({ status: 'pending' as const, ...creds }))
    const { flow } = setup({ getCurrentQuestion, startAttempt })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    await flow.checkPending()
    expect(flow.state()).toMatchObject({ screen: 'error', errorCode: 'attempt_voided' })
  })

  it('void shows attempt_voided whatever the quiz setup (no restart offered)', async () => {
    for (const i of [info({ languages: ['en', 'ur'] }), info({ open: false })]) {
      const a = setup(
        {
          getCurrentQuestion: vi.fn(async () => ({
            status: 'void' as const,
            rejectedPending: false,
          })),
        },
        i,
      )
      stored(a.storage)
      await a.flow.init()
      expect(a.flow.state()).toMatchObject({ screen: 'error', errorCode: 'attempt_voided' })
    }
  })

  it('newCandidate() after done clears the attempt and shows a fresh identity form (E7.1)', async () => {
    const { flow, storage } = await atQuestion({
      saveAnswer: vi.fn(async () => ({ status: 'last_answered' as const })),
    })
    await flow.next()
    await flow.submit()
    expect(flow.state().screen).toBe('done')
    flow.newCandidate()
    expect(storage.m.has('quiz-attempt:maths')).toBe(false)
    expect(flow.state()).toMatchObject({
      screen: 'identity',
      identity: { name: '', phone: '' },
      question: null,
    })
  })

  it.each(['pending', 'approved'] as const)(
    '%s → startAttempt with the token and empty identity',
    async (status) => {
      const s = setup({ getCurrentQuestion: vi.fn(async () => ({ status })) })
      s.storage.m.set('quiz-lang:maths', 'en')
      stored(s.storage)
      await s.flow.init()
      expect(s.api.startAttempt).toHaveBeenCalledWith({
        slug: 'maths',
        language: 'en',
        name: '',
        fatherName: '',
        phone: '',
        ...creds,
      })
      expect(s.flow.state().screen).toBe('question')
    },
  )

  it('bad_token clears storage and starts normally', async () => {
    const s = setup({
      getCurrentQuestion: vi.fn(async () => {
        throw err('bad_token')
      }),
    })
    stored(s.storage)
    await s.flow.init()
    expect(s.storage.m.has('quiz-attempt:maths')).toBe(false)
    expect(s.flow.state().screen).toBe('identity')
  })

  it('bad_token on a closed quiz → the closed screen', async () => {
    const s = setup(
      {
        getCurrentQuestion: vi.fn(async () => {
          throw err('bad_token')
        }),
      },
      info({ open: false }),
    )
    stored(s.storage)
    await s.flow.init()
    expect(s.flow.state().screen).toBe('closed')
  })

  it('a network failure while resuming keeps the stored attempt and shows retry', async () => {
    const s = setup({
      getCurrentQuestion: vi.fn(async () => {
        throw err('unavailable')
      }),
    })
    stored(s.storage)
    await s.flow.init()
    expect(s.flow.state()).toMatchObject({ screen: 'error', errorCode: 'network' })
    expect(s.storage.m.has('quiz-attempt:maths')).toBe(true)
  })
})

describe('tab tracking (E5)', () => {
  it('on return, warns and sends logTabEvent with the leave/return times', async () => {
    const { flow, api } = await atQuestion()
    flow.tabLeave()
    vi.setSystemTime(NOW + 7000)
    flow.tabBack()
    expect(flow.state().tabWarning).toBe(true)
    await flush()
    expect(api.logTabEvent).toHaveBeenCalledWith({ ...creds, leftAt: NOW, returnedAt: NOW + 7000 })
    flow.dismissTabWarning()
    expect(flow.state().tabWarning).toBe(false)
  })

  it('counts a blur+hidden / visible+focus burst once', async () => {
    const { flow, api } = await atQuestion()
    flow.tabLeave()
    flow.tabLeave()
    flow.tabBack()
    flow.tabBack()
    await flush()
    expect(api.logTabEvent).toHaveBeenCalledTimes(1)
  })

  it('queues events when the send fails and sends them in order', async () => {
    const seen: number[] = []
    let fail = true
    const logTabEvent = vi.fn(async (r: { leftAt: number }) => {
      seen.push(r.leftAt)
      if (fail) throw err('unavailable')
      return { tabSwitchCount: 1, autoSubmitted: false }
    })
    const { flow } = await atQuestion({ logTabEvent })
    flow.tabLeave()
    vi.setSystemTime(NOW + 1000)
    flow.tabBack()
    vi.setSystemTime(NOW + 2000)
    flow.tabLeave()
    vi.setSystemTime(NOW + 3000)
    flow.tabBack()
    await flush()
    expect(seen).toEqual([NOW])
    fail = false
    await vi.advanceTimersByTimeAsync(500)
    expect(seen).toEqual([NOW, NOW, NOW + 2000])
  })

  it('autoSubmitted → done screen', async () => {
    const { flow } = await atQuestion({
      logTabEvent: vi.fn(async () => ({ tabSwitchCount: 3, autoSubmitted: true })),
    })
    flow.tabLeave()
    flow.tabBack()
    await flush()
    expect(flow.state().screen).toBe('done')
  })

  it('does not track before an attempt is running', async () => {
    const { flow, api } = setup()
    await flow.init()
    flow.tabLeave()
    flow.tabBack()
    await flush()
    expect(api.logTabEvent).not.toHaveBeenCalled()
    expect(flow.state().tabWarning).toBe(false)
  })
})

describe('error screens have a way out (E7.3)', () => {
  it.each([
    'quiz_closed',
    'already_attempted',
    'attempt_in_progress_elsewhere',
    'pending_approval',
    'pending_rejected',
    'attempt_voided',
    'bank_too_small',
  ])('%s → retry() re-runs the load from the start', async (code) => {
    const startAttempt = vi
      .fn()
      .mockRejectedValueOnce(err(code))
      .mockResolvedValueOnce({ status: 'started', ...creds, ...progress(0) })
    const { flow, api } = setup({ startAttempt })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state()).toMatchObject({ screen: 'error', errorCode: code })
    await flow.retry()
    expect(api.getQuizPublic).toHaveBeenCalledTimes(2)
    // the identity typed so far is kept, so the candidate can start again straight away
    expect(flow.state()).toMatchObject({ screen: 'identity', identity: { name: 'Ali' } })
    await flow.submitIdentity()
    expect(flow.state().screen).toBe('question')
  })
})

describe('clock offset from the request midpoint (E7.8)', () => {
  it('syncs with the midpoint of the start request, not the moment the response arrived', async () => {
    const startAttempt = vi.fn(async () => {
      await new Promise((r) => setTimeout(r, 2000))
      return {
        status: 'started' as const,
        ...creds,
        ...progress(0, { serverNow: NOW + 1000 + 50_000 }),
      }
    })
    const { flow } = setup({ startAttempt })
    await flow.init()
    fill(flow)
    const p = flow.submitIdentity()
    await vi.advanceTimersByTimeAsync(2000)
    await p
    expect(flow.clock.offset()).toBe(50_000)
  })
})

describe('pending and approved with a token (E7.2)', () => {
  it('"Check again" looks the token up first; void → the pending_rejected screen, storage cleared', async () => {
    const getCurrentQuestion = vi.fn(async () => ({
      status: 'void' as const,
      rejectedPending: true,
    }))
    const startAttempt = vi.fn(async () => ({ status: 'pending' as const, ...creds }))
    const { flow, api, storage } = setup({ startAttempt, getCurrentQuestion })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state().screen).toBe('pending')
    await flow.checkPending()
    expect(getCurrentQuestion).toHaveBeenCalledWith(creds)
    expect(api.startAttempt).toHaveBeenCalledTimes(1)
    expect(flow.state()).toMatchObject({ screen: 'error', errorCode: 'pending_rejected' })
    expect(storage.m.has('quiz-attempt:maths')).toBe(false)
  })

  it('"Check again" on a non-void token goes on to startAttempt with the token', async () => {
    const startAttempt = vi
      .fn()
      .mockResolvedValueOnce({ status: 'pending', ...creds })
      .mockResolvedValueOnce({ status: 'started', ...creds, ...progress(0) })
    const getCurrentQuestion = vi.fn(async () => ({ status: 'approved' as const }))
    const { flow } = setup({ startAttempt, getCurrentQuestion })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    await flow.checkPending()
    expect(flow.state().screen).toBe('question')
  })

  it('resume with a token: rate_limited retries resend the token and the identity in memory', async () => {
    const startAttempt = vi
      .fn()
      .mockRejectedValueOnce(err('rate_limited'))
      .mockResolvedValueOnce({ status: 'started', ...creds, ...progress(0) })
    const s = setup({
      startAttempt,
      getCurrentQuestion: vi.fn(async () => ({ status: 'approved' as const })),
    })
    s.storage.m.set('quiz-attempt:maths', JSON.stringify(creds))
    await s.flow.init()
    expect(s.flow.state().screen).toBe('busy')
    await vi.advanceTimersByTimeAsync(3000)
    expect(startAttempt).toHaveBeenCalledTimes(2)
    for (const call of startAttempt.mock.calls)
      expect(call[0]).toMatchObject({ attemptId: 'a.1', attemptToken: 'tok', name: '' })
    expect(s.flow.state().screen).toBe('question')
  })
})

describe('tab events survive a re-sync and are flushed before submit (E7.6)', () => {
  const lastAnswered = vi.fn(async () => ({ status: 'last_answered' as const }))

  it('a re-sync of the same attempt keeps the queued tab events', async () => {
    const logTabEvent = vi
      .fn()
      .mockRejectedValueOnce(err('unavailable'))
      .mockResolvedValue({ tabSwitchCount: 1, autoSubmitted: false })
    const saveAnswer = vi.fn(async () => {
      throw err('not_current_question')
    })
    const { flow } = await atQuestion({ logTabEvent, saveAnswer })
    flow.tabLeave()
    flow.tabBack()
    await flush()
    expect(logTabEvent).toHaveBeenCalledTimes(1)
    await flow.next() // not_current_question → resync → applyProgress for the same attempt
    await vi.advanceTimersByTimeAsync(500)
    expect(logTabEvent).toHaveBeenCalledTimes(2) // the queued event was retried, not dropped
  })

  it('Submit sends the queued tab events first, then submitAttempt', async () => {
    const order: string[] = []
    const logTabEvent = vi.fn(async () => {
      order.push('tab')
      if (order.length === 1) throw err('unavailable')
      return { tabSwitchCount: 1, autoSubmitted: false }
    })
    const submitAttempt = vi.fn(async () => {
      order.push('submit')
      return { status: 'submitted' as const }
    })
    const { flow } = await atQuestion({ logTabEvent, submitAttempt, saveAnswer: lastAnswered })
    flow.tabLeave()
    flow.tabBack()
    await flow.next()
    const p = flow.submit()
    await vi.advanceTimersByTimeAsync(500)
    await p
    expect(order).toEqual(['tab', 'tab', 'submit'])
    expect(flow.state().screen).toBe('done')
  })

  it('a manual submit waits at most 8 s for the tab events', async () => {
    const logTabEvent = vi.fn(async () => {
      throw err('unavailable')
    })
    const { flow, api } = await atQuestion({ logTabEvent, saveAnswer: lastAnswered })
    flow.tabLeave()
    flow.tabBack()
    await flow.next()
    void flow.submit()
    await vi.advanceTimersByTimeAsync(7999)
    expect(api.submitAttempt).not.toHaveBeenCalled()
    await vi.advanceTimersByTimeAsync(1)
    expect(api.submitAttempt).toHaveBeenCalledTimes(1)
  })
})

describe('pending check failures', () => {
  it('a busy or offline "check again" stays on the pending screen', async () => {
    const startAttempt = vi
      .fn()
      .mockResolvedValueOnce({ status: 'pending', ...creds })
      .mockRejectedValueOnce(err('rate_limited'))
      .mockRejectedValueOnce(err('unavailable'))
    const { flow } = setup({ startAttempt })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    await flow.checkPending()
    expect(flow.state()).toMatchObject({ screen: 'pending', checking: false })
    await flow.checkPending()
    expect(flow.state()).toMatchObject({ screen: 'pending', checking: false })
  })
})

describe('date of birth and submission ID (Stage I)', () => {
  const ID = 'ABCD-2345'
  const withId = (over: Partial<CandidateApi> = {}) =>
    setup({
      startAttempt: vi.fn(async () => ({
        status: 'started' as const,
        ...creds,
        ...progress(0),
        submissionId: ID,
      })),
      ...over,
    })

  it('an incomplete, impossible or future date is refused before startAttempt', async () => {
    const { flow, api } = setup()
    await flow.init()
    flow.setIdentity({ name: 'Ali', fatherName: 'Ahmed', phone: '0300 1234567' })
    flow.setIdentity({ dobDay: '6', dobMonth: '5' })
    await flow.submitIdentity()
    expect(flow.state().fieldErrors).toEqual({ dob: 'dob_required' })
    flow.setIdentity({ dobDay: '31', dobMonth: '4', dobYear: '2012' })
    expect(flow.state().fieldErrors.dob).toBeUndefined() // editing clears the error
    await flow.submitIdentity()
    expect(flow.state().fieldErrors).toEqual({ dob: 'dob_invalid' })
    flow.setIdentity({ dobDay: '1', dobMonth: '1', dobYear: '2024' })
    await flow.submitIdentity()
    expect(flow.state().fieldErrors).toEqual({ dob: 'dob_in_future' })
    expect(api.startAttempt).not.toHaveBeenCalled()
  })

  it('a server dob error lands next to the date', async () => {
    const { flow } = setup({
      startAttempt: vi.fn(async () => {
        throw err('validation_failed', [{ field: 'dob', code: 'dob_required' }])
      }),
    })
    await flow.init()
    await flow.submitIdentity()
    expect(flow.state().fieldErrors).toEqual({ dob: 'dob_required' })
  })

  it('keeps the submission ID from the start response and shows it when done', async () => {
    const { flow, storage, api } = withId()
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state().submissionId).toBe(ID)
    expect(JSON.parse(storage.m.get('quiz-attempt:maths')!)).toEqual({ ...creds, submissionId: ID })
    flow.dispose()
    expect(api.startAttempt).toHaveBeenCalledTimes(1)
  })

  it('submit: the ID in the submit answer wins and is shown on the done screen', async () => {
    const { flow } = withId({
      submitAttempt: vi.fn(async () => ({
        status: 'submitted' as const,
        submissionId: 'WXYZ-6789',
      })),
    })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    await flow.submit()
    expect(flow.state()).toMatchObject({ screen: 'done', submissionId: 'WXYZ-6789' })
  })

  it('submit with no ID in the answer keeps the one from the start', async () => {
    const { flow } = withId()
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    await flow.submit()
    expect(flow.state()).toMatchObject({ screen: 'done', submissionId: ID })
  })

  it('reload on a finished attempt: the ID comes from the answer, else from the store', async () => {
    const fromServer = setup({
      getCurrentQuestion: vi.fn(async () => ({ status: 'submitted' as const, submissionId: ID })),
    })
    fromServer.storage.m.set('quiz-attempt:maths', JSON.stringify(creds))
    await fromServer.flow.init()
    expect(fromServer.flow.state()).toMatchObject({ screen: 'done', submissionId: ID })

    const fromStore = setup({
      getCurrentQuestion: vi.fn(async () => ({ status: 'timed_out' as const })),
    })
    fromStore.storage.m.set('quiz-attempt:maths', JSON.stringify({ ...creds, submissionId: ID }))
    await fromStore.flow.init()
    expect(fromStore.flow.state()).toMatchObject({ screen: 'done', submissionId: ID })
  })

  it('an old attempt without any ID has none to show', async () => {
    const { flow } = setup({
      getCurrentQuestion: vi.fn(async () => ({ status: 'submitted' as const, submissionId: null })),
    })
    await flow.init()
    expect(flow.state().submissionId).toBeNull()
  })

  it('a pending attempt remembers its ID too', async () => {
    const { flow, storage } = setup({
      startAttempt: vi.fn(async () => ({ status: 'pending' as const, ...creds, submissionId: ID })),
    })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    expect(flow.state()).toMatchObject({ screen: 'pending', submissionId: ID })
    expect(JSON.parse(storage.m.get('quiz-attempt:maths')!).submissionId).toBe(ID)
  })

  it('an auto-submit through tab events shows the ID from that answer', async () => {
    const { flow } = withId({
      logTabEvent: vi.fn(async () => ({
        tabSwitchCount: 3,
        autoSubmitted: true,
        submissionId: 'WXYZ-6789',
      })),
    })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    flow.tabLeave()
    flow.tabBack()
    await flush()
    expect(flow.state()).toMatchObject({ screen: 'done', submissionId: 'WXYZ-6789' })
  })

  it('an auto-submit answer with a null ID keeps the one from the start', async () => {
    const { flow } = withId({
      logTabEvent: vi.fn(async () => ({
        tabSwitchCount: 3,
        autoSubmitted: true,
        submissionId: null,
      })),
    })
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    flow.tabLeave()
    flow.tabBack()
    await flush()
    expect(flow.state()).toMatchObject({ screen: 'done', submissionId: ID })
  })

  describe.each(['deadline_passed', 'attempt_finished'])('%s with no ID known', (code) => {
    const learnable = () => vi.fn(async () => ({ status: 'submitted' as const, submissionId: ID }))

    it('on a save: asks getCurrentQuestion once and shows the ID', async () => {
      const getCurrentQuestion = learnable()
      const { flow } = setup({
        getCurrentQuestion,
        saveAnswer: vi.fn(async () => {
          throw err(code)
        }),
      })
      await flow.init()
      fill(flow)
      await flow.submitIdentity()
      expect(flow.state().submissionId).toBeNull()
      await flow.next()
      expect(getCurrentQuestion).toHaveBeenCalledTimes(1)
      expect(flow.state()).toMatchObject({ screen: 'done', submissionId: ID })
    })

    it('on a submit: asks getCurrentQuestion once and shows the ID', async () => {
      const getCurrentQuestion = learnable()
      const { flow } = setup({
        getCurrentQuestion,
        submitAttempt: vi.fn(async () => {
          throw err(code)
        }),
      })
      await flow.init()
      fill(flow)
      await flow.submitIdentity()
      await flow.submit()
      expect(getCurrentQuestion).toHaveBeenCalledTimes(1)
      expect(flow.state()).toMatchObject({ screen: 'done', submissionId: ID })
    })

    it('on a tab event: asks getCurrentQuestion once and shows the ID', async () => {
      const getCurrentQuestion = learnable()
      const { flow } = setup({
        getCurrentQuestion,
        logTabEvent: vi.fn(async () => {
          throw err(code)
        }),
      })
      await flow.init()
      fill(flow)
      await flow.submitIdentity()
      flow.tabLeave()
      flow.tabBack()
      await flush()
      expect(flow.state()).toMatchObject({ screen: 'done', submissionId: ID })
    })

    it('when it cannot be learned the done screen shows without an ID', async () => {
      const { flow } = setup({
        getCurrentQuestion: vi.fn(async () => {
          throw err('unavailable')
        }),
        submitAttempt: vi.fn(async () => {
          throw err(code)
        }),
      })
      await flow.init()
      fill(flow)
      await flow.submitIdentity()
      await flow.submit()
      expect(flow.state()).toMatchObject({ screen: 'done', submissionId: null })
    })

    it('when the ID is already known there is no extra call', async () => {
      const getCurrentQuestion = learnable()
      const { flow } = withId({
        getCurrentQuestion,
        submitAttempt: vi.fn(async () => {
          throw err(code)
        }),
      })
      await flow.init()
      fill(flow)
      await flow.submitIdentity()
      await flow.submit()
      expect(getCurrentQuestion).not.toHaveBeenCalled()
      expect(flow.state()).toMatchObject({ screen: 'done', submissionId: ID })
    })
  })

  describe('the date checks use the server-synced clock, not the device clock', () => {
    // device: 2023-11-15 in Karachi; the server clock is one day ahead: 2023-11-16
    const ahead = () => {
      const clock = createServerClock()
      clock.sync(NOW + 86_400_000)
      return clock
    }
    const make = (clock: ServerClock) => {
      const api: CandidateApi = {
        getQuizPublic: vi.fn(async () => info()),
        startAttempt: vi.fn(async () => ({ status: 'started' as const, ...creds, ...progress(0) })),
        getCurrentQuestion: vi.fn(),
        saveAnswer: vi.fn(),
        submitAttempt: vi.fn(),
        logTabEvent: vi.fn(),
      }
      const flow = createFlow({
        slug: 'maths',
        api,
        store: createAttemptStore('maths', memoryStorage()),
        random: () => 0,
        clock,
      })
      return { flow, api }
    }

    it("a DoB of the server's today is accepted though the device date is a day behind", async () => {
      const { flow, api } = make(ahead())
      await flow.init()
      flow.setIdentity({ name: 'Ali', fatherName: 'Ahmed', phone: '0300 1234567' })
      flow.setIdentity({ dobDay: '16', dobMonth: '11', dobYear: '2023' })
      await flow.submitIdentity()
      expect(flow.state().fieldErrors.dob).toBeUndefined()
      expect(api.startAttempt).toHaveBeenCalledWith(expect.objectContaining({ dob: '2023-11-16' }))
    })

    it("a DoB after the server's today is refused", async () => {
      const { flow, api } = make(ahead())
      await flow.init()
      flow.setIdentity({ name: 'Ali', fatherName: 'Ahmed', phone: '0300 1234567' })
      flow.setIdentity({ dobDay: '17', dobMonth: '11', dobYear: '2023' })
      await flow.submitIdentity()
      expect(flow.state().fieldErrors).toEqual({ dob: 'dob_in_future' })
      expect(api.startAttempt).not.toHaveBeenCalled()
    })
  })

  it('a new candidate starts without the previous ID', async () => {
    const { flow } = withId()
    await flow.init()
    fill(flow)
    await flow.submitIdentity()
    await flow.submit()
    flow.newCandidate()
    expect(flow.state().submissionId).toBeNull()
  })
})
