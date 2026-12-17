import { httpsCallable, type Functions } from 'firebase/functions'
import { toApiError } from '../admin/api-error.js'
import type { CandidateApi } from './types.js'

/** Explicit client timeouts (E7.5); the callable default of 70 s would leave a candidate waiting. */
const SHORT_MS = 10_000
const LONG_MS = 20_000

/** The Stage D candidate callables over the Firebase callable client. Errors are thrown as ApiError. */
export function createCandidateApi(functions: Functions): CandidateApi {
  const call =
    <I, O>(name: string, timeout: number) =>
    async (data: I): Promise<O> => {
      try {
        return (await httpsCallable<I, O>(functions, name, { timeout })(data)).data
      } catch (err) {
        throw toApiError(err)
      }
    }
  const getQuizPublic = call<{ slug: string }, Awaited<ReturnType<CandidateApi['getQuizPublic']>>>(
    'getQuizPublic',
    SHORT_MS,
  )
  return {
    getQuizPublic: (slug) => getQuizPublic({ slug }),
    startAttempt: call('startAttempt', LONG_MS),
    getCurrentQuestion: call('getCurrentQuestion', SHORT_MS),
    saveAnswer: call('saveAnswer', SHORT_MS),
    submitAttempt: call('submitAttempt', LONG_MS),
    logTabEvent: call('logTabEvent', SHORT_MS),
  }
}
