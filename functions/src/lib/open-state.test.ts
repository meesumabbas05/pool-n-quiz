import { describe, expect, it } from 'vitest'
import { Timestamp } from 'firebase-admin/firestore'
import { manualFromDoc, windowFromDoc } from './open-state.js'

describe('manualFromDoc', () => {
  it('converts stored timestamps to epoch ms', () => {
    expect(
      manualFromDoc({
        state: 'open',
        setAt: Timestamp.fromMillis(1000),
        until: Timestamp.fromMillis(5000),
      }),
    ).toEqual({ state: 'open', setAt: 1000, until: 5000 })
  })
  it('reads the cleared state and survives anything odd', () => {
    const cleared = { state: null, until: null, setAt: null }
    expect(manualFromDoc(cleared)).toEqual(cleared)
    for (const bad of [
      undefined,
      null,
      5,
      'open',
      [],
      { state: 'weird' },
      { state: 'open', setAt: 'x' },
    ]) {
      const m = manualFromDoc(bad)
      expect(['open', 'closed', null]).toContain(m.state)
    }
    expect(manualFromDoc({ state: 'weird' })).toEqual(cleared)
    expect(manualFromDoc({ state: 'closed', setAt: 'x', until: 3 })).toEqual({
      state: 'closed',
      setAt: null,
      until: null,
    })
  })
})

describe('windowFromDoc', () => {
  it('maps a stored window; a missing label is left out', () => {
    expect(
      windowFromDoc('w1', {
        label: 'Hall',
        startAt: Timestamp.fromMillis(10),
        endAt: Timestamp.fromMillis(20),
      }),
    ).toEqual({ id: 'w1', label: 'Hall', startAt: 10, endAt: 20 })
    expect(
      windowFromDoc('w2', {
        label: null,
        startAt: Timestamp.fromMillis(1),
        endAt: Timestamp.fromMillis(2),
      }),
    ).toEqual({ id: 'w2', startAt: 1, endAt: 2 })
  })
  it('returns null for a malformed window, so it never opens the quiz', () => {
    expect(windowFromDoc('w', {})).toBeNull()
    expect(windowFromDoc('w', { startAt: 1, endAt: 2 })).toBeNull()
  })
})
