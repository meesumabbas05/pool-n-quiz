/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from 'vitest'
import { candidateKey, normalizeName, normalizePhone } from '@quiz/shared'
import { call, clearFirestore, createUser, db } from './helpers.js'
import { attemptDoc, errorOf, identity, seedQuiz, start } from './attempt-helpers.js'

beforeEach(clearFirestore)

const keyOf = async (id: any) =>
  candidateKey(
    normalizePhone(id.phone, '92')!,
    normalizeName(id.name),
    normalizeName(id.fatherName),
  )

async function audit(quizId: string, action: string) {
  const s = await db().collection('auditLog').where('quizId', '==', quizId).get()
  return s.docs.map((d) => d.data()).filter((d) => d.action === action)
}

/** A quiz with one started attempt whose status is patched to `status`. */
async function withAttempt(status: string, patch: Record<string, unknown> = {}) {
  const q = await seedQuiz({ fiqh: 12, seerah: 4 })
  const id = identity()
  const s = await start(q.slug, id)
  await db()
    .doc(`quizzes/${q.quizId}/attempts/${s.attemptId}`)
    .update({ status, ...patch })
  return { ...q, id, attemptId: s.attemptId, key: await keyOf(id) }
}

const NOT_FOUND_ATTEMPT = { status: 'NOT_FOUND', details: { code: 'attempt_not_found' } }

describe.each([
  'decidePending',
  'grantExtraAttempt',
  'voidAttempt',
  'setDisqualified',
  'gradeQuiz',
])('%s: access (B0, F0)', (fn) => {
  it('needs sign-in, ownership and an existing, well-formed quiz id', async () => {
    const q = await seedQuiz()
    const other = await createUser()
    const base = {
      attemptId: `${q.quizId}.x`,
      candidateKey: 'k',
      decision: 'approve',
      reason: 'r',
    }
    expect(errorOf(await call(fn, { quizId: q.quizId, ...base }))).toEqual({
      status: 'UNAUTHENTICATED',
      details: { code: 'unauthenticated' },
    })
    expect(errorOf(await call(fn, { quizId: q.quizId, ...base }, other.token))).toEqual({
      status: 'PERMISSION_DENIED',
      details: { code: 'not_owner' },
    })
    for (const quizId of ['nope', '..', '__x__', 'a/b', 'q'.repeat(201), 5, null, {}, undefined]) {
      expect(errorOf(await call(fn, { ...base, quizId }, q.owner.token))).toEqual({
        status: 'NOT_FOUND',
        details: { code: 'quiz_not_found' },
      })
    }
  })

  it('never answers internal to odd input', async () => {
    const q = await seedQuiz()
    for (const data of [null, 5, 'x', [], {}, { quizId: q.quizId }]) {
      const r = await call(fn, data, q.owner.token)
      expect(r.error?.status).not.toBe('INTERNAL')
    }
    const weird: unknown[] = [5, null, {}, [], '..', '__a__', 'a/b', 'z'.repeat(300)]
    for (const v of weird) {
      for (const body of [
        { attemptId: v },
        { candidateKey: v },
        { decision: v },
        { note: v },
        { reason: v },
        { disqualified: v },
        { target: v },
        { target: { attemptId: v } },
        { target: { candidateKey: v } },
      ]) {
        const r = await call(fn, { quizId: q.quizId, ...body }, q.owner.token)
        expect(r.error?.status, JSON.stringify(body)).not.toBe('INTERNAL')
        // gradeQuiz takes only quizId, so it ignores the other fields
        if (fn !== 'gradeQuiz') expect(r.error).toBeDefined()
      }
    }
  })
})

describe('decidePending (F2, FR-17, Decision 5)', () => {
  it('approves a pending attempt and audits pending_approved', async () => {
    const a = await withAttempt('pending')
    const r = await call(
      'decidePending',
      { quizId: a.quizId, attemptId: a.attemptId, decision: 'approve', note: ' ok ' },
      a.owner.token,
    )
    expect(r.result).toEqual({ status: 'approved' })
    const d = (await attemptDoc(a.quizId, a.attemptId))!
    expect(d).toMatchObject({ status: 'approved', decidedBy: a.owner.uid, decisionNote: 'ok' })
    expect(d.decidedAt.toMillis()).toBeGreaterThan(0)
    expect(d.rejectedPending).not.toBe(true)
    const log = await audit(a.quizId, 'pending_approved')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actorUid: a.owner.uid })
    expect(log[0]!.before).toMatchObject({ status: 'pending' })
    expect(log[0]!.after).toMatchObject({ status: 'approved' })
  })

  it('rejects: void with rejectedPending and the note (or "rejected") as reason', async () => {
    const a = await withAttempt('pending')
    const r = await call(
      'decidePending',
      { quizId: a.quizId, attemptId: a.attemptId, decision: 'reject', note: 'not on the list' },
      a.owner.token,
    )
    expect(r.result).toEqual({ status: 'void' })
    expect(await attemptDoc(a.quizId, a.attemptId)).toMatchObject({
      status: 'void',
      voidReason: 'not on the list',
      rejectedPending: true,
      decisionNote: 'not on the list',
      decidedBy: a.owner.uid,
    })
    expect(await audit(a.quizId, 'pending_rejected')).toHaveLength(1)

    const b = await withAttempt('pending')
    await call(
      'decidePending',
      { quizId: b.quizId, attemptId: b.attemptId, decision: 'reject' },
      b.owner.token,
    )
    expect(await attemptDoc(b.quizId, b.attemptId)).toMatchObject({
      voidReason: 'rejected',
      decisionNote: null,
    })
  })

  it('a rejected candidate is blocked until an extra attempt is granted', async () => {
    const a = await withAttempt('pending')
    await call(
      'decidePending',
      { quizId: a.quizId, attemptId: a.attemptId, decision: 'reject' },
      a.owner.token,
    )
    const blocked = await call('startAttempt', { slug: a.slug, ...a.id })
    expect(blocked.error?.details).toEqual({ code: 'pending_rejected' })
    const g = await call(
      'grantExtraAttempt',
      { quizId: a.quizId, candidateKey: a.key },
      a.owner.token,
    )
    expect(g.result).toEqual({ extraAttemptsGranted: 1 })
    expect((await call('startAttempt', { slug: a.slug, ...a.id })).error).toBeUndefined()
  })

  it('only pending attempts can be decided, and nothing is written otherwise', async () => {
    for (const status of ['approved', 'in_progress', 'submitted', 'void']) {
      const a = await withAttempt(status)
      const r = await call(
        'decidePending',
        { quizId: a.quizId, attemptId: a.attemptId, decision: 'approve' },
        a.owner.token,
      )
      expect(errorOf(r)).toEqual({
        status: 'FAILED_PRECONDITION',
        details: { code: 'not_pending' },
      })
      expect((await attemptDoc(a.quizId, a.attemptId))!.status).toBe(status)
      expect(await audit(a.quizId, 'pending_approved')).toHaveLength(0)
    }
  })

  it('validates decision and note; unknown or foreign attempts are attempt_not_found', async () => {
    const a = await withAttempt('pending')
    const t = a.owner.token
    const bad = await call(
      'decidePending',
      { quizId: a.quizId, attemptId: a.attemptId, decision: 'maybe' },
      t,
    )
    expect(bad.error?.details).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'decision', code: 'decision_invalid' }],
    })
    const long = await call(
      'decidePending',
      { quizId: a.quizId, attemptId: a.attemptId, decision: 'reject', note: 'x'.repeat(501) },
      t,
    )
    expect(long.error?.details).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'note', code: 'note_too_long' }],
    })
    const typed = await call(
      'decidePending',
      { quizId: a.quizId, attemptId: a.attemptId, decision: 'reject', note: 5 },
      t,
    )
    expect(typed.error?.details).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'note', code: 'type_invalid' }],
    })
    for (const attemptId of [
      `${a.quizId}.missing`,
      'other.abc',
      a.attemptId.replace(`${a.quizId}.`, ''),
      '..',
    ]) {
      const r = await call('decidePending', { quizId: a.quizId, attemptId, decision: 'approve' }, t)
      expect(errorOf(r)).toEqual(NOT_FOUND_ATTEMPT)
    }
    expect((await attemptDoc(a.quizId, a.attemptId))!.status).toBe('pending')
  })

  it('an attempt of another quiz cannot be reached through this quiz', async () => {
    const a = await withAttempt('pending')
    const b = await withAttempt('pending')
    const r = await call(
      'decidePending',
      { quizId: a.quizId, attemptId: b.attemptId, decision: 'approve' },
      a.owner.token,
    )
    expect(errorOf(r)).toEqual(NOT_FOUND_ATTEMPT)
    expect((await attemptDoc(b.quizId, b.attemptId))!.status).toBe('pending')
  })
})

describe('grantExtraAttempt (F2)', () => {
  it('increments the counter and audits extra_attempt_granted', async () => {
    const a = await withAttempt('submitted')
    const t = a.owner.token
    expect(
      (await call('grantExtraAttempt', { quizId: a.quizId, candidateKey: a.key }, t)).result,
    ).toEqual({
      extraAttemptsGranted: 1,
    })
    expect(
      (await call('grantExtraAttempt', { quizId: a.quizId, candidateKey: a.key }, t)).result,
    ).toEqual({
      extraAttemptsGranted: 2,
    })
    const c = (await db().doc(`quizzes/${a.quizId}/candidates/${a.key}`).get()).data()!
    expect(c.extraAttemptsGranted).toBe(2)
    const log = await audit(a.quizId, 'extra_attempt_granted')
    expect(log).toHaveLength(2)
    expect(log.map((l) => l.after.extraAttemptsGranted).sort()).toEqual([1, 2])
    expect(log[0]!.after.candidateKey).toBe(a.key)
  })

  it('unknown or malformed keys are candidate_not_found', async () => {
    const a = await withAttempt('submitted')
    for (const candidateKey of [
      'nope',
      '..',
      '__a__',
      'a/b',
      'k'.repeat(201),
      5,
      null,
      undefined,
    ]) {
      const r = await call('grantExtraAttempt', { quizId: a.quizId, candidateKey }, a.owner.token)
      expect(errorOf(r)).toEqual({ status: 'NOT_FOUND', details: { code: 'candidate_not_found' } })
    }
    expect(await audit(a.quizId, 'extra_attempt_granted')).toHaveLength(0)
  })

  it('does not create a candidate and does not touch other quizzes', async () => {
    const a = await withAttempt('submitted')
    const b = await seedQuiz()
    const r = await call(
      'grantExtraAttempt',
      { quizId: b.quizId, candidateKey: a.key },
      b.owner.token,
    )
    expect(r.error?.details).toEqual({ code: 'candidate_not_found' })
    expect((await db().doc(`quizzes/${b.quizId}/candidates/${a.key}`).get()).exists).toBe(false)
  })
})

describe('voidAttempt (F2, Decision 1)', () => {
  it('voids an in-progress attempt, uses up the attempt and audits attempt_voided', async () => {
    const a = await withAttempt('in_progress')
    const t = a.owner.token
    const r = await call(
      'voidAttempt',
      { quizId: a.quizId, attemptId: a.attemptId, reason: ' stuck ' },
      t,
    )
    expect(r.result).toEqual({ ok: true })
    expect(await attemptDoc(a.quizId, a.attemptId)).toMatchObject({
      status: 'void',
      voidReason: 'stuck',
      voidedBy: a.owner.uid,
    })
    expect((await attemptDoc(a.quizId, a.attemptId))!.rejectedPending).not.toBe(true)
    const log = await audit(a.quizId, 'attempt_voided')
    expect(log).toHaveLength(1)
    expect(log[0]!.before).toMatchObject({ status: 'in_progress' })
    expect(log[0]!.after).toMatchObject({ status: 'void', reason: 'stuck' })
    // D11: a void attempt uses up the attempt; the candidate cannot start again by themselves
    expect(errorOf(await call('startAttempt', { slug: a.slug, ...a.id }))).toEqual({
      status: 'FAILED_PRECONDITION',
      details: { code: 'attempt_voided' },
    })
  })

  it('voiding a submitted attempt is allowed; voiding a void one is a no-op', async () => {
    const a = await withAttempt('submitted')
    const t = a.owner.token
    expect(
      (await call('voidAttempt', { quizId: a.quizId, attemptId: a.attemptId, reason: 'x' }, t))
        .result,
    ).toEqual({ ok: true })
    expect(
      (await call('voidAttempt', { quizId: a.quizId, attemptId: a.attemptId, reason: 'y' }, t))
        .result,
    ).toEqual({ ok: true })
    expect((await attemptDoc(a.quizId, a.attemptId))!.voidReason).toBe('x')
    expect(await audit(a.quizId, 'attempt_voided')).toHaveLength(1)
  })

  it('refuses to void a pending attempt, so the new name cannot slip past approval', async () => {
    const q = await seedQuiz({
      fiqh: 12,
      seerah: 4,
      config: {
        rules: { newNameOnSamePhone: 'approval', autoNamesPerPhone: 3, defaultCountryCode: '92' },
      },
    })
    const first = identity()
    await start(q.slug, first)
    const second = identity({ phone: first.phone })
    const held = await call('startAttempt', { slug: q.slug, ...second })
    expect(held.result).toMatchObject({ status: 'pending' })
    const attemptId = (held.result as any).attemptId as string

    const r = await call('voidAttempt', { quizId: q.quizId, attemptId, reason: 'x' }, q.owner.token)
    expect(errorOf(r)).toEqual({ status: 'FAILED_PRECONDITION', details: { code: 'not_voidable' } })
    expect((await attemptDoc(q.quizId, attemptId))!.status).toBe('pending')
    expect(await audit(q.quizId, 'attempt_voided')).toHaveLength(0)
    // the same person is still held, not started
    const again = await call('startAttempt', { slug: q.slug, ...second })
    expect(again.error?.details ?? again.result).toMatchObject(
      again.error ? { code: 'pending_approval' } : { status: 'pending' },
    )
  })

  it('needs a non-empty reason of at most 500 characters', async () => {
    const a = await withAttempt('in_progress')
    const t = a.owner.token
    const field = (reason: unknown) =>
      call('voidAttempt', { quizId: a.quizId, attemptId: a.attemptId, reason }, t).then(
        (r) => r.error?.details,
      )
    const v = (code: string) => ({ code: 'validation_failed', errors: [{ field: 'reason', code }] })
    expect(await field('')).toEqual(v('reason_required'))
    expect(await field('   ')).toEqual(v('reason_required'))
    expect(await field(undefined)).toEqual(v('reason_required'))
    expect(await field(null)).toEqual(v('reason_required'))
    expect(await field(7)).toEqual(v('type_invalid'))
    expect(await field('x'.repeat(501))).toEqual(v('reason_too_long'))
    expect((await attemptDoc(a.quizId, a.attemptId))!.status).toBe('in_progress')
  })

  it('unknown attempts are attempt_not_found', async () => {
    const a = await withAttempt('in_progress')
    const r = await call(
      'voidAttempt',
      { quizId: a.quizId, attemptId: `${a.quizId}.zzz`, reason: 'x' },
      a.owner.token,
    )
    expect(errorOf(r)).toEqual(NOT_FOUND_ATTEMPT)
  })
})

describe('setDisqualified (F2, FR-41)', () => {
  it('disqualifies and un-disqualifies an attempt', async () => {
    const a = await withAttempt('submitted')
    const t = a.owner.token
    const target = { attemptId: a.attemptId }
    const r = await call(
      'setDisqualified',
      { quizId: a.quizId, target, disqualified: true, reason: ' copied ' },
      t,
    )
    expect(r.result).toEqual({ ok: true })
    const d = (await attemptDoc(a.quizId, a.attemptId))!.disqualified
    expect(d).toMatchObject({ reason: 'copied', by: a.owner.uid })
    expect(d.at.toMillis()).toBeGreaterThan(0)
    expect(await audit(a.quizId, 'attempt_disqualified')).toHaveLength(1)

    await call('setDisqualified', { quizId: a.quizId, target, disqualified: false }, t)
    expect((await attemptDoc(a.quizId, a.attemptId))!.disqualified).toBeNull()
    const undone = await audit(a.quizId, 'disqualification_undone')
    expect(undone).toHaveLength(1)
    expect(undone[0]!.before).toMatchObject({ reason: 'copied' })
  })

  it('disqualifies and un-disqualifies a candidate', async () => {
    const a = await withAttempt('submitted')
    const t = a.owner.token
    const target = { candidateKey: a.key }
    await call(
      'setDisqualified',
      { quizId: a.quizId, target, disqualified: true, reason: 'impostor' },
      t,
    )
    const ref = db().doc(`quizzes/${a.quizId}/candidates/${a.key}`)
    expect((await ref.get()).data()!.disqualified).toMatchObject({
      reason: 'impostor',
      by: a.owner.uid,
    })
    expect(await audit(a.quizId, 'candidate_disqualified')).toHaveLength(1)
    await call('setDisqualified', { quizId: a.quizId, target, disqualified: false }, t)
    expect((await ref.get()).data()!.disqualified).toBeNull()
    expect(await audit(a.quizId, 'disqualification_undone')).toHaveLength(1)
  })

  it('needs a reason to disqualify, and exactly one target', async () => {
    const a = await withAttempt('submitted')
    const t = a.owner.token
    const err = (body: Record<string, unknown>) =>
      call('setDisqualified', { quizId: a.quizId, ...body }, t).then((r) => r.error?.details)
    const target = { attemptId: a.attemptId }
    const v = (field: string, code: string) => ({
      code: 'validation_failed',
      errors: [{ field, code }],
    })
    expect(await err({ target, disqualified: true })).toEqual(v('reason', 'reason_required'))
    expect(await err({ target, disqualified: true, reason: '  ' })).toEqual(
      v('reason', 'reason_required'),
    )
    expect(await err({ target, disqualified: true, reason: 'x'.repeat(501) })).toEqual(
      v('reason', 'reason_too_long'),
    )
    expect(await err({ target, disqualified: 'yes', reason: 'r' })).toEqual(
      v('disqualified', 'type_invalid'),
    )
    expect(
      await err({ target: { attemptId: a.attemptId, candidateKey: a.key }, disqualified: false }),
    ).toEqual(v('target', 'target_invalid'))
    expect(await err({ target: {}, disqualified: false })).toEqual(v('target', 'target_invalid'))
    expect(await err({ target: 'x', disqualified: false })).toEqual(v('target', 'type_invalid'))
    expect((await attemptDoc(a.quizId, a.attemptId))!.disqualified).toBeNull()
  })

  it('unknown targets are attempt_not_found / candidate_not_found', async () => {
    const a = await withAttempt('submitted')
    const t = a.owner.token
    const r1 = await call(
      'setDisqualified',
      {
        quizId: a.quizId,
        target: { attemptId: `${a.quizId}.zz` },
        disqualified: true,
        reason: 'r',
      },
      t,
    )
    expect(errorOf(r1)).toEqual(NOT_FOUND_ATTEMPT)
    const r2 = await call(
      'setDisqualified',
      { quizId: a.quizId, target: { candidateKey: 'zz' }, disqualified: false },
      t,
    )
    expect(errorOf(r2)).toEqual({ status: 'NOT_FOUND', details: { code: 'candidate_not_found' } })
    expect(
      (await db().collection('auditLog').get()).docs.filter((d) =>
        d.data().action.includes('disqualif'),
      ),
    ).toHaveLength(0)
  })
})
