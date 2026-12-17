import { beforeEach, describe, expect, it, vi } from 'vitest'

const callables = vi.hoisted(() => ({
  httpsCallable: vi.fn(),
}))
vi.mock('firebase/functions', () => ({ httpsCallable: callables.httpsCallable }))

import type { Functions } from 'firebase/functions'
import { createCandidateApi } from './api.js'

const fns = {} as Functions
const creds = { attemptId: 'a.1', attemptToken: 't' }

beforeEach(() => {
  callables.httpsCallable.mockReset()
  callables.httpsCallable.mockImplementation(() => async () => ({ data: {} }))
})

describe('candidate callable timeouts (E7.5)', () => {
  it.each([
    ['saveAnswer', 10_000],
    ['logTabEvent', 10_000],
    ['getCurrentQuestion', 10_000],
    ['getQuizPublic', 10_000],
    ['startAttempt', 20_000],
    ['submitAttempt', 20_000],
  ] as const)('%s uses a %i ms timeout', async (name, timeout) => {
    const api = createCandidateApi(fns)
    if (name === 'getQuizPublic') await api.getQuizPublic('s')
    else await (api[name] as (x: never) => Promise<unknown>)(creds as never)
    expect(callables.httpsCallable).toHaveBeenCalledWith(fns, name, { timeout })
  })

  it('a timed-out call surfaces as the network code deadline-exceeded', async () => {
    callables.httpsCallable.mockImplementation(() => async () => {
      throw Object.assign(new Error('x'), { code: 'functions/deadline-exceeded' })
    })
    await expect(
      createCandidateApi(fns).saveAnswer({ ...creds, questionIndex: 0, selectedIndex: null }),
    ).rejects.toMatchObject({ code: 'deadline-exceeded' })
  })
})
