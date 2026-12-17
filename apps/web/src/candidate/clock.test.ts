import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createServerClock, formatRemaining } from './clock.js'

describe('server clock', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(1_000_000)
  })
  afterEach(() => vi.useRealTimers())

  it('without a sync the offset is zero', () => {
    const c = createServerClock()
    expect(c.remainingMs(1_060_000)).toBe(60_000)
  })

  it('corrects for a phone clock that is behind the server', () => {
    const c = createServerClock()
    c.sync(1_300_000) // server says it is 300 s later than the phone thinks
    expect(c.offset()).toBe(300_000)
    expect(c.remainingMs(1_600_000)).toBe(300_000)
    vi.advanceTimersByTime(10_000)
    expect(c.remainingMs(1_600_000)).toBe(290_000)
  })

  it('corrects for a phone clock that is ahead, and the latest response wins', () => {
    const c = createServerClock()
    c.sync(900_000)
    expect(c.remainingMs(960_000)).toBe(60_000)
    c.sync(1_000_000)
    expect(c.remainingMs(1_060_000)).toBe(60_000)
  })

  it('uses the request midpoint: serverNow − (sentAt + receivedAt) / 2', () => {
    const c = createServerClock()
    // request sent at phone 1_000_000, answered at 1_002_000; the server stamped 1_500_000
    c.sync(1_500_000, 1_000_000, 1_002_000)
    expect(c.offset()).toBe(499_000)
  })

  it('a response with a round trip over 3 s does not replace an estimate from a faster one', () => {
    const c = createServerClock()
    c.sync(1_300_000, 1_000_000, 1_000_400) // rtt 400 ms
    const good = c.offset()
    c.sync(1_900_000, 1_000_000, 1_004_000) // rtt 4 s, wildly different
    expect(c.offset()).toBe(good)
    c.sync(1_310_000, 1_000_000, 1_000_300) // a fast one still replaces
    expect(c.offset()).toBe(1_310_000 - 1_000_150)
  })

  it('a slow response is used when there is no estimate yet, and a faster one then replaces it', () => {
    const c = createServerClock()
    c.sync(1_300_000, 1_000_000, 1_004_000)
    expect(c.offset()).toBe(1_300_000 - 1_002_000)
    c.sync(1_300_000, 1_000_000, 1_000_100)
    expect(c.offset()).toBe(1_300_000 - 1_000_050)
  })

  it('never reports negative time', () => {
    const c = createServerClock()
    expect(c.remainingMs(500)).toBe(0)
  })
})

describe('formatRemaining', () => {
  it('formats m:ss, rounding partial seconds up', () => {
    expect(formatRemaining(61_000)).toBe('1:01')
    expect(formatRemaining(60_001)).toBe('1:01')
    expect(formatRemaining(9_000)).toBe('0:09')
    expect(formatRemaining(0)).toBe('0:00')
    expect(formatRemaining(-5)).toBe('0:00')
    expect(formatRemaining(3_600_000)).toBe('60:00')
  })
})
