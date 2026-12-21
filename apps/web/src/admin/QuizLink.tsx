import { PageHeading } from './PageHeading.js'
import { textAttrs } from '../script.js'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { collection, doc, onSnapshot } from 'firebase/firestore'
import { resolveOpenState, type QuizWindow } from '@quiz/shared'
import { deleteWindow, saveWindow, setManualState } from './api.js'
import { toApiError } from './api-error.js'
import { firestore } from './firebase.js'
import {
  describeOpen,
  draftFromRow,
  emptyWindowDraft,
  linkMessage,
  manualOf,
  parseCloseAfter,
  qrFileName,
  quizLink,
  toWindowRow,
  validateWindowDraft,
  type WindowDraft,
  type WindowRow,
} from './link-doc.js'
import type { FieldError } from './quiz-form.js'
import { link } from '../router.js'

type QuizInfo = { title: string; slug: string; manual: ReturnType<typeof manualOf> }

/** Fixed link, QR code, open state, windows and the manual switch for one quiz (FR-8 to FR-11). */
export function QuizLink({ quizId }: { quizId: string }) {
  const [quiz, setQuiz] = useState<QuizInfo | 'missing' | null>(null)
  const [windows, setWindows] = useState<WindowRow[]>([])
  // Only here to re-render on a timer: the clock itself is read at render time, so a switch
  // set a moment ago is never judged against the time the page was opened.
  const [, setTick] = useState(0)

  useEffect(() => {
    const offQuiz = onSnapshot(
      doc(firestore, 'quizzes', quizId),
      (s: { exists(): boolean; data(): Record<string, unknown> | undefined }) => {
        const d = s.data()
        setQuiz(
          s.exists() && d
            ? { title: String(d.title ?? ''), slug: String(d.slug ?? ''), manual: manualOf(d) }
            : 'missing',
        )
      },
      () => setQuiz('missing'),
    )
    const offWindows = onSnapshot(
      collection(firestore, `quizzes/${quizId}/windows`),
      (snap: { docs: { id: string; data(): Record<string, unknown> }[] }) =>
        setWindows(
          snap.docs
            .map((d) => toWindowRow(d.id, d.data()))
            .filter((w): w is WindowRow => w !== null)
            .sort((a, b) => a.startAt - b.startAt),
        ),
      () => setWindows([]),
    )
    return () => {
      offQuiz()
      offWindows()
    }
  }, [quizId])

  // The open state depends on the clock: keep it fresh while the page stays open.
  useEffect(() => {
    const t = setInterval(() => setTick((n) => n + 1), 15_000)
    return () => clearInterval(t)
  }, [])

  if (quiz === null) return <p>Loading…</p>
  if (quiz === 'missing') {
    return (
      <p role="alert" class="error">
        Quiz not found, or it belongs to someone else.
      </p>
    )
  }
  return (
    <section>
      <PageHeading name="Link and opening times" quizTitle={quiz.title} />
      <p>
        <a href={`/admin/quizzes/${quizId}/edit`} onClick={link}>
          Quiz settings
        </a>{' '}
        ·{' '}
        <a href={`/admin/quizzes/${quizId}/questions`} onClick={link}>
          Questions
        </a>{' '}
        ·{' '}
        <a href="/admin" onClick={link}>
          All quizzes
        </a>
      </p>
      <LinkAndQr slug={quiz.slug} />
      <OpenState quizId={quizId} manual={quiz.manual} windows={windows} now={Date.now()} />
      <Windows quizId={quizId} windows={windows} />
    </section>
  )
}

function LinkAndQr({ slug }: { slug: string }) {
  const url = quizLink(location.origin, slug)
  const [qr, setQr] = useState<string | 'error' | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let live = true
    setQr(null)
    // The QR library is only fetched here, in the admin chunk, never on the candidate page.
    import('qrcode')
      .then((m) => m.default.toDataURL(url, { width: 512, margin: 2, errorCorrectionLevel: 'M' }))
      .then((data) => live && setQr(data))
      .catch(() => live && setQr('error'))
    return () => {
      live = false
    }
  }, [url])

  async function copy() {
    try {
      await navigator.clipboard.writeText(url)
      setCopied(true)
    } catch {
      setCopied(false)
    }
  }

  return (
    <section aria-label="Link and QR code">
      <h2>Link and QR code</h2>
      <p class="note">
        This link and QR code never change. Whether they work depends only on the open state below.
      </p>
      <p>
        <input readOnly aria-label="Quiz link" value={url} size={Math.min(60, url.length + 2)} />{' '}
        <button type="button" class="primary" onClick={copy}>
          Copy link
        </button>
        {copied && <span role="status"> Copied.</span>}
      </p>
      {qr === null && <p>Making the QR code…</p>}
      {qr === 'error' && (
        <p role="alert" class="error">
          The QR code could not be made. Use the link above.
        </p>
      )}
      {qr !== null && qr !== 'error' && (
        <p>
          <img src={qr} alt={`QR code for ${url}`} width={256} height={256} />
          <br />
          <a href={qr} download={qrFileName(slug)}>
            Download QR code (PNG)
          </a>
        </p>
      )}
    </section>
  )
}

function OpenState(props: {
  quizId: string
  manual: ReturnType<typeof manualOf>
  windows: WindowRow[]
  now: number
}) {
  const { quizId, manual, windows, now } = props
  const [hours, setHours] = useState('')
  const [fieldError, setFieldError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const shared: QuizWindow[] = useMemo(
    () =>
      windows.map((w) => ({
        id: w.id,
        label: w.label || undefined,
        startAt: w.startAt,
        endAt: w.endAt,
      })),
    [windows],
  )
  const state = resolveOpenState(manual, shared, now)
  const view = describeOpen(state, manual, shared, now)

  async function act(next: 'open' | 'closed' | null) {
    setMessage(null)
    setFieldError(null)
    let closeAfter: number | undefined
    if (next === 'open') {
      const parsed = parseCloseAfter(hours)
      if (!parsed.ok) {
        setFieldError(linkMessage('close_after_invalid'))
        return
      }
      if (parsed.hours !== null) closeAfter = parsed.hours
    }
    setBusy(true)
    try {
      await setManualState(quizId, next, closeAfter)
    } catch (err) {
      const api = toApiError(err)
      const first = api.errors[0]
      if (first?.field === 'closeAfterHours') setFieldError(linkMessage(first.code))
      else setMessage(linkMessage(first?.code ?? api.code))
    } finally {
      setBusy(false)
    }
  }

  return (
    <section aria-label="Open state">
      <h2>Open state</h2>
      <p role="status" data-open={view.open ? 'yes' : 'no'}>
        <strong>{view.headline}</strong>
        {view.detail && <> {view.detail}</>}
      </p>
      <p class="note">
        A manual switch overrides the schedule until the next window starts. New attempts are
        refused while closed; attempts already running finish within their own timer.
      </p>
      <p>
        <label>
          Close after (hours, optional){' '}
          <input
            aria-label="Close after hours"
            inputMode="decimal"
            value={hours}
            onInput={(e) => setHours((e.currentTarget as HTMLInputElement).value)}
            size={6}
          />
        </label>
      </p>
      {fieldError && (
        <p class="error" data-field="closeAfterHours">
          {fieldError}
        </p>
      )}
      <p class="actions">
        <button type="button" class="primary" disabled={busy} onClick={() => act('open')}>
          Open now
        </button>{' '}
        <button type="button" disabled={busy} onClick={() => act('closed')}>
          Close now
        </button>{' '}
        <button type="button" disabled={busy || manual.state === null} onClick={() => act(null)}>
          Clear manual switch
        </button>
      </p>
      {message && (
        <p role="alert" class="error">
          {message}
        </p>
      )}
    </section>
  )
}

function Windows({ quizId, windows }: { quizId: string; windows: WindowRow[] }) {
  const [draft, setDraft] = useState<WindowDraft | null>(null)
  const [errors, setErrors] = useState<FieldError[]>([])
  const [message, setMessage] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const show = (field: string) =>
    errors
      .filter((e) => e.field === field)
      .map((e) => (
        <p class="error" data-field={e.field} key={`${e.field}-${e.code}`}>
          {linkMessage(e.code)}
        </p>
      ))

  async function submit(e: Event) {
    e.preventDefault()
    if (!draft || saving) return
    const checked = validateWindowDraft(draft)
    if (!checked.ok) {
      setErrors(checked.errors)
      return
    }
    setErrors([])
    setSaving(true)
    try {
      await saveWindow(quizId, checked.window)
      setDraft(null)
    } catch (err) {
      const api = toApiError(err)
      setErrors(
        api.code === 'validation_failed' && api.errors.length > 0
          ? api.errors
          : [{ field: 'window', code: api.code }],
      )
    } finally {
      setSaving(false)
    }
  }

  async function remove(w: WindowRow) {
    if (!window.confirm(`Delete the window ${w.label || new Date(w.startAt).toLocaleString()}?`))
      return
    setMessage(null)
    try {
      await deleteWindow(quizId, w.id)
    } catch (err) {
      setMessage(linkMessage(toApiError(err).code))
    }
  }

  const set = (patch: Partial<WindowDraft>) => setDraft((d) => (d ? { ...d, ...patch } : d))

  return (
    <section aria-label="Open windows">
      <h2>Open windows</h2>
      <p class="note">
        The link opens and closes itself on this schedule (your device's time zone).
      </p>
      {message && (
        <p role="alert" class="error">
          {message}
        </p>
      )}
      {windows.length === 0 ? (
        <p>No windows yet.</p>
      ) : (
        <ul>
          {windows.map((w) => (
            <li key={w.id} data-window={w.id} class="row-split">
              <span class="main">
                <strong
                  class="clamp2"
                  title={w.label || 'Window'}
                  {...textAttrs(w.label || 'Window')}
                >
                  {w.label || 'Window'}
                </strong>
                <span class="times">
                  {new Date(w.startAt).toLocaleString()} to {new Date(w.endAt).toLocaleString()}
                </span>
              </span>
              <span class="row-acts">
                <button
                  type="button"
                  onClick={() => {
                    setErrors([])
                    setDraft(draftFromRow(w))
                  }}
                >
                  Edit
                </button>{' '}
                <button type="button" onClick={() => remove(w)}>
                  Delete
                </button>
              </span>
            </li>
          ))}
        </ul>
      )}
      {draft ? (
        <form onSubmit={submit} aria-label={draft.id ? 'Edit window' : 'Add window'}>
          <label>
            Label (optional, e.g. a venue){' '}
            <input
              aria-label="Window label"
              value={draft.label}
              onInput={(e) => set({ label: (e.currentTarget as HTMLInputElement).value })}
            />
          </label>
          {show('window.label')}
          <label>
            Opens{' '}
            <input
              type="datetime-local"
              aria-label="Window start"
              value={draft.start}
              onInput={(e) => set({ start: (e.currentTarget as HTMLInputElement).value })}
            />
          </label>
          {show('window.startAt')}
          <label>
            Closes{' '}
            <input
              type="datetime-local"
              aria-label="Window end"
              value={draft.end}
              onInput={(e) => set({ end: (e.currentTarget as HTMLInputElement).value })}
            />
          </label>
          {show('window.endAt')}
          {show('window')}
          {show('window.id')}
          <p class="actions">
            <button type="submit" disabled={saving}>
              Save window
            </button>{' '}
            <button type="button" onClick={() => setDraft(null)}>
              Cancel
            </button>
          </p>
        </form>
      ) : (
        <p>
          <button
            type="button"
            onClick={() => {
              setErrors([])
              setDraft(emptyWindowDraft(Date.now()))
            }}
          >
            Add window
          </button>
        </p>
      )}
    </section>
  )
}
