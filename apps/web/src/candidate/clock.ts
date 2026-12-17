/**
 * Countdown maths. The deadline is a server instant; the phone's clock may be off, so every server
 * response carries `serverNow` and we remember `serverNow − Date.now()` from the latest one.
 */
export type ServerClock = {
  /**
   * Record the `serverNow` of a response. `sentAt`/`receivedAt` are the phone's Date.now() around the
   * request (both default to now); the server stamped the response about midway between them.
   */
  sync(serverNow: number, sentAt?: number, receivedAt?: number): void
  offset(): number
  /** Server-time "now" as best we know it. */
  now(): number
  /** Milliseconds until `deadlineAt`, never negative. */
  remainingMs(deadlineAt: number): number
}

export function createServerClock(): ServerClock {
  let offset = 0
  /** Round trip of the estimate in `offset`; Infinity = none yet. */
  let rtt = Infinity
  const SLOW_MS = 3000
  const now = () => Date.now() + offset
  return {
    sync: (serverNow, sentAt, receivedAt) => {
      const received = receivedAt ?? Date.now()
      const sent = sentAt ?? received
      const trip = Math.max(0, received - sent)
      if (trip > SLOW_MS && trip > rtt) return // keep the estimate from a faster response
      offset = serverNow - (sent + received) / 2
      rtt = trip
    },
    offset: () => offset,
    now,
    remainingMs: (deadlineAt) => Math.max(0, deadlineAt - now()),
  }
}

/** "m:ss", rounding a partial second up so the display hits 0:00 only at the deadline. */
export function formatRemaining(ms: number): string {
  const total = Math.ceil(Math.max(0, ms) / 1000)
  const m = Math.floor(total / 60)
  const s = total % 60
  return `${m}:${String(s).padStart(2, '0')}`
}
