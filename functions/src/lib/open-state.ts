// Reading the open state of a quiz (windows + manual switch) on the server.
import { resolveOpenState, type ManualState, type OpenState, type QuizWindow } from '@quiz/shared'
import { db } from './firebase.js'

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v)

function ms(v: unknown): number | null {
  const t = (v as { toMillis?: () => number } | null)?.toMillis
  if (typeof t !== 'function') return null
  const n = (v as { toMillis: () => number }).toMillis()
  return Number.isFinite(n) ? n : null
}

/** quizzes/{id}.manualState (Timestamps) as the shared ManualState (epoch ms). */
export function manualFromDoc(raw: unknown): ManualState {
  const none = { state: null, until: null, setAt: null } as const
  if (!isObj(raw) || (raw.state !== 'open' && raw.state !== 'closed')) return { ...none }
  return { state: raw.state, setAt: ms(raw.setAt), until: ms(raw.until) }
}

/** A stored window as the shared QuizWindow; null when its times are unusable. */
export function windowFromDoc(id: string, d: Record<string, unknown>): QuizWindow | null {
  const startAt = ms(d.startAt)
  const endAt = ms(d.endAt)
  if (startAt === null || endAt === null) return null
  return typeof d.label === 'string' && d.label !== ''
    ? { id, label: d.label, startAt, endAt }
    : { id, startAt, endAt }
}

export async function loadWindows(quizId: string): Promise<QuizWindow[]> {
  const snap = await db().collection(`quizzes/${quizId}/windows`).get()
  return snap.docs.flatMap((d) => {
    const w = windowFromDoc(d.id, d.data())
    return w ? [w] : []
  })
}

/** Open state of a stored quiz at server time `now`, with the window it falls in. */
export async function openStateOf(
  quizId: string,
  quiz: Record<string, unknown>,
  now: number,
): Promise<OpenState & { window: QuizWindow | null }> {
  const windows = await loadWindows(quizId)
  const state = resolveOpenState(manualFromDoc(quiz.manualState), windows, now)
  return { ...state, window: windows.find((w) => w.id === state.windowId) ?? null }
}
