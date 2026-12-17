// Identity normalisation (FR-14, FR-15): phone, names, candidate key.

const ARABIC_INDIC_ZERO = 0x0660
const EXT_ARABIC_INDIC_ZERO = 0x06f0

/** Fold Arabic-Indic and Extended Arabic-Indic (Urdu) digits to ASCII; NFKC folds fullwidth. */
function foldDigits(input: string): string {
  return input.normalize('NFKC').replace(/[٠-٩۰-۹]/g, (ch) => {
    const cp = ch.codePointAt(0)!
    return String(cp >= EXT_ARABIC_INDIC_ZERO ? cp - EXT_ARABIC_INDIC_ZERO : cp - ARABIC_INDIC_ZERO)
  })
}

/**
 * Normalise a phone number to digits only (no '+'), with country code.
 * Returns null for empty input, letters, stray characters or implausible lengths.
 */
export function normalizePhone(input: string, defaultCountryCode: string = '92'): string | null {
  const cc = defaultCountryCode.replace(/^(\+|00)/, '')
  if (!/^[1-9]\d{0,3}$/.test(cc)) return null
  // Remove allowed separators and invisible characters.
  const cleaned = foldDigits(input).replace(/[\s\-.()[\]\p{Cf}\p{Cc}]/gu, '')
  if (cleaned === '') return null

  let digits: string
  let international = false
  if (cleaned.startsWith('+')) {
    international = true
    digits = cleaned.slice(1)
  } else if (cleaned.startsWith('00')) {
    international = true
    digits = cleaned.slice(2)
  } else {
    digits = cleaned
  }
  // Anything left must be ASCII digits (rejects letters, '+' in the middle, '/', etc.).
  if (!/^[0-9]+$/.test(digits)) return null

  if (international) {
    // A country code never starts with 0.
    if (digits.startsWith('0')) return null
    // Drop a trunk 0 after the default country code (e.g. +92 0300...).
    if (digits.startsWith(cc + '0')) digits = cc + digits.slice(cc.length + 1)
  } else if (digits.startsWith('0')) {
    digits = cc + digits.slice(1)
  } else if (!(digits.startsWith(cc) && digits.length >= fullLength(cc))) {
    digits = cc + digits
  }

  return isPlausible(digits) ? digits : null
}

/** Minimum length at which a number starting with the default code counts as already international. */
function fullLength(cc: string): number {
  return cc === '92' ? 12 : cc.length + 8
}

function isPlausible(digits: string): boolean {
  if (digits.startsWith('92')) return digits.length === 12
  return digits.length >= 8 && digits.length <= 15
}

/**
 * NFKC, lowercase, then drop whitespace, punctuation, symbols and invisible/format
 * characters. Letters, digits and combining marks of any script are kept.
 */
export function normalizeName(input: string): string {
  return input
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\p{White_Space}\p{Z}\p{P}\p{S}\p{C}]/gu, '')
}

/** Lowercase hex SHA-256 of `${phoneNorm}|${nameNorm}|${fatherNorm}` (UTF-8). */
export async function candidateKey(
  phoneNorm: string,
  nameNorm: string,
  fatherNorm: string,
): Promise<string> {
  const bytes = new TextEncoder().encode(`${phoneNorm}|${nameNorm}|${fatherNorm}`)
  const hash = await globalThis.crypto.subtle.digest('SHA-256', bytes)
  return Array.from(new Uint8Array(hash), (b) => b.toString(16).padStart(2, '0')).join('')
}
