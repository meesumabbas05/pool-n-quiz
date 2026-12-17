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
