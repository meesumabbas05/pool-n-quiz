import { toApiError } from '../admin/api-error.js'
import { isRetryableSave, retryDelay } from './retry.js'

/** Client-clock epoch ms, as `logTabEvent` takes them. */
export type TabEvent = { leftAt: number; returnedAt: number }

export type TabTracker = { leave(): void; back(): void; reset(): void }

/**
 * Pairs leave/return signals into events. Leaving can be signalled twice (blur and hidden) and so can
 * returning (visible and focus): only the first leave and the first return after it count.
 */
export function createTabTracker(
  emit: (e: TabEvent) => void,
  now: () => number = Date.now,
): TabTracker {
  let leftAt: number | null = null
  return {
    leave() {
      if (leftAt === null) leftAt = now()
    },
    back() {
      if (leftAt === null) return
      const e = { leftAt, returnedAt: now() }
      leftAt = null
      emit(e)
    },
    reset() {
      leftAt = null
    },
  }
}

/** Wires the browser events to a tracker; returns the detach function. */
export function attachTabListeners(doc: Document, win: Window, tracker: TabTracker): () => void {
  const onVisibility = () => (doc.hidden ? tracker.leave() : tracker.back())
  const onBlur = () => tracker.leave()
  const onFocus = () => tracker.back()
  doc.addEventListener('visibilitychange', onVisibility)
  win.addEventListener('blur', onBlur)
  win.addEventListener('focus', onFocus)
  return () => {
    doc.removeEventListener('visibilitychange', onVisibility)
    win.removeEventListener('blur', onBlur)
    win.removeEventListener('focus', onFocus)
  }
}

export type TabEventQueue = {
  push(e: TabEvent): void
  size(): number
  /** Resolves when the queue is empty (or stopped), or after `maxMs`, whichever comes first. */
  flush(maxMs: number): Promise<void>
  stop(): void
}

/**
 * Sends events strictly in order, one at a time. A retryable failure keeps the event at the head and
 * retries with the save backoff; any other error drops the queue (the attempt is over or the token is
 * bad, so the events are moot).
 */
export function createTabEventQueue(opts: {
  send: (e: TabEvent) => Promise<{ autoSubmitted: boolean; submissionId?: string | null }>
  /** The attempt was auto-submitted; `submissionId` is the one the server reported (null: an old attempt). */
  onAutoSubmitted: (submissionId?: string | null) => void
  onFatal: (code: string) => void
}): TabEventQueue {
  const queue: TabEvent[] = []
  let busy = false
  let stopped = false
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const waiters = new Set<() => void>()
  const settleWaiters = () => {
    if (busy || queue.length > 0) return
    for (const w of [...waiters]) w()
  }

  const pump = async (): Promise<void> => {
    if (busy || stopped) return
    const head = queue[0]
    if (!head) return settleWaiters()
    busy = true
    try {
      const res = await opts.send(head)
      if (stopped) return
      queue.shift()
      failures = 0
      busy = false
      if (res.autoSubmitted) {
        stopped = true
        queue.length = 0
        opts.onAutoSubmitted(res.submissionId)
        return
      }
      void pump()
    } catch (err) {
      busy = false
      if (stopped) return
      const code = toApiError(err).code
      if (isRetryableSave(code)) {
        timer = setTimeout(() => void pump(), retryDelay(failures++))
      } else {
        stopped = true
        queue.length = 0
        opts.onFatal(code)
        settleWaiters()
      }
    }
  }

  return {
    push(e) {
      if (stopped) return
      queue.push(e)
      void pump()
    },
    size: () => queue.length,
    flush(maxMs) {
      if (stopped || (!busy && queue.length === 0) || maxMs <= 0) return Promise.resolve()
      return new Promise<void>((resolve) => {
        const finish = () => {
          clearTimeout(t)
          waiters.delete(finish)
          resolve()
        }
        const t = setTimeout(finish, maxMs)
        waiters.add(finish)
      })
    },
    stop() {
      stopped = true
      queue.length = 0
      clearTimeout(timer)
      busy = false
      settleWaiters()
    },
  }
}
