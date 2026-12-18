/**
 * D5.1 rate limit on startAttempt (per client IP). Opt-in, because it needs the functions emulator
 * started with a small limit, which would break the other Stage D files:
 *
 *   RATE_LIMIT_ENV_VAR   name of the app's env variable for the startAttempt per-minute limit
 *                        (default START_RATE_LIMIT_PER_MIN; set it to the name the builder documents)
 *   <that variable>      the limit the functions emulator was started with, e.g. 3
 *   RUN_RATE_LIMIT_TEST  set to 1 to run this file
 *
 * e.g. RUN_RATE_LIMIT_TEST=1 START_RATE_LIMIT_PER_MIN=3 RATE_LIMIT_SHARDS=1 pnpm test:d:ratelimit (one shard: with sharding a small limit is only probabilistic)
 * (the functions emulator inherits the shell environment, so the same variable reaches the app).
 */
import { describe, expect, it } from 'vitest';
import { expectCallError } from '../harness/emulators';
import { freshQuizQ, identity, start } from './helpers';

const VAR = process.env.RATE_LIMIT_ENV_VAR ?? 'START_RATE_LIMIT_PER_MIN';
const LIMIT = Number(process.env[VAR] ?? 3);

describe('D5 abuse protection', () => {
  it.skipIf(!process.env.RUN_RATE_LIMIT_TEST)(
    `D5.1 startAttempt over ${VAR}=${LIMIT} per minute from one IP -> rate_limited`,
    async () => {
      expect(Number.isInteger(LIMIT) && LIMIT > 0, `${VAR} must be a positive integer`).toBe(true);
      const q = await freshQuizQ();
      // 2N+1 calls: even if a fixed one-minute bucket rolls over mid-run, one bucket sees > N calls.
      const outcomes: string[] = [];
      let limited: Awaited<ReturnType<typeof start>> | undefined;
      for (let i = 0; i < 2 * LIMIT + 1; i++) {
        const r = await start(q.slug, identity());
        outcomes.push(r.result?.status ?? r.error?.details?.code ?? r.error?.status ?? '?');
        if (r.error?.details?.code === 'rate_limited') limited ??= r;
        else expect(r.result?.status, `call ${i + 1}: ${JSON.stringify(r.error)}`).toBe('started');
      }
      expect(outcomes.slice(0, LIMIT), outcomes.join(',')).toEqual(Array(LIMIT).fill('started'));
      expect(limited, `no rate_limited among ${outcomes.join(',')}`).toBeDefined();
      expectCallError(limited!, 'RESOURCE_EXHAUSTED', 'rate_limited');
    },
  );
});
