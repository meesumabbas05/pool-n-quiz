/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it, vi } from 'vitest'

const state = vi.hoisted(() => ({ txRuns: 0, candidateVersions: [] as number[], stable: false }))

vi.mock('./lib/firebase.js', () => {
  const snap = (version: number | null) => ({
    exists: version !== null,
    updateTime:
      version === null
        ? undefined
        : { toMillis: () => version, isEqual: (o: any) => o?.toMillis() === version },
    get: () => undefined,
    data: () => undefined,
    id: 'x',
  })
  const ref = (path: string): any => ({
    path,
    get: async () =>
      path.includes('/candidates/') ? snap(state.candidateVersions[0] ?? null) : snap(null),
    collection: (name: string) => ({
      doc: (id: string) => ref(`${path}/${name}/${id}`),
      where: () => ({ get: async () => ({ docs: [] }) }),
    }),
  })
  return {
    db: () => ({
      doc: (path: string) => ref(path),
      runTransaction: async (fn: (tx: any) => Promise<unknown>) => {
        state.txRuns++
        // every transaction sees the candidate document one version newer than the pre-read
        const tx = {
          getAll: async (...refs: any[]) =>
            refs.map((r) =>
              r.path.includes('/candidates/')
                ? snap(state.stable ? (state.candidateVersions[0] ?? null) : 999 + state.txRuns)
                : snap(null),
            ),
        }
        return fn(tx)
      },
    }),
  }
})

import { runStart, MAX_START_ROUNDS, type StartParams } from './start-attempt.js'

const params = {
  quizId: 'q1',
  quizData: { lockedAt: null },
  durationSec: 60,
  lang: 'en',
  windowId: null,
  identity: { phoneNorm: '923001234567', nameNorm: 'a', fatherNorm: 'b' },
  approved: null,
  bank: new Map(),
} as unknown as StartParams

beforeEach(() => {
  state.txRuns = 0
  state.candidateVersions = [1]
  state.stable = false
})

describe('runStart stale detection (G7.2)', () => {
  it('retries the whole step while the candidate document keeps changing, then answers busy', async () => {
    await expect(runStart(params)).rejects.toMatchObject({
      code: 'failed-precondition',
      details: { code: 'busy' },
    })
    expect(state.txRuns).toBe(MAX_START_ROUNDS)
    expect(MAX_START_ROUNDS).toBe(5)
  })

  it('does not repeat the step when the candidate document is unchanged', async () => {
    state.stable = true
    // the fake bank is empty, so the single transaction ends in some error, never `busy`
    const err = await runStart(params).catch((e: unknown) => e)
    expect(err).toBeDefined()
    expect((err as { details?: { code?: string } }).details?.code).not.toBe('busy')
    expect(state.txRuns).toBe(1)
  })
})
