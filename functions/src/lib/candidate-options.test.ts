import { describe, expect, it } from 'vitest'
import { candidateOptions, candidateRuntimeOptions, candidateTuning } from './candidate-options.js'

describe('candidateOptions (D5 App Check switch)', () => {
  it('does not enforce App Check by default', () => {
    expect(candidateOptions({})).toEqual({ enforceAppCheck: false })
    expect(candidateOptions({ ENFORCE_APP_CHECK: 'false' })).toEqual({ enforceAppCheck: false })
    expect(candidateOptions({ ENFORCE_APP_CHECK: '' })).toEqual({ enforceAppCheck: false })
    expect(candidateOptions({ ENFORCE_APP_CHECK: '1' })).toEqual({ enforceAppCheck: false })
  })
  it('enforces it when ENFORCE_APP_CHECK=true', () => {
    expect(candidateOptions({ ENFORCE_APP_CHECK: 'true' })).toEqual({ enforceAppCheck: true })
    expect(candidateOptions({ ENFORCE_APP_CHECK: ' TRUE ' })).toEqual({ enforceAppCheck: true })
  })
})

describe('candidateTuning (G3 knobs)', () => {
  it('defaults to min 0, max 100, concurrency 80', () => {
    expect(candidateTuning({})).toEqual({ minInstances: 0, maxInstances: 100, concurrency: 80 })
  })
  it('reads CANDIDATE_MIN_INSTANCES, CANDIDATE_MAX_INSTANCES and CANDIDATE_CONCURRENCY', () => {
    expect(
      candidateTuning({
        CANDIDATE_MIN_INSTANCES: '3',
        CANDIDATE_MAX_INSTANCES: '250',
        CANDIDATE_CONCURRENCY: '40',
      }),
    ).toEqual({ minInstances: 3, maxInstances: 250, concurrency: 40 })
  })
  it('accepts min 0 but not max 0 or concurrency 0', () => {
    expect(candidateTuning({ CANDIDATE_MIN_INSTANCES: '0' }).minInstances).toBe(0)
    expect(candidateTuning({ CANDIDATE_MAX_INSTANCES: '0' }).maxInstances).toBe(100)
    expect(candidateTuning({ CANDIDATE_CONCURRENCY: '0' }).concurrency).toBe(80)
  })
  it('ignores junk, negatives, fractions and blanks', () => {
    expect(
      candidateTuning({
        CANDIDATE_MIN_INSTANCES: '-1',
        CANDIDATE_MAX_INSTANCES: 'abc',
        CANDIDATE_CONCURRENCY: '1.5',
      }),
    ).toEqual({ minInstances: 0, maxInstances: 100, concurrency: 80 })
    expect(candidateTuning({ CANDIDATE_MAX_INSTANCES: '  ' }).maxInstances).toBe(100)
  })
  it('raises max to min when min is larger, so the pair is always valid', () => {
    expect(
      candidateTuning({ CANDIDATE_MIN_INSTANCES: '150', CANDIDATE_MAX_INSTANCES: '100' }),
    ).toMatchObject({ minInstances: 150, maxInstances: 150 })
  })
})

describe('candidateRuntimeOptions', () => {
  it('combines the App Check switch and the tuning knobs', () => {
    expect(candidateRuntimeOptions({})).toEqual({
      enforceAppCheck: false,
      minInstances: 0,
      maxInstances: 100,
      concurrency: 80,
    })
    expect(
      candidateRuntimeOptions({ ENFORCE_APP_CHECK: 'true', CANDIDATE_MAX_INSTANCES: '7' }),
    ).toMatchObject({ enforceAppCheck: true, maxInstances: 7 })
  })
})
