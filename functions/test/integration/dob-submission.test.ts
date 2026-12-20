/* eslint-disable @typescript-eslint/no-explicit-any */
import { FieldValue } from 'firebase-admin/firestore'
import { beforeEach, describe, expect, it } from 'vitest'
import { candidateKey, normalizeName, normalizePhone } from '@quiz/shared'
import { call, clearFirestore, createUser, db, validConfig } from './helpers.js'
import { attemptDoc, errorOf, identity, seedQuiz, start } from './attempt-helpers.js'

beforeEach(clearFirestore)

const callStart = (
  slug: string,
  id: Record<string, unknown>,
  extra: Record<string, unknown> = {},
) => call('startAttempt', { slug, ...id, ...extra })
const ID_RE = /^[2-9A-HJKMNP-Z]{4}-[2-9A-HJKMNP-Z]{4}$/
const keyOf = (id: any) =>
  candidateKey(
    normalizePhone(id.phone, '92')!,
    normalizeName(id.name),
    normalizeName(id.fatherName),
  )
const creds = (s: { attemptId: string; attemptToken: string }) => ({
  attemptId: s.attemptId,
  attemptToken: s.attemptToken,
})

describe('startAttempt: date of birth (I3)', () => {
  it.each([
    [undefined, 'dob_required'],
    [null, 'dob_required'],
    ['', 'dob_required'],
    ['   ', 'dob_required'],
    [20120506, 'type_invalid'],
    [{}, 'type_invalid'],
    ['2012-02-30', 'dob_invalid'],
    ['06/05/2012', 'dob_invalid'],
    ['2200-01-01', 'dob_in_future'],
    ['2999-01-01', 'dob_invalid'],
  ])('dob %j is refused with %s and nothing is written', async (dob, code) => {
    const q = await seedQuiz()
    const r = await callStart(q.slug, identity({ dob }))
    expect(r.error?.status).toBe('INVALID_ARGUMENT')
    expect(r.error?.details).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'dob', code }],
    })
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(0)
    expect((await db().collection(`quizzes/${q.quizId}/candidates`).get()).size).toBe(0)
  })

  it('a dob error joins the other identity errors in one list', async () => {
    const q = await seedQuiz()
    const r = await callStart(q.slug, identity({ name: '', dob: 'x' }))
    expect((r.error!.details as any).errors).toEqual([
      { field: 'name', code: 'name_required' },
      { field: 'dob', code: 'dob_invalid' },
    ])
  })

  it('stores dob (trimmed) on the attempt and on the candidate', async () => {
    const q = await seedQuiz()
    const id = identity({ dob: ' 2011-03-04 ' })
    const s = await start(q.slug, id)
    expect((await attemptDoc(q.quizId, s.attemptId))!.dob).toBe('2011-03-04')
    const cand = await db()
      .doc(`quizzes/${q.quizId}/candidates/${await keyOf(id)}`)
      .get()
    expect(cand.get('dob')).toBe('2011-03-04')
  })

  it('a dob of today (Asia/Karachi) is allowed', async () => {
    const q = await seedQuiz()
    const today = new Date(Date.now() + 5 * 3_600_000).toISOString().slice(0, 10)
    expect((await callStart(q.slug, identity({ dob: today }))).error).toBeUndefined()
  })

  it('resuming with the token needs no dob', async () => {
    const q = await seedQuiz()
    const id = identity()
    const s = await start(q.slug, id)
    const r = await call('startAttempt', { slug: q.slug, ...creds(s) })
    expect(r.error).toBeUndefined()
    expect(r.result).toMatchObject({ status: 'resumed', submissionId: s.submissionId })
    // an invalid dob is ignored on a resume
    const r2 = await callStart(q.slug, { dob: 'garbage' }, creds(s))
    expect(r2.result).toMatchObject({ status: 'resumed' })
  })

  it('a different dob is not a different candidate', async () => {
    const q = await seedQuiz()
    const id = identity({ dob: '2011-03-04' })
    await start(q.slug, id)
    // same identity, other dob: still the same candidate, so no second attempt
    const again = await callStart(q.slug, { ...id, dob: '2010-01-01' })
    expect(errorOf(again).details).toEqual({ code: 'attempt_in_progress_elsewhere' })
    const cands = await db().collection(`quizzes/${q.quizId}/candidates`).get()
    expect(cands.size).toBe(1)
  })

  it('a start that would be pending is refused without a valid dob, and nothing is written', async () => {
    const q = await seedQuiz({
      config: {
        rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 1, defaultCountryCode: '92' },
      },
      fiqh: 12,
      seerah: 4,
    })
    const phone = '03005553333'
    await start(q.slug, identity({ phone }))
    const before = (await db().collection(`quizzes/${q.quizId}/attempts`).get()).size
    for (const [dob, code] of [
      [undefined, 'dob_required'],
      ['2012-02-30', 'dob_invalid'],
    ] as const) {
      const r = await callStart(q.slug, identity({ phone, dob }))
      expect(r.error?.details).toEqual({
        code: 'validation_failed',
        errors: [{ field: 'dob', code }],
      })
    }
    expect((await db().collection(`quizzes/${q.quizId}/attempts`).get()).size).toBe(before)
  })

  it('candidates/{key}.dob takes the latest value on a second start', async () => {
    const q = await seedQuiz()
    const id = identity({ dob: '2011-03-04' })
    const first = await start(q.slug, id)
    await call('submitAttempt', creds(first))
    const key = await keyOf(id)
    const g = await call(
      'grantExtraAttempt',
      { quizId: q.quizId, candidateKey: key },
      q.owner.token,
    )
    expect(g.error).toBeUndefined()
    const second = await callStart(q.slug, { ...id, dob: '2010-01-01' })
    expect(second.error).toBeUndefined()
    const cand = await db().doc(`quizzes/${q.quizId}/candidates/${key}`).get()
    expect(cand.get('dob')).toBe('2010-01-01')
    const a = (await attemptDoc(q.quizId, (second.result as any).attemptId))!
    expect(a.dob).toBe('2010-01-01')
    // the first attempt keeps its own snapshot
    expect((await attemptDoc(q.quizId, first.attemptId))!.dob).toBe('2011-03-04')
  })

  it('the pending attempt keeps its dob and submission ID when approved and started', async () => {
    const q = await seedQuiz({
      config: {
        rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' },
      },
      fiqh: 12,
      seerah: 4,
    })
    const phone = '03005554444'
    await start(q.slug, identity({ phone }))
    const pend = await callStart(q.slug, identity({ phone, dob: '2009-09-09' }))
    const p = pend.result as any
    expect(p.status).toBe('pending')
    expect(p.submissionId).toMatch(ID_RE)
    const stored = (await attemptDoc(q.quizId, p.attemptId))!
    expect(stored).toMatchObject({ dob: '2009-09-09', submissionId: p.submissionId })
    // pending again with the token returns the same ID
    const again = await callStart(q.slug, { language: 'ur' }, creds(p))
    expect(again.result).toMatchObject({ status: 'pending', submissionId: p.submissionId })

    const d = await call(
      'decidePending',
      { quizId: q.quizId, attemptId: p.attemptId, decision: 'approve' },
      q.owner.token,
    )
    expect(d.error).toBeUndefined()
    const go = await callStart(q.slug, { language: 'ur' }, creds(p))
    expect(go.result).toMatchObject({ status: 'started', submissionId: p.submissionId })
    const a = (await attemptDoc(q.quizId, p.attemptId))!
    expect(a).toMatchObject({ dob: '2009-09-09', submissionId: p.submissionId })
  })
})

describe('submission ID (I4)', () => {
  it('every new attempt gets a well-formed ID, returned and stored, distinct per attempt', async () => {
    const q = await seedQuiz()
    const a = await start(q.slug, identity())
    const b = await start(q.slug, identity())
    expect(a.submissionId).toMatch(ID_RE)
    expect(b.submissionId).toMatch(ID_RE)
    expect(a.submissionId).not.toBe(b.submissionId)
    expect((await attemptDoc(q.quizId, a.attemptId))!.submissionId).toBe(a.submissionId)
  })

  it('submitAttempt returns { status, submissionId }, also when repeated and on time-out', async () => {
    const q = await seedQuiz()
    const s = await start(q.slug, identity())
    const r = await call('submitAttempt', creds(s))
    expect(r.result).toEqual({ status: 'submitted', submissionId: s.submissionId })
    expect((await call('submitAttempt', creds(s))).result).toEqual({
      status: 'submitted',
      submissionId: s.submissionId,
    })
    expect((await call('getCurrentQuestion', creds(s))).result).toEqual({
      status: 'submitted',
      submissionId: s.submissionId,
    })
  })

  it('an attempt from before Stage I reports null', async () => {
    const q = await seedQuiz()
    const s = await start(q.slug, identity())
    await db()
      .doc(`quizzes/${q.quizId}/attempts/${s.attemptId}`)
      .update({ submissionId: FieldValue.delete() })
    expect((await call('submitAttempt', creds(s))).result).toEqual({
      status: 'submitted',
      submissionId: null,
    })
  })
})

describe('ageLimit on quizzes (I2)', () => {
  const limit = { minAge: 8, maxAge: 14, asOf: '2027-01-01' }

  it('createQuiz stores the limit, or null when none is given', async () => {
    const owner = await createUser()
    const withLimit = await call(
      'createQuiz',
      { config: validConfig({ ageLimit: limit }) },
      owner.token,
    )
    const plain = await call('createQuiz', { config: validConfig() }, owner.token)
    const a = await db()
      .doc(`quizzes/${(withLimit.result as any).quizId}`)
      .get()
    const b = await db()
      .doc(`quizzes/${(plain.result as any).quizId}`)
      .get()
    expect(a.get('ageLimit')).toEqual(limit)
    expect(b.data()).toHaveProperty('ageLimit', null)
  })

  it('createQuiz reports ageLimit errors', async () => {
    const owner = await createUser()
    const r = await call(
      'createQuiz',
      { config: validConfig({ ageLimit: { minAge: 20, maxAge: 10, asOf: null } }) },
      owner.token,
    )
    expect(r.error?.details).toEqual({
      code: 'validation_failed',
      errors: [
        { field: 'ageLimit', code: 'age_range_invalid' },
        { field: 'ageLimit.asOf', code: 'age_as_of_required' },
      ],
    })
  })

  it('updateQuiz changes the limit even after attempts have started; null clears it', async () => {
    const q = await seedQuiz({ config: { ageLimit: limit } })
    await start(q.slug, identity())
    const next = { ...q.config, ageLimit: { minAge: 5, maxAge: null, asOf: '2027-06-01' } }
    const r = await call('updateQuiz', { quizId: q.quizId, config: next }, q.owner.token)
    expect(r.error).toBeUndefined()
    expect((await db().doc(`quizzes/${q.quizId}`).get()).get('ageLimit')).toEqual(next.ageLimit)
    const clear = await call(
      'updateQuiz',
      { quizId: q.quizId, config: { ...q.config, ageLimit: null } },
      q.owner.token,
    )
    expect(clear.error).toBeUndefined()
    expect((await db().doc(`quizzes/${q.quizId}`).get()).data()).toHaveProperty('ageLimit', null)
  })

  it('duplicateQuiz copies the limit', async () => {
    const q = await seedQuiz({ config: { ageLimit: limit } })
    const r = await call(
      'duplicateQuiz',
      { quizId: q.quizId, slug: `${q.slug}-copy` },
      q.owner.token,
    )
    expect(r.error).toBeUndefined()
    const copy = await db()
      .doc(`quizzes/${(r.result as any).quizId}`)
      .get()
    expect(copy.get('ageLimit')).toEqual(limit)
  })
})
