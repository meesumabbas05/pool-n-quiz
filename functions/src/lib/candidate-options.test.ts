import { describe, expect, it } from 'vitest'
import { candidateOptions } from './candidate-options.js'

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
