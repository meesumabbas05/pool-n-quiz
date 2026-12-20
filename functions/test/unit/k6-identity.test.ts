import { describe, expect, it } from 'vitest'
import { isCalendarDate, isEnglishName, normalizePhone, validateDob } from '@quiz/shared'
// @ts-expect-error -- plain JS module shared with the k6 script
import { identity } from '../../../load/k6/identity.js'

type Id = { name: string; fatherName: string; phone: string; dob: string }
const make = identity as (vu: number, nonce: number) => Id

describe('k6 identities (G7.5)', () => {
  it('are unique for 100,000 VUs and valid Pakistani mobile numbers', () => {
    const phones = new Set<string>()
    const names = new Set<string>()
    for (let vu = 1; vu <= 100_000; vu++) {
      const id = make(vu, 1_800_000_123)
      expect(id.phone).toMatch(/^03\d{9}$/)
      expect(isCalendarDate(id.dob), id.dob).toBe(true)
      expect(validateDob(id.dob, '2026-12-20').ok).toBe(true)
      if (vu % 997 === 0 || vu < 50) {
        expect(isEnglishName(id.name), id.name).toBe(true)
        expect(isEnglishName(id.fatherName), id.fatherName).toBe(true)
      }
      phones.add(id.phone)
      names.add(id.name)
    }
    expect(phones.size).toBe(100_000)
    expect(names.size).toBe(100_000)
    const sample = make(99_999, 1_800_000_123)
    expect(normalizePhone(sample.phone, '92')).toBe(`92${sample.phone.slice(1)}`)
  })
})
