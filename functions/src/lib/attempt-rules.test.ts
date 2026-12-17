import { describe, expect, it } from 'vitest'
import {
  applyTabEvent,
  canonicalIndex,
  GRACE_MS,
  isOverdue,
  makeAttemptId,
  newAttemptToken,
  parseAttemptId,
  timeTakenSec,
  tokenMatches,
  hashToken,
} from './attempt-rules.js'

describe('tokens', () => {
  it('generates distinct url-safe tokens and compares them through a SHA-256 hash', () => {
    const a = newAttemptToken()
    const b = newAttemptToken()
    expect(a).not.toBe(b)
    expect(a).toMatch(/^[A-Za-z0-9_-]{43}$/)
    const h = hashToken(a)
    expect(h).toMatch(/^[0-9a-f]{64}$/)
    expect(h).not.toContain(a)
    expect(tokenMatches(h, a)).toBe(true)
    expect(tokenMatches(h, b)).toBe(false)
  })

  it('never throws on a missing or odd stored hash', () => {
    for (const bad of [undefined, null, 5, {}, '', 'zz', 'a'.repeat(64)]) {
      expect(tokenMatches(bad, 'tok')).toBe(false)
    }
  })
})

describe('attempt ids', () => {
  it('embeds the quiz id so a callable can find the attempt from the id alone', () => {
    const id = makeAttemptId('quiz1', 'AUTOID')
    expect(id).toBe('quiz1.AUTOID')
    expect(parseAttemptId(id)).toEqual({ quizId: 'quiz1' })
    expect(parseAttemptId('my.quiz.AUTOID')).toEqual({ quizId: 'my.quiz' })
  })
  it('rejects ids that cannot name an attempt', () => {
    for (const bad of [
      '',
      'nodot',
      '.x',
      'x.',
      'a/b.c',
      'q.a/b',
      '..a', // quiz id '.'
      '__x__.y', // reserved quiz id
      'a.__z__', // reserved attempt id
      'a. b',
      `${'q'.repeat(101)}.a`,
    ]) {
      expect(parseAttemptId(bad)).toBeNull()
    }
  })
})

describe('isOverdue', () => {
  it('is true only strictly after deadline + 10 s', () => {
    expect(GRACE_MS).toBe(10_000)
    expect(isOverdue(1000, 1000 + GRACE_MS)).toBe(false)
    expect(isOverdue(1000, 1000 + GRACE_MS + 1)).toBe(true)
    expect(isOverdue(1000, 0)).toBe(false)
  })
})

describe('timeTakenSec', () => {
  it('rounds up and is capped at the duration', () => {
    expect(timeTakenSec(0, 1, 100)).toBe(1)
    expect(timeTakenSec(0, 1000, 100)).toBe(1)
    expect(timeTakenSec(0, 1001, 100)).toBe(2)
    expect(timeTakenSec(0, 99_000, 100)).toBe(99)
    expect(timeTakenSec(0, 105_000, 100)).toBe(100)
  })
  it('is never negative', () => {
    expect(timeTakenSec(5000, 1000, 100)).toBe(0)
  })
})

describe('canonicalIndex', () => {
  const order = [2, 0, 1]
  it('maps a display index to the canonical index; null stays null', () => {
    expect(canonicalIndex(order, 0)).toBe(2)
    expect(canonicalIndex(order, 2)).toBe(1)
    expect(canonicalIndex(order, null)).toBeNull()
  })
  it('flags anything that is not a valid display index', () => {
    for (const bad of [3, -1, 1.5, '1', undefined, NaN, {}, true]) {
      expect(canonicalIndex(order, bad)).toBe('invalid')
    }
  })
})

describe('applyTabEvent', () => {
  const start = { tabEvents: [], tabSwitchCount: 0, tabAwayMs: 0 }
  it('appends the event and adds the away time', () => {
    const r = applyTabEvent(start, { leftAt: 1000, returnedAt: 4000 }, 600)
    expect(r).toEqual({
      tabEvents: [{ leftAt: 1000, returnedAt: 4000, awayMs: 3000 }],
      tabSwitchCount: 1,
      tabAwayMs: 3000,
    })
  })
  it('clamps negative away time to 0 and caps it at the duration', () => {
    expect(applyTabEvent(start, { leftAt: 5000, returnedAt: 1000 }, 600).tabAwayMs).toBe(0)
    const r = applyTabEvent(start, { leftAt: 0, returnedAt: 9e12 }, 600)
    expect(r.tabEvents[0]!.awayMs).toBe(600_000)
    expect(r.tabAwayMs).toBe(600_000)
  })
  it('stores at most 200 events but keeps counting', () => {
    let s = start as ReturnType<typeof applyTabEvent>
    for (let i = 0; i < 205; i++) s = applyTabEvent(s, { leftAt: i, returnedAt: i + 10 }, 600)
    expect(s.tabEvents).toHaveLength(200)
    expect(s.tabSwitchCount).toBe(205)
    expect(s.tabAwayMs).toBe(2050)
  })
})
