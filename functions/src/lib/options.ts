import { setGlobalOptions } from 'firebase-functions/v2'
import { REGION } from './firebase.js'

const intEnv = (v: string | undefined, min: number, fallback: number): number => {
  const n = v === undefined || v.trim() === '' ? NaN : Number(v)
  return Number.isInteger(n) && n >= min ? n : fallback
}

/** Defaults for every function; individual functions can override them in their own options. */
export function globalOptionsFromEnv(env: Record<string, string | undefined>) {
  return {
    region: REGION,
    minInstances: intEnv(env.FN_MIN_INSTANCES, 0, 0),
    concurrency: intEnv(env.FN_CONCURRENCY, 1, 80),
  }
}

setGlobalOptions(globalOptionsFromEnv(process.env))
