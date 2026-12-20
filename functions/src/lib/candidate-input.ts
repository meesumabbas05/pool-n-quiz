// Untrusted-input parsing for the candidate callables (Stage D, D0b). Candidate callables
// are public: every field's JS type and size is checked here and nothing throws on odd JSON.
import { isEnglishName, normalizeName, normalizePhone, validateDob, type Lang } from '@quiz/shared'
import { isValidQuestionId } from '@quiz/shared'
import type { FieldError } from './errors.js'

export const INPUT_LIMITS = {
  name: 100,
  phone: 30,
  email: 254,
  slug: 100,
  id: 200,
  tabTimeMax: 1e13,
} as const

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

/** Slug from callable data; null when it cannot name a quiz (-> quiz_not_found). */
export function parseSlug(v: unknown): string | null {
  if (typeof v !== 'string' || v === '' || v.length > INPUT_LIMITS.slug) return null
  // Slugs are document ids: no path separators, and none of the ids Firestore reserves.
  return isValidQuestionId(v) ? v : null
}

/** attemptId + attemptToken, or null when either is missing, not a string, empty or over 200. */
export function parseCredentials(
  data: Record<string, unknown>,
): { attemptId: string; token: string } | null {
  const { attemptId, attemptToken } = data
  const ok = (s: unknown): s is string =>
    typeof s === 'string' && s !== '' && s.length <= INPUT_LIMITS.id
  return ok(attemptId) && ok(attemptToken) ? { attemptId, token: attemptToken } : null
}

export const isInt = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v)

/** A client-clock instant (epoch ms): finite, 0 <= v <= 1e13; else null. */
export function parseTabTime(v: unknown): number | null {
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= INPUT_LIMITS.tabTimeMax
    ? v
    : null
}

export type Identity = {
  language: string
  name: string
  fatherName: string
  nameNorm: string
  fatherNorm: string
  phoneNorm: string
  backupPhone: string | null
  email: string | null
}

type Str = { v: string } | { error: 'type_invalid' }

/** Optional text field: absent (undefined/null) -> '', wrong type -> type_invalid. */
function text(v: unknown, optional: boolean): Str {
  if (v === undefined || v === null) return optional ? { v: '' } : { error: 'type_invalid' }
  return typeof v === 'string' ? { v: v.trim() } : { error: 'type_invalid' }
}

/**
 * D3 step 5: validates and normalises the identity fields. `language` is only
 * type-checked here (whether the quiz enables it is step 4).
 */
export function parseIdentity(
  data: Record<string, unknown>,
  defaultCountryCode: unknown,
): { ok: true; value: Identity } | { ok: false; errors: FieldError[] } {
  const errors: FieldError[] = []
  const err = (field: string, code: string) => errors.push({ field, code })
  const cc = typeof defaultCountryCode === 'string' ? defaultCountryCode : ''

  const language = data.language
  if (typeof language !== 'string') err('language', 'type_invalid')

  const nameText = text(data.name, false)
  let name = ''
  let nameNorm = ''
  if ('error' in nameText) err('name', nameText.error)
  else if (nameText.v.length > INPUT_LIMITS.name) err('name', 'name_too_long')
  else {
    name = nameText.v
    nameNorm = normalizeName(name)
    if (nameNorm === '') err('name', 'name_required')
    else if (!isEnglishName(name)) err('name', 'name_not_english')
  }

  const fatherText = text(data.fatherName, false)
  let fatherName = ''
  let fatherNorm = ''
  if ('error' in fatherText) err('fatherName', fatherText.error)
  else if (fatherText.v.length > INPUT_LIMITS.name) err('fatherName', 'father_name_too_long')
  else {
    fatherName = fatherText.v
    fatherNorm = normalizeName(fatherName)
    if (fatherNorm === '') err('fatherName', 'father_name_required')
    else if (!isEnglishName(fatherName)) err('fatherName', 'father_name_not_english')
  }

  const phoneText = text(data.phone, false)
  let phoneNorm = ''
  if ('error' in phoneText) err('phone', phoneText.error)
  else {
    const p = phoneText.v.length > INPUT_LIMITS.phone ? null : normalizePhone(phoneText.v, cc)
    if (p === null) err('phone', 'phone_invalid')
    else phoneNorm = p
  }

  const backupText = text(data.backupPhone, true)
  let backupPhone: string | null = null
  if ('error' in backupText) err('backupPhone', backupText.error)
  else if (backupText.v !== '') {
    const p = backupText.v.length > INPUT_LIMITS.phone ? null : normalizePhone(backupText.v, cc)
    if (p === null) err('backupPhone', 'backup_phone_invalid')
    else backupPhone = p
  }

  const emailText = text(data.email, true)
  let email: string | null = null
  if ('error' in emailText) err('email', emailText.error)
  else if (emailText.v !== '') {
    if (emailText.v.length > INPUT_LIMITS.email || !EMAIL.test(emailText.v)) {
      err('email', 'email_invalid')
    } else email = emailText.v
  }

  if (errors.length > 0) return { ok: false, errors }
  return {
    ok: true,
    value: {
      language: language as Lang,
      name,
      fatherName,
      nameNorm,
      fatherNorm,
      phoneNorm,
      backupPhone,
      email,
    },
  }
}

/** Stage I (I3): the typed date of birth, checked against today's date in Asia/Karachi. */
export function parseDob(
  data: Record<string, unknown>,
  today: string,
): { ok: true; dob: string } | { ok: false; error: FieldError } {
  const r = validateDob(data.dob, today)
  return r.ok ? r : { ok: false, error: { field: 'dob', code: r.code } }
}
