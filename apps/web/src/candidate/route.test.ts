import { describe, expect, it } from 'vitest'
import { slugFromPath } from './route.js'

describe('slugFromPath', () => {
  it('takes the slug of /q/:slug', () => {
    expect(slugFromPath('/q/maths-2026')).toBe('maths-2026')
    expect(slugFromPath('/q/maths-2026/')).toBe('maths-2026')
    expect(slugFromPath('/q/a%20b')).toBe('a b')
  })
  it('rejects anything else', () => {
    expect(slugFromPath('/q')).toBeNull()
    expect(slugFromPath('/q/')).toBeNull()
    expect(slugFromPath('/admin')).toBeNull()
    expect(slugFromPath('/q/a/b')).toBeNull()
    expect(slugFromPath('/q/%E0%A4%A')).toBeNull()
  })
})
