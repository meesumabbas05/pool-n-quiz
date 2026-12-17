import { describe, expect, it } from 'vitest'
import { normalizePhone } from '@quiz/shared'

describe('@quiz/shared from functions', () => {
  it('resolves from source without a prior build', () => {
    expect(normalizePhone('0300 1234567')).toBe('923001234567')
  })
})
