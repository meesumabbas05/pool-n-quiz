import { describe, expect, it } from 'vitest'
import {
  ANSWER_LIMIT_DEFAULT,
  START_LIMIT_DEFAULT,
  answerLimit,
  bucketId,
  clientIp,
  hashIp,
  limitFromEnv,
  nextCount,
  startLimit,
} from './rate-limit.js'

describe('limits from the environment', () => {
  it('has the contract defaults', () => {
    expect(START_LIMIT_DEFAULT).toBe(300)
    expect(ANSWER_LIMIT_DEFAULT).toBe(120)
    expect(startLimit({})).toBe(300)
    expect(answerLimit({})).toBe(120)
  })
  it('reads START_RATE_LIMIT_PER_MIN and ANSWER_RATE_LIMIT_PER_MIN', () => {
    expect(startLimit({ START_RATE_LIMIT_PER_MIN: '5' })).toBe(5)
    expect(answerLimit({ ANSWER_RATE_LIMIT_PER_MIN: ' 7 ' })).toBe(7)
  })
  it('falls back to the default for anything that is not a positive integer', () => {
    for (const bad of ['', 'abc', '0', '-3', '1.5', undefined]) {
      expect(limitFromEnv({ X: bad }, 'X', 42)).toBe(42)
    }
  })
})

describe('bucketId', () => {
  it('is per subject and per minute', () => {
    expect(bucketId('start', 'abc', 0)).toBe('start_abc_0')
    expect(bucketId('start', 'abc', 59_999)).toBe('start_abc_0')
    expect(bucketId('start', 'abc', 60_000)).toBe('start_abc_1')
    expect(bucketId('answer', 'abc', 60_000)).not.toBe(bucketId('start', 'abc', 60_000))
  })
})

describe('nextCount', () => {
  it('counts up to the limit and then refuses without counting further', () => {
    expect(nextCount(undefined, 2)).toBe(1)
    expect(nextCount(1, 2)).toBe(2)
    expect(nextCount(2, 2)).toBeNull()
    expect(nextCount(99, 2)).toBeNull()
  })
  it('ignores odd stored values', () => {
    expect(nextCount('x', 2)).toBe(1)
    expect(nextCount(-4, 2)).toBe(1)
  })
})

describe('clientIp', () => {
  it('uses the last X-Forwarded-For entry (the one the front end appended), not a spoofed first one', () => {
    expect(clientIp({ headers: { 'x-forwarded-for': '6.6.6.6, 1.2.3.4' }, ip: '10.0.0.1' })).toBe(
      '1.2.3.4',
    )
    expect(clientIp({ headers: { 'x-forwarded-for': ' 1.2.3.4 ' } })).toBe('1.2.3.4')
  })
  it('falls back to the socket address and then to unknown; never throws', () => {
    expect(clientIp({ headers: {}, ip: '::1' })).toBe('::1')
    expect(clientIp({ headers: {}, socket: { remoteAddress: '9.9.9.9' } })).toBe('9.9.9.9')
    expect(clientIp({})).toBe('unknown')
    expect(clientIp(undefined)).toBe('unknown')
    expect(clientIp({ headers: { 'x-forwarded-for': ['1.1.1.1'] } })).toBe('unknown')
  })
})

describe('hashIp', () => {
  it('is a stable short hex digest that does not contain the address', () => {
    const h = hashIp('203.0.113.9')
    expect(h).toMatch(/^[0-9a-f]{32}$/)
    expect(h).toBe(hashIp('203.0.113.9'))
    expect(h).not.toBe(hashIp('203.0.113.10'))
  })
})
