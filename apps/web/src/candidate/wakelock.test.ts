import { describe, expect, it, vi } from 'vitest'
import { createWakeLock } from './wakelock.js'

function fake() {
  const sentinels: { released: boolean; release: () => Promise<void> }[] = []
  const nav = {
    wakeLock: {
      request: vi.fn(async (type: string) => {
        expect(type).toBe('screen')
        const s = {
          released: false,
          release: vi.fn(async () => {
            s.released = true
          }),
        }
        sentinels.push(s)
        return s
      }),
    },
  }
  const listeners = new Map<string, () => void>()
  const doc = {
    visibilityState: 'visible',
    addEventListener: (n: string, fn: () => void) => void listeners.set(n, fn),
    removeEventListener: (n: string) => void listeners.delete(n),
  }
  return { nav, doc, sentinels, listeners }
}

describe('screen wake lock (E7.7)', () => {
  it('acquire requests a screen wake lock once, release lets it go', async () => {
    const { nav, doc, sentinels } = fake()
    const w = createWakeLock(nav as never, doc as never)
    await w.acquire()
    await w.acquire()
    expect(nav.wakeLock.request).toHaveBeenCalledTimes(1)
    await w.release()
    expect(sentinels[0]!.released).toBe(true)
  })

  it('re-acquires when the page becomes visible again (the browser drops it when hidden)', async () => {
    const { nav, doc, sentinels, listeners } = fake()
    const w = createWakeLock(nav as never, doc as never)
    await w.acquire()
    sentinels[0]!.released = true // the browser released it while hidden
    listeners.get('visibilitychange')!()
    await Promise.resolve()
    await Promise.resolve()
    expect(nav.wakeLock.request).toHaveBeenCalledTimes(2)
  })

  it('does not re-acquire after release, and removes its listener', async () => {
    const { nav, doc, listeners } = fake()
    const w = createWakeLock(nav as never, doc as never)
    await w.acquire()
    await w.release()
    expect(listeners.has('visibilitychange')).toBe(false)
    expect(nav.wakeLock.request).toHaveBeenCalledTimes(1)
  })

  it('works without the API, and survives a rejected request', async () => {
    const none = createWakeLock({} as never, fake().doc as never)
    await expect(none.acquire()).resolves.toBeUndefined()
    await expect(none.release()).resolves.toBeUndefined()
    const { doc } = fake()
    const denied = createWakeLock(
      { wakeLock: { request: vi.fn(async () => Promise.reject(new Error('denied'))) } } as never,
      doc as never,
    )
    await expect(denied.acquire()).resolves.toBeUndefined()
  })
})
