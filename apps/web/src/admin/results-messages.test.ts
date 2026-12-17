import { describe, expect, it } from 'vitest'
import { ApiError } from './api-error.js'
import { resultsErrorMessage, resultsMessage } from './results-messages.js'

describe('resultsMessage', () => {
  it('explains every code the Stage F callables can return', () => {
    const codes = [
      'quiz_not_found',
      'attempt_not_found',
      'candidate_not_found',
      'not_pending',
      'not_voidable',
      'reason_required',
      'reason_too_long',
      'note_too_long',
      'decision_invalid',
      'target_invalid',
      'type_invalid',
      'validation_failed',
      'penalty_invalid',
      'locked_fields',
      'not_owner',
      'unauthenticated',
      'internal',
      'deadline-exceeded',
      'unavailable',
      'permission-denied',
      'unknown',
    ]
    for (const c of codes) {
      const m = resultsMessage(c)
      expect(m, c).not.toMatch(/^Error:/)
      expect(m.length, c).toBeGreaterThan(10)
    }
  })

  it('tells the admin to use the pending queue when a pending attempt is voided', () => {
    expect(resultsMessage('not_voidable')).toMatch(/approve or reject/i)
  })

  it('mentions that grading may still be running after a timeout', () => {
    expect(resultsMessage('deadline-exceeded')).toMatch(/re-grade/i)
  })

  it('falls back to a generic message for an unknown code', () => {
    expect(resultsMessage('zzz')).toMatch(/failed/i)
  })
})

describe('resultsErrorMessage', () => {
  it('uses the first field error of a validation_failed', () => {
    const e = new ApiError('validation_failed', [{ field: 'reason', code: 'reason_required' }])
    expect(resultsErrorMessage(e)).toBe(resultsMessage('reason_required'))
  })
  it('uses the code otherwise', () => {
    expect(resultsErrorMessage(new ApiError('not_pending'))).toBe(resultsMessage('not_pending'))
  })
})
