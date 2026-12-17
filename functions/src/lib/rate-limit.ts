// D5: Firestore-backed fixed-window rate limits (one document per subject per minute).
import { createHash, randomInt } from 'node:crypto'
import { Timestamp, type DocumentSnapshot, type Transaction } from 'firebase-admin/firestore'
import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https'
import { fail } from './errors.js'
import { db } from './firebase.js'

export const START_LIMIT_DEFAULT = 300
export const ANSWER_LIMIT_DEFAULT = 120
const WINDOW_MS = 60_000
/** Counter documents are kept this long past their window (for a Firestore TTL policy). */
const KEEP_MS = 60 * 60_000

type Env = Record<string, string | undefined>

/** A positive integer from the environment, else the default. */
export function limitFromEnv(env: Env, name: string, fallback: number): number {
  const raw = env[name]?.trim()
  if (!raw || !/^\d+$/.test(raw)) return fallback
  const n = Number(raw)
  return n >= 1 ? n : fallback
}

export const SHARDS_DEFAULT = 10
export const shardCount = (env: Env = process.env) =>
  limitFromEnv(env, 'RATE_LIMIT_SHARDS', SHARDS_DEFAULT)

/** Each shard's share of the limit, rounded up so the shards together never allow less. */
export const perShardLimit = (limit: number, shards: number) => Math.ceil(limit / shards)

export const startLimit = (env: Env = process.env) =>
  limitFromEnv(env, 'START_RATE_LIMIT_PER_MIN', START_LIMIT_DEFAULT)
export const answerLimit = (env: Env = process.env) =>
  limitFromEnv(env, 'ANSWER_RATE_LIMIT_PER_MIN', ANSWER_LIMIT_DEFAULT)

export function bucketId(kind: 'start' | 'answer', subject: string, now: number): string {
  return `${kind}_${subject}_${Math.floor(now / WINDOW_MS)}`
}

/** One shard of a subject's per-minute counter: `<bucketId>_<shard>`. */
export function shardBucketId(
  kind: 'start' | 'answer',
  subject: string,
  now: number,
  shard: number,
): string {
  return `${bucketId(kind, subject, now)}_${shard}`
}

/** The count after one more request, or null when the limit is already used up. */
export function nextCount(stored: unknown, limit: number): number | null {
  const count = typeof stored === 'number' && Number.isInteger(stored) && stored > 0 ? stored : 0
  return count >= limit ? null : count + 1
}

type RawLike = {
  headers?: Record<string, unknown>
  ip?: unknown
  socket?: { remoteAddress?: unknown }
}

/**
 * The caller's address. Behind Google's front end the last X-Forwarded-For entry is the
 * address that front end saw; earlier entries are whatever the client sent, so they are
 * ignored (a spoofed header must not dodge the limit). Falls back to the socket address.
 */
export function clientIp(raw: RawLike | undefined): string {
  const xff = raw?.headers?.['x-forwarded-for']
  if (typeof xff === 'string') {
    const parts = xff
      .split(',')
      .map((s) => s.trim())
      .filter((s) => s !== '')
    if (parts.length > 0) return parts[parts.length - 1]!
  }
  if (typeof raw?.ip === 'string' && raw.ip !== '') return raw.ip
  const remote = raw?.socket?.remoteAddress
  return typeof remote === 'string' && remote !== '' ? remote : 'unknown'
}

/** IPs are never stored in the clear. */
export function hashIp(ip: string): string {
  return createHash('sha256').update(ip, 'utf8').digest('hex').slice(0, 32)
}

export const rateRef = (id: string) => db().doc(`rateLimits/${id}`)

export function tooMany() {
  return fail('resource-exhausted', 'rate_limited', 'Too many requests, slow down and try again')
}

/**
 * Counts one request inside a transaction whose reads have already happened (`snap` is the
 * counter document). Over the limit it throws without writing, so a flood cannot turn its
 * own counter into a write hotspot beyond the limit.
 */
export function countInTx(tx: Transaction, snap: DocumentSnapshot, limit: number, now: number) {
  const next = nextCount(snap.get('count'), limit)
  if (next === null) throw tooMany()
  tx.set(snap.ref, {
    count: next,
    expireAt: Timestamp.fromMillis((Math.floor(now / WINDOW_MS) + 1) * WINDOW_MS + KEEP_MS),
  })
}

/**
 * saveAnswer / logTabEvent: the per-attempt counter lives on the attempt document itself
 * (`rateMinute`, `rateCount`), so it costs no extra read or write. Returns the fields to
 * merge into the attempt's write for this request; over the limit it throws without
 * writing.
 */
export function attemptRatePatch(
  a: Record<string, unknown>,
  limit: number,
  now: number,
): { rateMinute: number; rateCount: number } {
  const minute = Math.floor(now / WINDOW_MS)
  const stored = a.rateMinute === minute ? a.rateCount : 0
  const next = nextCount(stored, limit)
  if (next === null) throw tooMany()
  return { rateMinute: minute, rateCount: next }
}

type StartLimitOptions = {
  limit?: number
  shards?: number
  /** A random shard index in [0, shards); injectable for tests. */
  pick?: (shards: number) => number
  runTransaction?: (fn: (tx: Transaction) => Promise<void>) => Promise<void>
}

/**
 * startAttempt: one count per request against the caller's IP (hashed). The counter is
 * split into N shard documents per minute; a request counts on one random shard against
 * ceil(limit / N), so a venue's burst spreads over N documents. A limiter that fails for
 * any reason other than the limit itself (contention, ABORTED) answers rate_limited, never
 * internal.
 */
export async function limitStart(
  request: CallableRequest<unknown>,
  now: number,
  opts: StartLimitOptions = {},
): Promise<void> {
  const shards = opts.shards ?? shardCount()
  const limit = perShardLimit(opts.limit ?? startLimit(), shards)
  const shard = (opts.pick ?? ((n: number) => randomInt(0, n)))(shards)
  const ref = rateRef(shardBucketId('start', hashIp(clientIp(request.rawRequest)), now, shard))
  const run = opts.runTransaction ?? ((fn) => db().runTransaction(fn))
  try {
    await run(async (tx) => countInTx(tx, await tx.get(ref), limit, now))
  } catch (e) {
    if (e instanceof HttpsError) throw e
    throw tooMany()
  }
}
