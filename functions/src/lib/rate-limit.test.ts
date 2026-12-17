import { describe, expect, it } from 'vitest'
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https'
import {
  ANSWER_LIMIT_DEFAULT,
  START_LIMIT_DEFAULT,
  answerLimit,
  bucketId,
  clientIp,
  hashIp,
  SHARDS_DEFAULT,
  attemptRatePatch,
  limitFromEnv,
  limitStart,
  perShardLimit,
  shardBucketId,
  shardCount,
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

describe('start counter shards (D5)', () => {
  it('defaults to 10 shards and reads RATE_LIMIT_SHARDS', () => {
    expect(SHARDS_DEFAULT).toBe(10)
    expect(shardCount({})).toBe(10)
    expect(shardCount({ RATE_LIMIT_SHARDS: '4' })).toBe(4)
    expect(shardCount({ RATE_LIMIT_SHARDS: '0' })).toBe(10)
  })
  it('gives each shard ceil(limit / N)', () => {
    expect(perShardLimit(300, 10)).toBe(30)
    expect(perShardLimit(301, 10)).toBe(31)
    expect(perShardLimit(3, 10)).toBe(1)
    expect(perShardLimit(5, 1)).toBe(5)
  })
  it('names a shard after the minute bucket', () => {
    expect(shardBucketId('start', 'abc', 60_000, 7)).toBe('start_abc_1_7')
  })
})

describe('limitStart', () => {
  const req = {
    rawRequest: { headers: { 'x-forwarded-for': '1.2.3.4' } },
  } as unknown as CallableRequest<unknown>
  const okTx = { get: async () => ({ get: () => 0, ref: {} }), set: () => undefined }

  it('counts on the picked shard against the per-shard limit', async () => {
    const seen: unknown[] = []
    await limitStart(req, 0, {
      limit: 300,
      shards: 10,
      pick: (n) => {
        expect(n).toBe(10)
        return 3
      },
      runTransaction: async (fn) => {
        await fn({
          get: async (ref: { path: string }) => {
            seen.push(ref.path)
            return { get: () => 29, ref }
          },
          set: (_ref: unknown, v: { count: number }) => seen.push(v.count),
        } as never)
      },
    })
    expect(String(seen[0])).toMatch(/^rateLimits\/start_[0-9a-f]{32}_0_3$/)
    expect(seen[1]).toBe(30)
  })
  it('refuses with rate_limited when the shard is full', async () => {
    await expect(
      limitStart(req, 0, {
        limit: 300,
        shards: 10,
        pick: () => 0,
        runTransaction: async (fn) => {
          await fn({ ...okTx, get: async (ref: unknown) => ({ get: () => 30, ref }) } as never)
        },
      }),
    ).rejects.toMatchObject({ code: 'resource-exhausted', details: { code: 'rate_limited' } })
  })
  it('maps a failing limiter (contention, ABORTED) to rate_limited, never internal', async () => {
    for (const err of [
      Object.assign(new Error('10 ABORTED: too much contention'), { code: 10 }),
      new Error('boom'),
    ]) {
      await expect(
        limitStart(req, 0, {
          runTransaction: async () => {
            throw err
          },
        }),
      ).rejects.toMatchObject({ code: 'resource-exhausted', details: { code: 'rate_limited' } })
    }
  })
  it('lets other HttpsErrors through untouched', async () => {
    const e = new HttpsError('failed-precondition', 'x')
    await expect(
      limitStart(req, 0, {
        runTransaction: async () => {
          throw e
        },
      }),
    ).rejects.toBe(e)
  })
})

describe('attemptRatePatch', () => {
  it('counts within a minute and restarts in the next', () => {
    expect(attemptRatePatch({}, 3, 0)).toEqual({ rateMinute: 0, rateCount: 1 })
    expect(attemptRatePatch({ rateMinute: 0, rateCount: 2 }, 3, 59_999)).toEqual({
      rateMinute: 0,
      rateCount: 3,
    })
    expect(attemptRatePatch({ rateMinute: 0, rateCount: 3 }, 3, 60_000)).toEqual({
      rateMinute: 1,
      rateCount: 1,
    })
  })
  it('throws rate_limited at the limit and ignores odd stored values', () => {
    expect(() => attemptRatePatch({ rateMinute: 0, rateCount: 3 }, 3, 1)).toThrow(
      expect.objectContaining({ code: 'resource-exhausted', details: { code: 'rate_limited' } }),
    )
    expect(attemptRatePatch({ rateMinute: 0, rateCount: 'x' }, 3, 1).rateCount).toBe(1)
  })
})
