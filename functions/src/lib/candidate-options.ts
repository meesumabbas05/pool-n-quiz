import type { CallableOptions } from 'firebase-functions/v2/https'

/**
 * D5: App Check is enforced on the candidate callables when ENFORCE_APP_CHECK=true
 * (default off, so the emulators and local development run without it).
 */
export function candidateOptions(
  env: Record<string, string | undefined> = process.env,
): CallableOptions {
  return { enforceAppCheck: env.ENFORCE_APP_CHECK?.trim().toLowerCase() === 'true' }
}

export const CANDIDATE_MIN_DEFAULT = 0
export const CANDIDATE_MAX_DEFAULT = 100
export const CANDIDATE_CONCURRENCY_DEFAULT = 80

const intEnv = (v: string | undefined, min: number, fallback: number): number => {
  const s = v?.trim()
  if (!s || !/^\d+$/.test(s)) return fallback
  const n = Number(s)
  return Number.isSafeInteger(n) && n >= min ? n : fallback
}

/**
 * G3: scaling knobs for the candidate callables only (getQuizPublic, startAttempt,
 * getCurrentQuestion, saveAnswer, submitAttempt, logTabEvent). They override the global
 * FN_* defaults for these functions. Invalid values fall back to the defaults; a minimum
 * above the maximum raises the maximum to the minimum so deploy never rejects the pair.
 */
export function candidateTuning(env: Record<string, string | undefined> = process.env) {
  const minInstances = intEnv(env.CANDIDATE_MIN_INSTANCES, 0, CANDIDATE_MIN_DEFAULT)
  const maxInstances = Math.max(
    minInstances,
    intEnv(env.CANDIDATE_MAX_INSTANCES, 1, CANDIDATE_MAX_DEFAULT),
  )
  const concurrency = intEnv(env.CANDIDATE_CONCURRENCY, 1, CANDIDATE_CONCURRENCY_DEFAULT)
  return { minInstances, maxInstances, concurrency }
}

/** Options for every candidate callable: the App Check switch plus the tuning knobs. */
export function candidateRuntimeOptions(
  env: Record<string, string | undefined> = process.env,
): CallableOptions {
  return { ...candidateOptions(env), ...candidateTuning(env) }
}
