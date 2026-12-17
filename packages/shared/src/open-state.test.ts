import { describe, expect, it } from 'vitest'
import { resolveOpenState } from './open-state.js'
import type { ManualState, QuizWindow } from './types.js'

const none: ManualState = { state: null, until: null, setAt: null }
const w = (id: string, startAt: number, endAt: number): QuizWindow => ({ id, startAt, endAt })

describe('resolveOpenState: windows only', () => {
  const windows = [w('w1', 100, 200), w('w2', 300, 400)]

  it('is none with no windows', () => {
    expect(resolveOpenState(none, [], 150)).toEqual({ open: false, windowId: null, source: 'none' })
  })
  it('opens at startAt (inclusive) and closes at endAt (exclusive)', () => {
    expect(resolveOpenState(none, windows, 99).open).toBe(false)
    expect(resolveOpenState(none, windows, 100)).toEqual({
      open: true,
      windowId: 'w1',
      source: 'window',
    })
    expect(resolveOpenState(none, windows, 199).windowId).toBe('w1')
    expect(resolveOpenState(none, windows, 200)).toEqual({
      open: false,
      windowId: null,
      source: 'none',
    })
  })
  it('handles a gap between windows and the second window', () => {
    expect(resolveOpenState(none, windows, 250).open).toBe(false)
    expect(resolveOpenState(none, windows, 300).windowId).toBe('w2')
    expect(resolveOpenState(none, windows, 400).open).toBe(false)
  })
  it('overlapping windows: latest startAt wins', () => {
    const ov = [w('a', 100, 500), w('b', 200, 300)]
    expect(resolveOpenState(none, ov, 250).windowId).toBe('b')
    expect(resolveOpenState(none, ov, 350).windowId).toBe('a')
  })
  it('same startAt: lowest id wins', () => {
    const ov = [w('z', 100, 200), w('a', 100, 200), w('m', 100, 200)]
    expect(resolveOpenState(none, ov, 150).windowId).toBe('a')
  })
  it('ignores zero-length windows', () => {
    expect(resolveOpenState(none, [w('x', 100, 100)], 100).open).toBe(false)
  })
})

describe('resolveOpenState: manual override', () => {
  const windows = [w('w1', 1000, 2000), w('w2', 3000, 4000)]

  it('manual open outside any window', () => {
    const m: ManualState = { state: 'open', until: null, setAt: 100 }
    expect(resolveOpenState(m, windows, 500)).toEqual({
      open: true,
      windowId: null,
      source: 'manual',
    })
  })
  it('is not in force before setAt', () => {
    const m: ManualState = { state: 'open', until: null, setAt: 100 }
    expect(resolveOpenState(m, windows, 99)).toEqual({
      open: false,
      windowId: null,
      source: 'none',
    })
  })
  it('in force exactly at setAt', () => {
    const m: ManualState = { state: 'open', until: null, setAt: 100 }
    expect(resolveOpenState(m, windows, 100).source).toBe('manual')
  })
  it('manual open expires at `until` (exclusive)', () => {
    const m: ManualState = { state: 'open', until: 600, setAt: 100 }
    expect(resolveOpenState(m, windows, 599).source).toBe('manual')
    expect(resolveOpenState(m, windows, 600)).toEqual({
      open: false,
      windowId: null,
      source: 'none',
    })
  })
  it('manual closed expires at `until` and a current window then applies', () => {
    const m: ManualState = { state: 'closed', until: 1500, setAt: 1100 }
    expect(resolveOpenState(m, windows, 1200)).toEqual({
      open: false,
      windowId: null,
      source: 'manual',
    })
    expect(resolveOpenState(m, windows, 1500)).toEqual({
      open: true,
      windowId: 'w1',
      source: 'window',
    })
  })
  it('manual state expires at the first window start strictly after setAt', () => {
    const m: ManualState = { state: 'closed', until: null, setAt: 100 }
    expect(resolveOpenState(m, windows, 999)).toEqual({
      open: false,
      windowId: null,
      source: 'manual',
    })
    // window w1 starts at 1000: manual no longer applies, window opens
    expect(resolveOpenState(m, windows, 1000)).toEqual({
      open: true,
      windowId: 'w1',
      source: 'window',
    })
    // and it does not come back after the window ends
    expect(resolveOpenState(m, windows, 2500)).toEqual({
      open: false,
      windowId: null,
      source: 'none',
    })
  })
  it('manual open lasts until the next window start, with no until', () => {
    const m: ManualState = { state: 'open', until: null, setAt: 2500 }
    expect(resolveOpenState(m, windows, 2999).source).toBe('manual')
    expect(resolveOpenState(m, windows, 3000).source).toBe('window')
  })
  it('a window starting exactly at setAt does not expire the manual state', () => {
    const m: ManualState = { state: 'closed', until: null, setAt: 1000 }
    expect(resolveOpenState(m, windows, 1500)).toEqual({
      open: false,
      windowId: null,
      source: 'manual',
    })
    // next window after setAt is w2 at 3000
    expect(resolveOpenState(m, windows, 3000).source).toBe('window')
  })
  it('manual open inside a window reports that window id', () => {
    const m: ManualState = { state: 'open', until: null, setAt: 1100 }
    expect(resolveOpenState(m, windows, 1500)).toEqual({
      open: true,
      windowId: 'w1',
      source: 'manual',
    })
  })
  it('manual closed inside a window wins until it expires, windowId null', () => {
    const m: ManualState = { state: 'closed', until: 1800, setAt: 1100 }
    expect(resolveOpenState(m, windows, 1500)).toEqual({
      open: false,
      windowId: null,
      source: 'manual',
    })
    expect(resolveOpenState(m, windows, 1800).source).toBe('window')
  })
  it('uses the earlier of until and next window start', () => {
    const early: ManualState = { state: 'open', until: 500, setAt: 100 }
    expect(resolveOpenState(early, windows, 600).source).toBe('none')
    const late: ManualState = { state: 'open', until: 9000, setAt: 100 }
    expect(resolveOpenState(late, windows, 1000).source).toBe('window')
  })
  it('window order in the input does not matter', () => {
    const m: ManualState = { state: 'closed', until: null, setAt: 100 }
    const shuffled = [w('w2', 3000, 4000), w('w1', 1000, 2000)]
    expect(resolveOpenState(m, shuffled, 1000).source).toBe('window')
  })
  it('a manual state with null state is ignored', () => {
    expect(resolveOpenState({ state: null, until: 5, setAt: 1 }, windows, 1500).source).toBe(
      'window',
    )
  })
  it('manual state with no setAt is in force until `until`', () => {
    const m: ManualState = { state: 'open', until: 700, setAt: null }
    expect(resolveOpenState(m, windows, 600).source).toBe('manual')
    expect(resolveOpenState(m, windows, 700).source).toBe('none')
  })
})
