import { HttpsError, type CallableRequest } from 'firebase-functions/v2/https'

export type FieldError = { field: string; code: string }

/** B0: every error carries a stable snake_case `details.code`. */
export function fail(
  code: ConstructorParameters<typeof HttpsError>[0],
  detailsCode: string,
  message: string,
  extra: Record<string, unknown> = {},
): HttpsError {
  return new HttpsError(code, message, { code: detailsCode, ...extra })
}

export function validationFailed(errors: FieldError[]): HttpsError {
  return fail('invalid-argument', 'validation_failed', 'Validation failed', { errors })
}

/** Returns the caller's uid or throws unauthenticated. */
export function requireAuth(request: CallableRequest<unknown>): string {
  const uid = request.auth?.uid
  if (!uid) throw fail('unauthenticated', 'unauthenticated', 'Sign in required')
  return uid
}

/** Callable data as a plain object (anything else is treated as empty). */
export function dataObject(request: CallableRequest<unknown>): Record<string, unknown> {
  const d = request.data
  return typeof d === 'object' && d !== null && !Array.isArray(d)
    ? (d as Record<string, unknown>)
    : {}
}
