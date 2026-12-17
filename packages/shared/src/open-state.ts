// Open-state resolver (FR-8 to FR-11): scheduled windows plus a manual override.
import type { ManualState, QuizWindow } from './types.js'

export type OpenState = {
  open: boolean
  windowId: string | null
  source: 'manual' | 'window' | 'none'
}

function currentWindow(windows: QuizWindow[], now: number): QuizWindow | null {
  let best: QuizWindow | null = null
  for (const win of windows) {
    if (!(win.startAt <= now && now < win.endAt)) continue
    if (
      best === null ||
      win.startAt > best.startAt ||
      (win.startAt === best.startAt && win.id < best.id)
    ) {
      best = win
    }
  }
  return best
}

function manualInForce(manual: ManualState, windows: QuizWindow[], now: number): boolean {
  if (manual.state === null) return false
  if (manual.setAt !== null) {
    if (now < manual.setAt) return false
    // Ends when the next window (strictly after setAt) starts.
    const setAt = manual.setAt
    for (const win of windows) {
      if (win.startAt > setAt && now >= win.startAt) return false
    }
  }
  if (manual.until !== null && now >= manual.until) return false
  return true
}

export function resolveOpenState(
  manual: ManualState,
  windows: QuizWindow[],
  now: number,
): OpenState {
  const current = currentWindow(windows, now)
  if (manualInForce(manual, windows, now)) {
    return manual.state === 'open'
      ? { open: true, windowId: current?.id ?? null, source: 'manual' }
      : { open: false, windowId: null, source: 'manual' }
  }
  if (current) return { open: true, windowId: current.id, source: 'window' }
  return { open: false, windowId: null, source: 'none' }
}
