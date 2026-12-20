import { isEnglishName } from '@quiz/shared'
import { toApiError } from '../admin/api-error.js'
import { dobFromParts } from './dob.js'
import { createServerClock, type ServerClock } from './clock.js'
import { MAX_RATE_LIMIT_RETRIES, isRetryableSave, rateLimitDelay, retryDelay } from './retry.js'
import type { AttemptStore, StoredAttempt } from './store.js'
import {
  createTabEventQueue,
  createTabTracker,
  type TabEventQueue,
  type TabTracker,
} from './tabs.js'
import {
  EMPTY_IDENTITY,
  type CandidateApi,
  type Credentials,
  type Identity,
  type Lang,
  type Progress,
  type QuestionView,
  type QuizPublic,
  type StartResult,
} from './types.js'

export type Screen =
  | 'loading'
  | 'not_found'
  | 'closed'
  | 'language'
  | 'identity'
  | 'busy'
  | 'pending'
  | 'question'
  | 'submit'
  | 'done'
  | 'error'

export type FlowState = {
  screen: Screen
  info: QuizPublic | null
  lang: Lang | null
  identity: Identity
  /** field → server error code, from `validation_failed`. */
  fieldErrors: Record<string, string>
  starting: boolean
  busyExhausted: boolean
  checking: boolean
  question: { view: QuestionView; index: number; count: number; deadlineAt: number } | null
  /** Server instant the attempt ends; set on the question and Submit screens. */
  deadlineAt: number | null
  /** Display index of the highlighted option, null = none (skip). */
  selected: number | null
  saving: boolean
  submitting: boolean
  reconnecting: boolean
  saveError: string | null
  tabWarning: boolean
  errorCode: string | null
  /** XXXX-XXXX shown on the finish page; null when unknown (an attempt from before Stage I). */
  submissionId: string | null
}

export type Flow = {
  state(): FlowState
  subscribe(fn: () => void): () => void
  /** Server clock the countdown is computed with. */
  clock: ServerClock
  init(): Promise<void>
  retry(): Promise<void>
  chooseLanguage(lang: Lang): void
  setIdentity(patch: Partial<Identity>): void
  submitIdentity(): Promise<void>
  checkPending(): Promise<void>
  select(index: number): void
  next(): Promise<void>
  submit(): Promise<void>
  tabLeave(): void
  tabBack(): void
  dismissTabWarning(): void
  /** Submits if the deadline has passed; safe to call often (timer, countdown tick, page return). */
  checkDeadline(): void
  /** Done screen: forget the stored attempt and show a fresh form for the next candidate. */
  newCandidate(): void
  dispose(): void
}

export type FlowDeps = {
  slug: string
  api: CandidateApi
  store: AttemptStore
  clock?: ServerClock
  random?: () => number
}

/** Start errors that get a screen of their own (E2 item 7). */
const START_ERROR_SCREENS = new Set([
  'quiz_closed',
  'already_attempted',
  'attempt_in_progress_elsewhere',
  'pending_approval',
  'pending_rejected',
  'attempt_voided',
  'bank_too_small',
])
/** Longest a manual submit waits for queued tab events (a deadline submit: until deadline + this). */
const TAB_FLUSH_MS = 8000
/** How long past the deadline a retrying save keeps going (the server accepts it for 10 s). */
const SAVE_GRACE_MS = 7000
const NETWORK_CODES = new Set(['unavailable', 'deadline-exceeded', 'internal'])
const FINISHED_CODES = new Set(['deadline_passed', 'attempt_finished'])

/** The submission ID in a getCurrentQuestion answer, when it carries one. */
const idOf = (cur: object): string | null =>
  'submissionId' in cur && typeof cur.submissionId === 'string' ? cur.submissionId : null

const initialState = (): FlowState => ({
  screen: 'loading',
  info: null,
  lang: null,
  identity: { ...EMPTY_IDENTITY },
  fieldErrors: {},
  starting: false,
  busyExhausted: false,
  checking: false,
  question: null,
  deadlineAt: null,
  selected: null,
  saving: false,
  submitting: false,
  reconnecting: false,
  saveError: null,
  tabWarning: false,
  errorCode: null,
  submissionId: null,
})

/**
 * The candidate flow as a plain state machine over injected collaborators (API, storage, clock), so it
 * can be driven in tests with fake timers. Components only render `state()` and call the actions.
 */
export function createFlow(deps: FlowDeps): Flow {
  const { slug, store } = deps
  const clock = deps.clock ?? createServerClock()
  /** The api, with every response that carries `serverNow` fed to the clock with its request midpoint. */
  const timed =
    <A, R>(fn: (a: A) => Promise<R>) =>
    async (a: A): Promise<R> => {
      const sentAt = Date.now()
      const res = await fn(a)
      const serverNow = (res as { serverNow?: unknown } | null)?.serverNow
      if (typeof serverNow === 'number') clock.sync(serverNow, sentAt, Date.now())
      return res
    }
  const api: CandidateApi = {
    ...deps.api,
    getQuizPublic: (s) => deps.api.getQuizPublic(s),
    submitAttempt: (c) => deps.api.submitAttempt(c),
    logTabEvent: (r) => deps.api.logTabEvent(r),
    startAttempt: timed((r) => deps.api.startAttempt(r)),
    getCurrentQuestion: timed((c) => deps.api.getCurrentQuestion(c)),
    saveAnswer: timed((r) => deps.api.saveAnswer(r)),
  }
  const random = deps.random ?? Math.random

  let state = initialState()
  const listeners = new Set<() => void>()
  let creds: Credentials | null = null
  let busyRetries = 0
  let busyTimer: ReturnType<typeof setTimeout> | undefined
  let deadlineTimer: ReturnType<typeof setTimeout> | undefined
  /** The save loop of the current Next press, so a deadline submit can wait for it. */
  /** The deadline has triggered a submit; later triggers are ignored so it is sent once. */
  let deadlineFired = false
  let savePromise: Promise<void> | null = null
  /** Bumped to cancel a running save/submit retry loop. */
  let saveGen = 0
  let tracker: TabTracker | null = null
  let queue: TabEventQueue | null = null
  /** Attempt the queue and tracker belong to; a re-sync of the same attempt keeps them. */
  let trackedFor: string | null = null
  let disposed = false
  /** The current start carries the stored token (resume); busy retries must resend it. */
  let tokenStart = false

  const set = (patch: Partial<FlowState>) => {
    state = { ...state, ...patch }
    listeners.forEach((fn) => fn())
  }
  const sleep = (ms: number) => new Promise<void>((res) => setTimeout(res, ms))
  const codeOf = (err: unknown) => toApiError(err).code

  function stopRunning() {
    saveGen++
    clearTimeout(deadlineTimer)
    clearTimeout(busyTimer)
    deadlineFired = false
    queue?.stop()
    queue = null
    tracker = null
    trackedFor = null
  }

  /** The attempt is over. `submissionId` (from the server's answer) wins over the one remembered. */
  function goDone(submissionId?: string | null) {
    stopRunning()
    const id = submissionId ?? state.submissionId
    if (id && creds) store.saveAttempt({ ...creds, submissionId: id })
    set({
      submissionId: id ?? null,
      screen: 'done',
      question: null,
      saving: false,
      submitting: false,
      reconnecting: false,
      starting: false,
      checking: false,
      tabWarning: false,
    })
  }

  /**
   * The server said the attempt is over (`deadline_passed` / `attempt_finished`) without naming an ID.
   * When none is known yet, ask `getCurrentQuestion` once to learn it, then finish either way.
   */
  async function goDoneLearningId(c: Credentials | null) {
    if (c && state.submissionId === null) {
      try {
        const cur = await api.getCurrentQuestion(c)
        if (disposed || creds !== c) return
        return goDone(idOf(cur))
      } catch {
        if (disposed || creds !== c) return
      }
    }
    goDone()
  }

  /**
   * The stored attempt is void. A rejected pending one (`rejectedPending`, Stage D §D9) shows the
   * pending_rejected screen; any other void attempt uses up the attempt (§D11) and shows
   * attempt_voided. Neither offers a restart.
   */
  function handleVoid(rejected: boolean) {
    stopRunning()
    store.clearAttempt()
    creds = null
    set({
      question: null,
      saving: false,
      submitting: false,
      reconnecting: false,
      tabWarning: false,
    })
    if (rejected) showError('pending_rejected')
    else showError('attempt_voided')
  }

  function showError(code: string) {
    set({ screen: 'error', errorCode: code, starting: false, checking: false })
  }

  function startTracking(c: Credentials) {
    if (queue && trackedFor === c.attemptId) return
    queue?.stop()
    trackedFor = c.attemptId
    queue = createTabEventQueue({
      send: (e) => api.logTabEvent({ ...c, ...e }),
      onAutoSubmitted: (id) => goDone(id),
      onFatal: (code) => {
        if (FINISHED_CODES.has(code)) void goDoneLearningId(c)
      },
    })
    const q = queue
    tracker = createTabTracker((e) => {
      set({ tabWarning: true })
      q.push(e)
    })
  }

  function armDeadline(deadlineAt: number) {
    clearTimeout(deadlineTimer)
    deadlineTimer = setTimeout(onDeadline, clock.remainingMs(deadlineAt))
  }

  /** The attempt's time is up: submit once, whichever of timer, tick or page return notices first. */
  function onDeadline() {
    if (deadlineFired || !creds || (state.screen !== 'question' && state.screen !== 'submit'))
      return
    deadlineFired = true
    void submit()
  }

  function checkDeadline() {
    if (state.deadlineAt !== null && clock.remainingMs(state.deadlineAt) === 0) onDeadline()
  }

  /** An attempt is running: show its question (or the Submit screen when all are answered). */
  function applyProgress(c: Credentials, p: Progress) {
    creds = c
    startTracking(c)
    armDeadline(p.deadlineAt)
    const base = {
      deadlineAt: p.deadlineAt,
      starting: false,
      checking: false,
      saving: false,
      reconnecting: false,
      selected: null,
    }
    if (p.question) {
      set({
        ...base,
        screen: 'question',
        question: {
          view: p.question,
          index: p.questionIndex,
          count: p.questionCount,
          deadlineAt: p.deadlineAt,
        },
      })
    } else if (p.questionIndex === p.questionCount) {
      set({ ...base, screen: 'submit', question: null })
    } else {
      showError('generic')
    }
  }

  function afterNoAttempt() {
    const info = state.info!
    if (!info.open) return set({ screen: 'closed' })
    if (info.languages.length > 1) return set({ screen: 'language' })
    set({ screen: 'identity', lang: info.languages[0] ?? null })
  }

  function handleStartResult(res: StartResult) {
    const c = { attemptId: res.attemptId, attemptToken: res.attemptToken }
    store.saveAttempt(res.submissionId ? { ...c, submissionId: res.submissionId } : c)
    set({ submissionId: res.submissionId ?? null })
    if (state.lang) store.saveLang(state.lang)
    if (res.status === 'pending') {
      creds = c
      set({ screen: 'pending', starting: false, checking: false })
    } else {
      applyProgress(c, res)
    }
  }

  function handleStartError(err: unknown) {
    const apiErr = toApiError(err)
    const code = apiErr.code
    if (code === 'validation_failed') {
      const fieldErrors: Record<string, string> = {}
      for (const e of apiErr.errors) fieldErrors[e.field] = e.code
      set({ screen: 'identity', starting: false, checking: false, fieldErrors })
    } else if (code === 'rate_limited' || code === 'busy') {
      if (busyRetries < MAX_RATE_LIMIT_RETRIES) {
        busyRetries++
        set({ screen: 'busy', starting: true, busyExhausted: false })
        busyTimer = setTimeout(() => void startNow(), rateLimitDelay(random))
      } else {
        set({ screen: 'busy', starting: false, busyExhausted: true })
      }
    } else if (code === 'quiz_not_found') {
      set({ screen: 'not_found', starting: false })
    } else if (FINISHED_CODES.has(code)) {
      goDone()
    } else if (START_ERROR_SCREENS.has(code)) {
      showError(code)
    } else if (NETWORK_CODES.has(code)) {
      showError('network')
    } else {
      showError('generic')
    }
  }

  /** The identity typed so far, trimmed, as `startAttempt` takes it (optional fields only when filled). */
  function identityPayload() {
    const id = state.identity
    const trim = (s: string) => s.trim()
    return {
      name: trim(id.name),
      fatherName: trim(id.fatherName),
      phone: trim(id.phone),
      ...(trim(id.backupPhone) ? { backupPhone: trim(id.backupPhone) } : {}),
      ...(trim(id.email) ? { email: trim(id.email) } : {}),
      ...dobPayload(),
    }
  }

  /** The date of birth as 'YYYY-MM-DD' when all three selects hold a real date (the form checks it first). */
  function dobPayload(): { dob?: string } {
    const r = dobFromParts(state.identity, clock.now())
    return r.ok ? { dob: r.dob } : {}
  }

  async function startNow() {
    set({ starting: true, fieldErrors: {} })
    try {
      const res = await api.startAttempt({
        slug,
        language: state.lang!,
        ...identityPayload(),
        ...(tokenStart && creds ? creds : {}),
      })
      tokenStart = false
      handleStartResult(res)
    } catch (err) {
      if (!disposed) handleStartError(err)
    }
  }

  async function resume(c: StoredAttempt) {
    const info = state.info!
    const stored = store.loadLang()
    const lang = stored && info.languages.includes(stored) ? stored : (info.languages[0] ?? null)
    set({ lang, submissionId: c.submissionId ?? null })
    try {
      const cur = await api.getCurrentQuestion(c)
      if (cur.status === 'in_progress') return applyProgress(c, cur)
      if (cur.status === 'void') return handleVoid(cur.rejectedPending)
      if (cur.status === 'pending' || cur.status === 'approved') {
        creds = c
        tokenStart = true
        return startNow()
      }
      goDone(idOf(cur)) // submitted, timed_out
    } catch (err) {
      if (codeOf(err) === 'bad_token') {
        store.clearAttempt()
        creds = null
        return afterNoAttempt()
      }
      if (NETWORK_CODES.has(codeOf(err))) return showError('network')
      handleStartError(err)
    }
  }

  async function init() {
    stopRunning()
    tokenStart = false
    busyRetries = 0
    set({ ...initialState(), identity: state.identity })
    try {
      const info = await api.getQuizPublic(slug)
      set({ info })
    } catch (err) {
      const code = codeOf(err)
      if (code === 'quiz_not_found' || code === 'not-found') return set({ screen: 'not_found' })
      return showError('network')
    }
    const c = store.loadAttempt()
    if (c) return resume(c)
    afterNoAttempt()
  }

  async function resync() {
    if (!creds) return
    try {
      const cur = await api.getCurrentQuestion(creds)
      if (cur.status === 'in_progress') applyProgress(creds, cur)
      else if (cur.status === 'void') handleVoid(cur.rejectedPending)
      else if (cur.status === 'submitted' || cur.status === 'timed_out') goDone(idOf(cur))
      else set({ saving: false, saveError: 'generic' })
    } catch (err) {
      set({ saving: false, reconnecting: false, saveError: codeOf(err) })
    }
  }

  async function saveLoop(
    req: {
      attemptId: string
      attemptToken: string
      questionIndex: number
      selectedIndex: number | null
    },
    gen: number,
    n: number,
  ): Promise<void> {
    let res
    try {
      res = await api.saveAnswer(req)
    } catch (err) {
      if (gen !== saveGen) return
      const code = codeOf(err)
      if (isRetryableSave(code)) {
        // past deadline + 7 s the server would no longer accept it: stop and let the submit go
        const graceEnd = (state.deadlineAt ?? Infinity) + SAVE_GRACE_MS
        if (clock.now() >= graceEnd) return set({ saving: false, reconnecting: false })
        set({ reconnecting: true })
        await sleep(Math.min(retryDelay(n), Math.max(0, graceEnd - clock.now())))
        if (gen !== saveGen) return
        if (clock.now() >= graceEnd) return set({ saving: false, reconnecting: false })
        return saveLoop(req, gen, n + 1)
      }
      if (FINISHED_CODES.has(code)) return goDoneLearningId(creds)
      if (code === 'not_current_question') return resync()
      return set({ saving: false, reconnecting: false, saveError: code })
    }
    if (gen !== saveGen) return
    set({ saving: false, reconnecting: false, saveError: null, selected: null })
    if (res.status === 'last_answered') {
      set({ screen: 'submit', question: null })
      return
    }
    armDeadline(res.deadlineAt)
    set({
      deadlineAt: res.deadlineAt,
      question: {
        view: res.question,
        index: res.questionIndex,
        count: res.questionCount,
        deadlineAt: res.deadlineAt,
      },
    })
  }

  async function next() {
    const s = state
    if (s.screen !== 'question' || !s.question || s.saving || s.submitting || !creds) return
    const req = { ...creds, questionIndex: s.question.index, selectedIndex: s.selected }
    set({ saving: true, saveError: null })
    savePromise = saveLoop(req, ++saveGen, 0)
    await savePromise
  }

  async function submitLoop(c: Credentials, gen: number, n: number): Promise<void> {
    let result: Awaited<ReturnType<typeof api.submitAttempt>>
    try {
      result = await api.submitAttempt(c)
    } catch (err) {
      if (gen !== saveGen) return
      const code = codeOf(err)
      if (isRetryableSave(code)) {
        set({ reconnecting: true })
        await sleep(retryDelay(n))
        if (gen !== saveGen) return
        return submitLoop(c, gen, n + 1)
      }
      if (FINISHED_CODES.has(code)) return goDoneLearningId(c)
      return set({ submitting: false, reconnecting: false, saveError: code })
    }
    if (gen === saveGen) goDone(result.submissionId)
  }

  async function submit() {
    if (!creds || state.submitting || (state.screen !== 'question' && state.screen !== 'submit'))
      return
    clearTimeout(deadlineTimer)
    const c = creds
    set({ submitting: true, saveError: null })
    // away when the attempt ends: close the open leave now so it is recorded (E7.9)
    tracker?.back()
    // a save that is in flight or retrying finishes first (never concurrently with the submit)
    await savePromise?.catch(() => {})
    if (disposed || creds !== c || (state.screen as Screen) === 'done') return
    set({ saving: false, reconnecting: false })
    // queued tab switches go first so they are not lost (bounded: the page must not hang offline)
    const flushMs = deadlineFired
      ? Math.max(0, (state.deadlineAt ?? 0) + TAB_FLUSH_MS - clock.now())
      : TAB_FLUSH_MS
    await queue?.flush(flushMs)
    if (disposed || creds !== c || (state.screen as Screen) === 'done') return
    await submitLoop(c, ++saveGen, 0)
  }

  return {
    state: () => state,
    subscribe(fn) {
      listeners.add(fn)
      return () => void listeners.delete(fn)
    },
    clock,
    init,
    // every error screen re-runs the load from the start; the typed identity is kept (E7.3)
    retry: () => init(),
    chooseLanguage(lang) {
      store.saveLang(lang)
      set({ lang, screen: 'identity' })
    },
    setIdentity(patch) {
      const fieldErrors = { ...state.fieldErrors }
      for (const k of Object.keys(patch)) delete fieldErrors[k.startsWith('dob') ? 'dob' : k]
      set({ identity: { ...state.identity, ...patch }, fieldErrors })
    },
    async submitIdentity() {
      if (state.starting && state.screen !== 'busy') return
      // D10 / E8: names are English letters only; empty ones are left to the server (name_required)
      const fieldErrors: Record<string, string> = {}
      const nm = state.identity.name.trim()
      const fn = state.identity.fatherName.trim()
      if (nm !== '' && !isEnglishName(nm)) fieldErrors.name = 'name_not_english'
      if (fn !== '' && !isEnglishName(fn)) fieldErrors.fatherName = 'father_name_not_english'
      // Stage I: a date of birth that is partly chosen, does not exist or is in the future is refused
      // here with the server's codes; nothing chosen at all is left to the server (dob_required).
      const { dobDay, dobMonth, dobYear } = state.identity
      const dob = dobFromParts(state.identity, clock.now())
      if (!dob.ok && (dobDay !== '' || dobMonth !== '' || dobYear !== '')) {
        fieldErrors.dob = dob.code
      }
      if (Object.keys(fieldErrors).length > 0) {
        set({ fieldErrors })
        return
      }
      clearTimeout(busyTimer)
      busyRetries = 0
      await startNow()
    },
    async checkPending() {
      if (!creds || state.checking || !state.lang) return
      set({ checking: true })
      try {
        const cur = await api.getCurrentQuestion(creds)
        if (disposed) return
        if (cur.status === 'void') return handleVoid(cur.rejectedPending)
        handleStartResult(
          await api.startAttempt({
            slug,
            language: state.lang,
            ...identityPayload(),
            ...creds,
          }),
        )
      } catch (err) {
        if (disposed) return
        const code = codeOf(err)
        // still waiting: a busy or failed check just leaves the pending screen to press again
        if (code === 'rate_limited' || code === 'busy' || NETWORK_CODES.has(code))
          set({ checking: false })
        else if (code === 'bad_token') {
          store.clearAttempt()
          creds = null
          set({ checking: false })
          afterNoAttempt()
        } else handleStartError(err)
      }
    },
    select(index) {
      if (state.screen === 'question' && !state.saving && !state.submitting)
        set({ selected: index })
    },
    next,
    submit,
    tabLeave: () => tracker?.leave(),
    tabBack() {
      tracker?.back()
      checkDeadline()
    },
    checkDeadline,
    dismissTabWarning: () => set({ tabWarning: false }),
    newCandidate() {
      stopRunning()
      store.clearAttempt()
      creds = null
      tokenStart = false
      busyRetries = 0
      set({
        ...initialState(),
        info: state.info,
        lang: null,
        identity: { ...EMPTY_IDENTITY },
      })
      afterNoAttempt()
    },
    dispose() {
      disposed = true
      stopRunning()
      listeners.clear()
    },
  }
}
