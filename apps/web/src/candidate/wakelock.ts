type Sentinel = { released: boolean; release(): Promise<void> }
type WakeNavigator = { wakeLock?: { request(type: 'screen'): Promise<Sentinel> } }
type WakeDocument = Pick<Document, 'addEventListener' | 'removeEventListener' | 'visibilityState'>

export type WakeLock = { acquire(): Promise<void>; release(): Promise<void> }

/**
 * Holds a screen wake lock while wanted (E7.7), so the screen turning off by itself is not mistaken
 * for leaving the page. The browser drops the lock when the page is hidden, so it is requested again
 * when the page becomes visible. Does nothing where the API is missing or the request is refused.
 */
export function createWakeLock(
  nav: WakeNavigator = navigator as WakeNavigator,
  doc: WakeDocument = document,
): WakeLock {
  let wanted = false
  let sentinel: Sentinel | null = null
  /** The request that is on its way, so a second one is never sent and a late result is not lost. */
  let inflight: Promise<void> | null = null

  const request = (): Promise<void> => {
    if (inflight) return inflight
    if (!nav.wakeLock || (sentinel && !sentinel.released)) return Promise.resolve()
    const wakeLock = nav.wakeLock
    inflight = (async () => {
      try {
        const got = await wakeLock.request('screen')
        if (wanted) sentinel = got
        else await got.release().catch(() => {}) // released while the request was pending
      } catch {
        sentinel = null // refused (battery saver, no permission): the quiz works without it
      } finally {
        inflight = null
      }
    })()
    return inflight
  }
  const onVisible = () => {
    if (wanted && doc.visibilityState === 'visible') void request()
  }

  return {
    async acquire() {
      if (wanted) return
      wanted = true
      doc.addEventListener('visibilitychange', onVisible)
      await request()
    },
    async release() {
      if (!wanted) return
      wanted = false
      doc.removeEventListener('visibilitychange', onVisible)
      const s = sentinel
      sentinel = null
      try {
        await s?.release()
      } catch {
        // already released
      }
      await inflight // a pending request is released by its own continuation
    },
  }
}
