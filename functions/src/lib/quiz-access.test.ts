import { describe, expect, it } from 'vitest'
import { checkAccess, tokenOf, type TokenInfo } from './quiz-access.js'

const quiz = {
  ownerUid: 'owner',
  adminUids: ['co'],
  coAdmins: { co: { email: 'Co@X.co', verified: true } },
}
const ok: TokenInfo = { verified: true, email: 'co@x.co' }
const code = (fn: () => void) => {
  try {
    fn()
    return 'allowed'
  } catch (e) {
    return (e as { details?: { code?: string } }).details?.code
  }
}

describe('tokenOf', () => {
  it('lower-cases the email and is unverified without a token', () => {
    expect(tokenOf({ auth: { token: { email: 'A@B.co', email_verified: true } } })).toEqual({
      verified: true,
      email: 'a@b.co',
    })
    expect(tokenOf({})).toEqual({ verified: false, email: '' })
    expect(tokenOf({ auth: { token: {} } }).verified).toBe(false)
  })
})

describe('checkAccess (H6, H7)', () => {
  it('lets the owner in with any token, and owner-only too', () => {
    const none = { verified: false, email: '' }
    expect(code(() => checkAccess(quiz, 'owner', false, none))).toBe('allowed')
    expect(code(() => checkAccess(quiz, 'owner', true, none))).toBe('allowed')
  })

  it('lets a verified co-admin with the invited email in, owner-only gives owner_only', () => {
    expect(code(() => checkAccess(quiz, 'co', false, ok))).toBe('allowed')
    expect(code(() => checkAccess(quiz, 'co', true, ok))).toBe('owner_only')
  })

  it('refuses an unverified co-admin as a stranger', () => {
    expect(code(() => checkAccess(quiz, 'co', false, { ...ok, verified: false }))).toBe('not_owner')
    expect(code(() => checkAccess(quiz, 'co', true, { ...ok, verified: false }))).toBe('not_owner')
  })

  it('refuses a verified co-admin whose token email is not the invited one', () => {
    const other = { verified: true, email: 'squatter@evil.co' }
    expect(code(() => checkAccess(quiz, 'co', false, other))).toBe('not_owner')
    expect(code(() => checkAccess(quiz, 'co', true, other))).toBe('not_owner')
  })

  it('refuses when the invited email or the token email is missing', () => {
    const noEmail = { ownerUid: 'owner', adminUids: ['co'], coAdmins: { co: {} } }
    expect(code(() => checkAccess(noEmail, 'co', false, { verified: true, email: '' }))).toBe(
      'not_owner',
    )
    expect(code(() => checkAccess({ ownerUid: 'owner', adminUids: ['co'] }, 'co', false, ok))).toBe(
      'not_owner',
    )
  })

  it('refuses strangers and a missing adminUids list', () => {
    expect(code(() => checkAccess(quiz, 'zed', false, ok))).toBe('not_owner')
    expect(code(() => checkAccess({ ownerUid: 'owner' }, 'co', false, ok))).toBe('not_owner')
  })
})
