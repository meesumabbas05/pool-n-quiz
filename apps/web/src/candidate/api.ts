import { httpsCallable, type Functions } from 'firebase/functions'
import { toApiError } from '../admin/api-error.js'
import type { CandidateApi } from './types.js'

/** The Stage D candidate callables over the Firebase callable client. Errors are thrown as ApiError. */
export function createCandidateApi(functions: Functions): CandidateApi {
  const call =
    <I, O>(name: string) =>
    async (data: I): Promise<O> => {
      try {
        return (await httpsCallable<I, O>(functions, name)(data)).data
      } catch (err) {
        throw toApiError(err)
      }
    }
  const getQuizPublic = call<{ slug: string }, Awaited<ReturnType<CandidateApi['getQuizPublic']>>>(
    'getQuizPublic',
  )
  return {
    getQuizPublic: (slug) => getQuizPublic({ slug }),
    startAttempt: call('startAttempt'),
    getCurrentQuestion: call('getCurrentQuestion'),
    saveAnswer: call('saveAnswer'),
    submitAttempt: call('submitAttempt'),
    logTabEvent: call('logTabEvent'),
  }
}
