import { describe, expect, it } from 'vitest'
import { SUBMISSION_ID_ALPHABET, normalizeSubmissionId } from '@quiz/shared'
import { newSubmissionId, submissionIdOf, todayInKarachi } from './submission-id.js'

describe('newSubmissionId', () => {
  it('is XXXX-XXXX from the alphabet and normalises to itself', () => {
    for (let i = 0; i < 500; i++) {
      const id = newSubmissionId()
      expect(id).toMatch(/^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/)
      for (const ch of id.replace('-', '')) expect(SUBMISSION_ID_ALPHABET).toContain(ch)
      expect(normalizeSubmissionId(id)).toBe(id)
    }
  })
  it('does not repeat in a small sample', () => {
    expect(new Set(Array.from({ length: 2000 }, newSubmissionId)).size).toBe(2000)
  })
})

describe('submissionIdOf', () => {
  it('null for missing or bad values', () => {
    expect(submissionIdOf({})).toBeNull()
    expect(submissionIdOf({ submissionId: 5 })).toBeNull()
    expect(submissionIdOf({ submissionId: 'ABCD-2345' })).toBe('ABCD-2345')
  })
})

describe('todayInKarachi', () => {
  it('is UTC+5', () => {
    expect(todayInKarachi(Date.UTC(2026, 11, 20, 18, 59, 59))).toBe('2026-12-20')
    expect(todayInKarachi(Date.UTC(2026, 11, 20, 19, 0, 0))).toBe('2026-12-21')
    expect(todayInKarachi(Date.UTC(2026, 11, 31, 19, 0, 0))).toBe('2027-01-01')
  })
})
