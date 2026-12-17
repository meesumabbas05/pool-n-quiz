import { describe, expect, it } from 'vitest'
import { globalOptionsFromEnv } from './options.js'

describe('globalOptionsFromEnv', () => {
  it('defaults to region asia-south1, minInstances 0, concurrency 80', () => {
    expect(globalOptionsFromEnv({})).toEqual({
      region: 'asia-south1',
      minInstances: 0,
      concurrency: 80,
    })
  })

  it('reads FN_MIN_INSTANCES and FN_CONCURRENCY', () => {
    expect(globalOptionsFromEnv({ FN_MIN_INSTANCES: '2', FN_CONCURRENCY: '40' })).toMatchObject({
      minInstances: 2,
      concurrency: 40,
    })
  })

  it('ignores invalid values and falls back to the defaults', () => {
    expect(globalOptionsFromEnv({ FN_MIN_INSTANCES: '-1', FN_CONCURRENCY: 'abc' })).toMatchObject({
      minInstances: 0,
      concurrency: 80,
    })
    expect(globalOptionsFromEnv({ FN_CONCURRENCY: '0' })).toMatchObject({ concurrency: 80 })
  })
})
