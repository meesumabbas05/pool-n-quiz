import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { ApiError } from '../admin/api-error.js'
import { attachTabListeners, createTabEventQueue, createTabTracker, type TabEvent } from './tabs.js'

describe('tab tracker pairing (E5)', () => {
  let now = 0
  const events: TabEvent[] = []
  const make = () =>
    createTabTracker(
      (e) => events.push(e),
      () => now,
    )
  beforeEach(() => {
    now = 1000
    events.length = 0
  })

  it('one hidden/visible pair is one event', () => {
    const tr = make()
    tr.leave()
    now = 4000
    tr.back()
    expect(events).toEqual([{ leftAt: 1000, returnedAt: 4000 }])
  })

  it('blur + hidden then visible + focus counts once, with the first leave and the first return', () => {
    const tr = make()
    tr.leave() // blur
    now = 1200
    tr.leave() // visibilitychange hidden
    now = 5000
    tr.back() // visible
    now = 5100
    tr.back() // focus
    expect(events).toEqual([{ leftAt: 1000, returnedAt: 5000 }])
  })

  it('a return without a leave is ignored; later pairs are separate events', () => {
    const tr = make()
    tr.back()
    expect(events).toEqual([])
    tr.leave()
    now = 2000
    tr.back()
    now = 3000
    tr.leave()
    now = 3500
    tr.back()
    expect(events).toEqual([
      { leftAt: 1000, returnedAt: 2000 },
      { leftAt: 3000, returnedAt: 3500 },
    ])
  })

  it('reset forgets a leave in progress', () => {
    const tr = make()
    tr.leave()
    tr.reset()
    tr.back()
    expect(events).toEqual([])
  })
})

describe('DOM listeners', () => {
  it('map visibilitychange/blur to leave and visible/focus to back, and detach cleanly', () => {
    const calls: string[] = []
    const tracker = {
      leave: () => calls.push('leave'),
      back: () => calls.push('back'),
      reset: () => {},
    }
    let hidden = false
    Object.defineProperty(document, 'hidden', { configurable: true, get: () => hidden })
    const detach = attachTabListeners(document, window, tracker)
    window.dispatchEvent(new Event('blur'))
    hidden = true
    document.dispatchEvent(new Event('visibilitychange'))
    hidden = false
    document.dispatchEvent(new Event('visibilitychange'))
    window.dispatchEvent(new Event('focus'))
    expect(calls).toEqual(['leave', 'leave', 'back', 'back'])
    detach()
    window.dispatchEvent(new Event('blur'))
    expect(calls).toHaveLength(4)
  })
})

describe('tab event queue', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  const ev = (n: number): TabEvent => ({ leftAt: n, returnedAt: n + 1 })
  const net = () => new ApiError('unavailable')

  it('sends events in order, one at a time', async () => {
    const sent: number[] = []
    let release: (() => void) | undefined
    const send = vi.fn((e: TabEvent) => {
      sent.push(e.leftAt)
      return new Promise<{ autoSubmitted: boolean }>((res) => {
        release = () => res({ autoSubmitted: false })
      })
    })
    const q = createTabEventQueue({ send, onAutoSubmitted: () => {}, onFatal: () => {} })
    q.push(ev(1))
    q.push(ev(2))
    expect(sent).toEqual([1]) // second waits for the first
    release!()
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toEqual([1, 2])
  })

  it('retries a failed send with backoff, keeping order, then continues', async () => {
    const sent: number[] = []
    let fail = 2
    const send = vi.fn(async (e: TabEvent) => {
      sent.push(e.leftAt)
      if (e.leftAt === 1 && fail-- > 0) throw net()
      return { autoSubmitted: false }
    })
    const q = createTabEventQueue({ send, onAutoSubmitted: () => {}, onFatal: () => {} })
    q.push(ev(1))
    q.push(ev(2))
    await vi.advanceTimersByTimeAsync(0)
    expect(sent).toEqual([1])
    await vi.advanceTimersByTimeAsync(500)
    expect(sent).toEqual([1, 1])
    await vi.advanceTimersByTimeAsync(1000)
    expect(sent).toEqual([1, 1, 1, 2])
    expect(q.size()).toBe(0)
  })

  it('passes the submission ID of an auto-submit on', async () => {
    const onAuto = vi.fn()
    const send = vi.fn(async () => ({ autoSubmitted: true, submissionId: 'ABCD-2345' }))
    const q = createTabEventQueue({ send, onAutoSubmitted: onAuto, onFatal: () => {} })
    q.push(ev(1))
    await vi.advanceTimersByTimeAsync(0)
    expect(onAuto).toHaveBeenCalledWith('ABCD-2345')
  })

  it('reports autoSubmitted and stops sending', async () => {
    const onAuto = vi.fn()
    const send = vi.fn(async () => ({ autoSubmitted: true }))
    const q = createTabEventQueue({ send, onAutoSubmitted: onAuto, onFatal: () => {} })
    q.push(ev(1))
    q.push(ev(2))
    await vi.advanceTimersByTimeAsync(0)
    expect(onAuto).toHaveBeenCalledTimes(1)
    expect(send).toHaveBeenCalledTimes(1)
    q.push(ev(3))
    expect(send).toHaveBeenCalledTimes(1)
  })

  it('drops the queue on a non-retryable error such as attempt_finished', async () => {
    const onFatal = vi.fn()
    const send = vi.fn(async () => {
      throw new ApiError('attempt_finished')
    })
    const q = createTabEventQueue({ send, onAutoSubmitted: () => {}, onFatal })
    q.push(ev(1))
    q.push(ev(2))
    await vi.advanceTimersByTimeAsync(5000)
    expect(onFatal).toHaveBeenCalledWith('attempt_finished')
    expect(send).toHaveBeenCalledTimes(1)
    expect(q.size()).toBe(0)
  })

  it('stop() cancels pending retries', async () => {
    const send = vi.fn(async () => {
      throw net()
    })
    const q = createTabEventQueue({ send, onAutoSubmitted: () => {}, onFatal: () => {} })
    q.push(ev(1))
    await vi.advanceTimersByTimeAsync(0)
    q.stop()
    await vi.advanceTimersByTimeAsync(10_000)
    expect(send).toHaveBeenCalledTimes(1)
  })

  describe('flush (E7.6)', () => {
    it('resolves at once when nothing is queued', async () => {
      const q = createTabEventQueue({
        send: async () => ({ autoSubmitted: false }),
        onAutoSubmitted: () => {},
        onFatal: () => {},
      })
      await expect(q.flush(5000)).resolves.toBeUndefined()
    })

    it('resolves once every queued event has been sent, in order', async () => {
      const sent: number[] = []
      const q = createTabEventQueue({
        send: async (e) => {
          sent.push(e.leftAt)
          return { autoSubmitted: false }
        },
        onAutoSubmitted: () => {},
        onFatal: () => {},
      })
      q.push(ev(1))
      q.push(ev(2))
      let done = false
      void q.flush(5000).then(() => (done = true))
      await vi.advanceTimersByTimeAsync(0)
      expect(sent).toEqual([1, 2])
      expect(done).toBe(true)
    })

    it('waits through retries, but gives up after maxMs', async () => {
      const send = vi.fn(async () => {
        throw net()
      })
      const q = createTabEventQueue({ send, onAutoSubmitted: () => {}, onFatal: () => {} })
      q.push(ev(1))
      let done = false
      void q.flush(2000).then(() => (done = true))
      await vi.advanceTimersByTimeAsync(1999)
      expect(done).toBe(false)
      await vi.advanceTimersByTimeAsync(1)
      expect(done).toBe(true)
      expect(q.size()).toBe(1) // still queued for later
      q.stop()
    })

    it('resolves when the queue is stopped or dropped', async () => {
      const q = createTabEventQueue({
        send: async () => {
          throw net()
        },
        onAutoSubmitted: () => {},
        onFatal: () => {},
      })
      q.push(ev(1))
      let done = false
      void q.flush(60_000).then(() => (done = true))
      await vi.advanceTimersByTimeAsync(0)
      q.stop()
      await vi.advanceTimersByTimeAsync(0)
      expect(done).toBe(true)
    })
  })
})
