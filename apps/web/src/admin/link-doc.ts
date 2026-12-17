// Pure helpers behind the quiz link / QR / windows panel (no Firebase, no DOM).
import type { ManualState, OpenState, QuizWindow } from '@quiz/shared'
import type { FieldError } from './quiz-form.js'
import { questionMessage } from './question-messages.js'

export type WindowRow = { id: string; label: string; startAt: number; endAt: number }

type TimestampLike = { toMillis(): number } | null | undefined
const ms = (v: unknown): number | null => {
  const f = (v as TimestampLike)?.toMillis
  return typeof f === 'function' ? (v as { toMillis(): number }).toMillis() : null
}

export const quizLink = (origin: string, slug: string) => `${origin.replace(/\/+$/, '')}/q/${slug}`
export const qrFileName = (slug: string) => `quiz-${slug}-qr.png`

/** A windows/{id} document, or null when its times are unusable. */
export function toWindowRow(id: string, d: Record<string, unknown>): WindowRow | null {
  const startAt = ms(d.startAt)
  const endAt = ms(d.endAt)
  if (startAt === null || endAt === null) return null
  return { id, label: typeof d.label === 'string' ? d.label : '', startAt, endAt }
}

/** quizzes/{id}.manualState (Timestamps) as the shared ManualState. */
export function manualOf(quiz: Record<string, unknown>): ManualState {
  const m = quiz.manualState as Record<string, unknown> | undefined
  if (!m || (m.state !== 'open' && m.state !== 'closed')) {
    return { state: null, setAt: null, until: null }
  }
  return { state: m.state, setAt: ms(m.setAt), until: ms(m.until) }
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Epoch ms -> value for <input type="datetime-local"> (local time, minutes). */
export function toLocalInput(t: number): string {
  const d = new Date(t)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** datetime-local value -> epoch ms (local time), or null when empty or unreadable. */
export function fromLocalInput(s: string): number | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})$/.exec(s)
  if (!m) return null
  const t = new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!).getTime()
  return Number.isFinite(t) ? t : null
}

export type WindowDraft = { id: string | null; label: string; start: string; end: string }

/** A new window: the current hour, one hour long. */
export function emptyWindowDraft(now: number): WindowDraft {
  const d = new Date(now)
  d.setMinutes(0, 0, 0)
  const start = d.getTime()
  return { id: null, label: '', start: toLocalInput(start), end: toLocalInput(start + 3_600_000) }
}

export function draftFromRow(row: WindowRow): WindowDraft {
  return {
    id: row.id,
    label: row.label,
    start: toLocalInput(row.startAt),
    end: toLocalInput(row.endAt),
  }
}

export const MAX_LABEL = 100

export type WindowPayload = { id?: string; label?: string; startAt: number; endAt: number }

/** Checks a draft the way saveWindow will, so most mistakes show before a round trip. */
export function validateWindowDraft(
  d: WindowDraft,
): { ok: true; window: WindowPayload } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = []
  const startAt = fromLocalInput(d.start)
  const endAt = fromLocalInput(d.end)
  const label = d.label.trim()
  if (startAt === null) errors.push({ field: 'window.startAt', code: 'required' })
  if (endAt === null) errors.push({ field: 'window.endAt', code: 'required' })
  if (label.length > MAX_LABEL) errors.push({ field: 'window.label', code: 'label_too_long' })
  if (startAt !== null && endAt !== null && endAt <= startAt) {
    errors.push({ field: 'window', code: 'window_invalid' })
  }
  if (errors.length > 0 || startAt === null || endAt === null) return { ok: false, errors }
  return {
    ok: true,
    window: {
      ...(d.id ? { id: d.id } : {}),
      ...(label ? { label } : {}),
      startAt,
      endAt,
    },
  }
}

export const MAX_CLOSE_AFTER_HOURS = 720

/** "Close after N hours": empty = no automatic close; otherwise 0 < N <= 720. */
export function parseCloseAfter(text: string): { ok: true; hours: number | null } | { ok: false } {
  const t = text.trim()
  if (t === '') return { ok: true, hours: null }
  if (!/^\d+(\.\d+)?$/.test(t)) return { ok: false }
  const n = Number(t)
  return n > 0 && n <= MAX_CLOSE_AFTER_HOURS ? { ok: true, hours: n } : { ok: false }
}

const when = (t: number) => new Date(t).toLocaleString()

/** What the open state means in words, for the admin. */
export function describeOpen(
  state: OpenState,
  manual: ManualState,
  windows: QuizWindow[],
  now: number,
): { open: boolean; headline: string; detail: string | null } {
  if (state.source === 'manual') {
    if (state.open) {
      return {
        open: true,
        headline: 'Open (switched on by hand)',
        detail:
          manual.until !== null
            ? `Closes automatically at ${when(manual.until)}.`
            : 'Stays open until you close it, or until the next window starts.',
      }
    }
    return {
      open: false,
      headline: 'Closed (switched off by hand)',
      detail: 'Stays closed until you clear the switch, or until the next window starts.',
    }
  }
  if (state.source === 'window') {
    const w = windows.find((x) => x.id === state.windowId)
    return {
      open: true,
      headline: `Open now: ${w?.label ?? 'scheduled window'}`,
      detail: w ? `This window ends at ${when(w.endAt)}.` : null,
    }
  }
  const next = windows
    .filter((w) => w.startAt > now)
    .sort((a, b) => a.startAt - b.startAt || (a.id < b.id ? -1 : 1))[0]
  return {
    open: false,
    headline: 'Closed',
    detail: next ? `Next window: ${next.label ?? 'unnamed'} opens ${when(next.startAt)}.` : null,
  }
}

const MESSAGES: Record<string, string> = {
  window_invalid: 'The end must be after the start.',
  label_too_long: 'The label is too long (100 characters at most).',
  id_invalid: 'The window id is not valid.',
  close_after_invalid: 'Enter a number of hours above 0, up to 720.',
  state_invalid: 'Choose open, closed or clear.',
  window_not_found: 'This window no longer exists.',
  required: 'This field is required.',
}

/** Readable text for every error code the windows and manual-switch callables can return. */
export function linkMessage(code: string): string {
  return MESSAGES[code] ?? questionMessage(code)
}
