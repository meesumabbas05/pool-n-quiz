/** Delay before retry number `n` (0-based) of a failed save: 0.5 s, 1 s, 2 s, then every 3 s. */
export function retryDelay(n: number): number {
  return [500, 1000, 2000][n] ?? 3000
}

const RETRYABLE = new Set(['unavailable', 'deadline-exceeded', 'internal', 'rate_limited', 'busy'])

/**
 * Error codes (ApiError.code) worth retrying with the same payload. `rate_limited` is included
 * because the server counted a request the candidate has no way to avoid; a later minute lets it through.
 */
export const isRetryableSave = (code: string): boolean => RETRYABLE.has(code)

export const MAX_RATE_LIMIT_RETRIES = 5

/** Random 3–8 s so candidates who started together do not retry in step. */
export function rateLimitDelay(random: () => number = Math.random): number {
  return 3000 + Math.floor(random() * 5000)
}
