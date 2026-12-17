import type { ApiError } from './api-error.js'
import { messageFor } from './quiz-form.js'

/** Readable text for every error code the grading and admin-control callables can return (Stage F). */
const MESSAGES: Record<string, string> = {
  quiz_not_found: 'Quiz not found, or it belongs to someone else.',
  attempt_not_found: 'This attempt no longer exists. Reload the page.',
  candidate_not_found: 'This candidate no longer exists. Reload the page.',
  not_pending: 'This attempt is no longer waiting for approval. Reload the page.',
  not_voidable:
    'A pending attempt cannot be voided. Approve or reject it in the Pending names queue.',
  reason_required: 'Enter a reason.',
  reason_too_long: 'The reason is too long (500 characters at most).',
  note_too_long: 'The note is too long (500 characters at most).',
  decision_invalid: 'Choose approve or reject.',
  target_invalid: 'Choose an attempt or a candidate.',
  type_invalid: 'A value was not valid. Reload the page and try again.',
  validation_failed: 'The server did not accept this. Check the values and try again.',
  penalty_invalid: 'Penalty must be 0 or more (1000 at most).',
  locked_fields: 'This quiz already has attempts, so this setting can no longer change.',
  not_owner: 'You are not the owner of this quiz.',
  unauthenticated: 'Please sign in again.',
  internal: 'Something went wrong on the server. Try again.',
  'deadline-exceeded':
    'The request took too long. Grading may still be running on the server: wait a minute, then press Re-grade.',
  unavailable: 'The server could not be reached. Check your connection and try again.',
  'permission-denied': 'You are not allowed to do this. Sign in again.',
  'resource-exhausted': 'Too many requests. Wait a moment and try again.',
  unknown: 'Action failed. Try again.',
}

export function resultsMessage(code: string): string {
  if (Object.hasOwn(MESSAGES, code)) return MESSAGES[code]!
  const generic = messageFor(code)
  return generic.startsWith('Error:') ? 'Action failed. Try again.' : generic
}

/** The message for a callable failure: the first field error of a validation_failed, else its code. */
export function resultsErrorMessage(err: ApiError): string {
  const first = err.code === 'validation_failed' ? err.errors[0] : undefined
  return resultsMessage(first?.code ?? err.code)
}
