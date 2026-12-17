import type { FieldError } from './quiz-form.js'

/** A callable failure with the contract's `details.code` and optional extras. */
export class ApiError extends Error {
  constructor(
    readonly code: string,
    readonly errors: FieldError[] = [],
    readonly fields: string[] = [],
  ) {
    super(code)
  }
}

/** Converts a Firebase Functions error (code + details) into an ApiError. */
export function toApiError(err: unknown): ApiError {
  if (err instanceof ApiError) return err
  const e = err as {
    code?: string
    details?: { code?: string; errors?: FieldError[]; fields?: string[] }
  }
  const details = e?.details
  if (details && typeof details.code === 'string') {
    return new ApiError(details.code, details.errors ?? [], details.fields ?? [])
  }
  return new ApiError(typeof e?.code === 'string' ? e.code.replace('functions/', '') : 'unknown')
}
