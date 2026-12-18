import { describe, expect, it } from 'vitest'
import { MAX_RATE_LIMIT_RETRIES, isRetryableSave, rateLimitDelay, retryDelay } from './retry.js'

describe('retry schedule (E4)', () => {
  it('backs off 0.5 s, 1 s, 2 s, then every 3 s', () => {
    expect([0, 1, 2, 3, 4, 10].map(retryDelay)).toEqual([500, 1000, 2000, 3000, 3000, 3000])
  })

  it('retries network-ish failures only', () => {
    for (const code of ['unavailable', 'deadline-exceeded', 'internal', 'rate_limited', 'busy']) {
      expect(isRetryableSave(code), code).toBe(true)
    }
    for (const code of [
      'deadline_passed',
      'attempt_finished',
      'bad_token',
      'not_current_question',
      'selected_invalid',
      'unknown-thing',
    ]) {
      expect(isRetryableSave(code), code).toBe(false)
    }
  })

  it('rate-limit delay is a random 3–8 s, at most 5 retries', () => {
    expect(rateLimitDelay(() => 0)).toBe(3000)
    expect(rateLimitDelay(() => 0.5)).toBe(5500)
    expect(rateLimitDelay(() => 0.999999)).toBeLessThan(8000)
    expect(MAX_RATE_LIMIT_RETRIES).toBe(5)
  })
})
