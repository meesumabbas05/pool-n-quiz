/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from 'vitest'
import { call, clearFirestore, createUser, db, validConfig } from './helpers.js'

beforeEach(clearFirestore)

async function create(token: string, overrides = {}) {
  const config = validConfig(overrides)
  const r = await call('createQuiz', { config }, token)
  expect(r.error).toBeUndefined()
  return { config, quizId: (r.result as { quizId: string }).quizId }
}

async function audit(quizId: string | null) {
  const s = await db().collection('auditLog').where('quizId', '==', quizId).get()
  return s.docs.map((d) => d.data())
}

describe('createQuiz (B2)', () => {
  it('requires sign-in', async () => {
    const r = await call('createQuiz', { config: validConfig() })
    expect(r.error?.status).toBe('UNAUTHENTICATED')
    expect(r.error?.details).toEqual({ code: 'unauthenticated' })
  })

  it('stores the quiz, reserves the slug and writes quiz_created', async () => {
    const u = await createUser()
    const { config, quizId } = await create(u.token)
    const quiz = (await db().doc(`quizzes/${quizId}`).get()).data()!
    expect(quiz).toMatchObject({
      ...config,
      ownerUid: u.uid,
      archived: false,
      manualState: { state: null, until: null, setAt: null },
      lockedAt: null,
    })
    expect(quiz.createdAt.toDate).toBeTypeOf('function')
    expect(quiz.updatedAt.toDate).toBeTypeOf('function')
    expect((await db().doc(`slugs/${config.slug}`).get()).data()).toEqual({ quizId })
    const log = await audit(quizId)
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ action: 'quiz_created', actorUid: u.uid, before: null })
    expect(log[0]!.after).toEqual(config)
  })

  it('does not store fields outside the config', async () => {
    const u = await createUser()
    const config = { ...validConfig(), ownerUid: 'someone-else', lockedAt: 5, archived: true }
    const r = await call('createQuiz', { config }, u.token)
    const quiz = (
      await db()
        .doc(`quizzes/${(r.result as { quizId: string }).quizId}`)
        .get()
    ).data()!
    expect(quiz.ownerUid).toBe(u.uid)
    expect(quiz.lockedAt).toBeNull()
    expect(quiz.archived).toBe(false)
  })

  it('returns every validation error with the shared shape and writes nothing', async () => {
    const u = await createUser()
    const config = validConfig({ title: ' ', durationSec: 0, questionsPerAttempt: 9 })
    const r = await call('createQuiz', { config }, u.token)
    expect(r.error?.status).toBe('INVALID_ARGUMENT')
    const details = r.error?.details as { code: string; errors: { field: string; code: string }[] }
    expect(details.code).toBe('validation_failed')
    expect(details.errors).toEqual(
      expect.arrayContaining([
        { field: 'title', code: 'title_required' },
        { field: 'durationSec', code: 'duration_invalid' },
        { field: 'categories', code: 'categories_sum_mismatch' },
      ]),
    )
    expect((await db().collection('quizzes').get()).size).toBe(0)
    expect((await db().collection('slugs').get()).size).toBe(0)
  })

  it.each([
    [
      'negativeMarking.enabled',
      (c: any) => (c.negativeMarking.enabled = { deep: 1 }),
      'type_invalid',
    ],
    [
      'rules.newNameOnSamePhone',
      (c: any) => (c.rules.newNameOnSamePhone = 'Approval'),
      'new_name_rule_invalid',
    ],
    ['display.shuffleOptions', (c: any) => (c.display.shuffleOptions = 'no'), 'type_invalid'],
    ['title', (c: any) => (c.title = 'x'.repeat(2_000_000)), 'title_too_long'],
    ['durationSec', (c: any) => (c.durationSec = 1e12), 'duration_invalid'],
    ['marksPerQuestion', (c: any) => (c.marksPerQuestion = 1e300), 'marks_invalid'],
  ])('rejects %s in create and update', async (field, patch, code) => {
    const u = await createUser()
    const bad = validConfig()
    patch(bad)
    const expected = { code: 'validation_failed', errors: [{ field, code }] }
    const r = await call('createQuiz', { config: bad }, u.token)
    expect(r.error?.details).toEqual(expected)
    const { config, quizId } = await create(u.token)
    const patched = structuredClone(config)
    patch(patched)
    const r2 = await call('updateQuiz', { quizId, config: patched }, u.token)
    expect(r2.error?.details).toEqual(expected)
    expect((await db().collection('quizzes').get()).size).toBe(1)
  })

  it('treats a missing or garbage config as a validation failure', async () => {
    const u = await createUser()
    for (const data of [{}, { config: 'x' }, { config: { categories: 'x' } }]) {
      const r = await call('createQuiz', data, u.token)
      expect(r.error?.status).toBe('INVALID_ARGUMENT')
      expect((r.error?.details as { code: string }).code).toBe('validation_failed')
    }
  })

  it('rejects a taken slug with already-exists / slug_taken, even across users', async () => {
    const a = await createUser()
    const b = await createUser()
    const { config } = await create(a.token)
    const r = await call('createQuiz', { config }, b.token)
    expect(r.error?.status).toBe('ALREADY_EXISTS')
    expect(r.error?.details).toEqual({ code: 'slug_taken' })
    expect((await db().collection('quizzes').get()).size).toBe(1)
  })

  it('lets exactly one of many parallel creates with the same slug win', async () => {
    const users = await Promise.all([createUser(), createUser(), createUser(), createUser()])
    const config = validConfig({ slug: 'race-slug' })
    const results = await Promise.all(
      Array.from({ length: 12 }, (_, i) => call('createQuiz', { config }, users[i % 4]!.token)),
    )
    const wins = results.filter((r) => r.result)
    const losses = results.filter((r) => r.error)
    expect(wins).toHaveLength(1)
    expect(losses).toHaveLength(11)
    for (const l of losses) expect(l.error?.details).toEqual({ code: 'slug_taken' })
    expect((await db().collection('quizzes').get()).size).toBe(1)
    const quizId = (wins[0]!.result as { quizId: string }).quizId
    expect((await db().doc('slugs/race-slug').get()).data()).toEqual({ quizId })
    expect(await audit(quizId)).toHaveLength(1)
  })
})

describe('updateQuiz (B2)', () => {
  it('updates config, bumps updatedAt, audits only changed fields', async () => {
    const u = await createUser()
    const { config, quizId } = await create(u.token)
    const before = (await db().doc(`quizzes/${quizId}`).get()).data()!
    const next = { ...config, title: 'Renamed', negativeMarking: { enabled: true, penalty: 0.5 } }
    const r = await call('updateQuiz', { quizId, config: next }, u.token)
    expect(r.result).toEqual({ ok: true })
    const after = (await db().doc(`quizzes/${quizId}`).get()).data()!
    expect(after).toMatchObject({ title: 'Renamed', negativeMarking: next.negativeMarking })
    expect(after.ownerUid).toBe(u.uid)
    expect(after.createdAt.isEqual(before.createdAt)).toBe(true)
    expect(after.updatedAt.toMillis()).toBeGreaterThanOrEqual(before.updatedAt.toMillis())
    const entry = (await audit(quizId)).find((e) => e.action === 'quiz_updated')!
    expect(entry.before).toEqual({ title: config.title, negativeMarking: config.negativeMarking })
    expect(entry.after).toEqual({ title: 'Renamed', negativeMarking: next.negativeMarking })
  })

  it('enforces auth, existence and ownership', async () => {
    const a = await createUser()
    const b = await createUser()
    const { config, quizId } = await create(a.token)
    expect((await call('updateQuiz', { quizId, config })).error?.details).toEqual({
      code: 'unauthenticated',
    })
    const other = await call('updateQuiz', { quizId, config }, b.token)
    expect(other.error?.status).toBe('PERMISSION_DENIED')
    expect(other.error?.details).toEqual({ code: 'not_owner' })
    const missing = await call('updateQuiz', { quizId: 'nope', config }, a.token)
    expect(missing.error?.status).toBe('NOT_FOUND')
    expect(missing.error?.details).toEqual({ code: 'quiz_not_found' })
  })

  it('validates the full new config', async () => {
    const u = await createUser()
    const { config, quizId } = await create(u.token)
    const r = await call('updateQuiz', { quizId, config: { ...config, languages: [] } }, u.token)
    expect(r.error?.status).toBe('INVALID_ARGUMENT')
    expect(r.error?.details).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'languages', code: 'no_languages' }],
    })
  })

  it('refuses to change the slug', async () => {
    const u = await createUser()
    const { config, quizId } = await create(u.token)
    const r = await call(
      'updateQuiz',
      { quizId, config: { ...config, slug: 'other-slug' } },
      u.token,
    )
    expect(r.error?.status).toBe('FAILED_PRECONDITION')
    expect(r.error?.details).toEqual({ code: 'slug_immutable' })
    expect((await db().doc('slugs/other-slug').get()).exists).toBe(false)
  })

  it('rejects a default country code change on a locked quiz, allows it before locking', async () => {
    const u = await createUser()
    const { config, quizId } = await create(u.token)
    const next = { ...config, rules: { ...config.rules, defaultCountryCode: '1' } }
    expect((await call('updateQuiz', { quizId, config: next }, u.token)).result).toEqual({
      ok: true,
    })
    await db().doc(`quizzes/${quizId}`).update({ lockedAt: new Date() })
    const r = await call('updateQuiz', { quizId, config }, u.token)
    expect(r.error?.status).toBe('FAILED_PRECONDITION')
    expect(r.error?.details).toEqual({
      code: 'locked_fields',
      fields: ['rules.defaultCountryCode'],
    })
    expect((await db().doc(`quizzes/${quizId}`).get()).data()!.rules.defaultCountryCode).toBe('1')
  })

  it('freezes locked fields once lockedAt is set but still allows negative marking', async () => {
    const u = await createUser()
    const { config, quizId } = await create(u.token)
    await db().doc(`quizzes/${quizId}`).update({ lockedAt: new Date() })

    const bad = {
      ...config,
      title: 'Changed too',
      durationSec: 600,
      marksPerQuestion: 2,
      questionsPerAttempt: 3,
      categories: [{ id: 'fiqh', name: 'Fiqh', count: 3 }],
    }
    const r = await call('updateQuiz', { quizId, config: bad }, u.token)
    expect(r.error?.status).toBe('FAILED_PRECONDITION')
    const details = r.error?.details as { code: string; fields: string[] }
    expect(details.code).toBe('locked_fields')
    expect([...details.fields].sort()).toEqual(
      ['categories', 'durationSec', 'marksPerQuestion', 'questionsPerAttempt'].sort(),
    )
    expect((await db().doc(`quizzes/${quizId}`).get()).data()!.title).toBe(config.title)

    const ok = await call(
      'updateQuiz',
      {
        quizId,
        config: { ...config, title: 'Fine', negativeMarking: { enabled: true, penalty: 1 } },
      },
      u.token,
    )
    expect(ok.result).toEqual({ ok: true })
    const stored = (await db().doc(`quizzes/${quizId}`).get()).data()!
    expect(stored.title).toBe('Fine')
    expect(stored.negativeMarking).toEqual({ enabled: true, penalty: 1 })
  })
})

describe('duplicateQuiz (B2)', () => {
  async function seedQuestions(quizId: string) {
    const col = db().collection(`quizzes/${quizId}/questions`)
    await col.doc('q1').set({ categoryId: 'fiqh', correctIndex: 1, active: true })
    await col.doc('q2').set({ categoryId: 'seerah', correctIndex: 0, active: false })
    await db().doc(`quizzes/${quizId}/windows/w1`).set({ startAt: 1 })
    await db().doc(`quizzes/${quizId}/candidates/c1`).set({ name: 'x' })
    await db().doc(`quizzes/${quizId}/attempts/a1`).set({ status: 'submitted' })
  }

  it('copies config and questions only, with a fresh state, and audits quiz_duplicated', async () => {
    const u = await createUser()
    const { config, quizId } = await create(u.token)
    await seedQuestions(quizId)
    await db()
      .doc(`quizzes/${quizId}`)
      .update({
        lockedAt: new Date(),
        archived: true,
        manualState: { state: 'open', until: null, setAt: new Date() },
      })
    const r = await call('duplicateQuiz', { quizId, slug: 'copy-one' }, u.token)
    const newId = (r.result as { quizId: string }).quizId
    expect(newId).not.toBe(quizId)
    const copy = (await db().doc(`quizzes/${newId}`).get()).data()!
    expect(copy).toMatchObject({
      ...config,
      slug: 'copy-one',
      title: `${config.title} (copy)`,
      archived: false,
      lockedAt: null,
      ownerUid: u.uid,
      manualState: { state: null, until: null, setAt: null },
    })
    expect((await db().doc('slugs/copy-one').get()).data()).toEqual({ quizId: newId })
    const qs = await db().collection(`quizzes/${newId}/questions`).get()
    expect(qs.docs.map((d) => [d.id, d.data()]).sort()).toEqual([
      ['q1', { categoryId: 'fiqh', correctIndex: 1, active: true }],
      ['q2', { categoryId: 'seerah', correctIndex: 0, active: false }],
    ])
    for (const sub of [
      'windows',
      'candidates',
      'attempts',
      'phones',
      'redoRequests',
      'importBatches',
    ]) {
      expect((await db().collection(`quizzes/${newId}/${sub}`).get()).size).toBe(0)
    }
    const log = await audit(newId)
    expect(log.find((e) => e.action === 'quiz_duplicated')!.after).toEqual({ fromQuizId: quizId })
  })

  it('uses a given title, validates and reserves the new slug, and checks ownership', async () => {
    const a = await createUser()
    const b = await createUser()
    const { config, quizId } = await create(a.token)
    const ok = await call('duplicateQuiz', { quizId, slug: 'copy-two', title: 'Round 2' }, a.token)
    const copy = (
      await db()
        .doc(`quizzes/${(ok.result as { quizId: string }).quizId}`)
        .get()
    ).data()!
    expect(copy.title).toBe('Round 2')

    const taken = await call('duplicateQuiz', { quizId, slug: config.slug }, a.token)
    expect(taken.error?.status).toBe('ALREADY_EXISTS')
    expect(taken.error?.details).toEqual({ code: 'slug_taken' })

    const bad = await call('duplicateQuiz', { quizId, slug: 'Bad Slug' }, a.token)
    expect(bad.error?.details).toEqual({
      code: 'validation_failed',
      errors: [{ field: 'slug', code: 'slug_invalid' }],
    })

    expect(
      (await call('duplicateQuiz', { quizId, slug: 'copy-x' }, b.token)).error?.details,
    ).toEqual({
      code: 'not_owner',
    })
    expect(
      (await call('duplicateQuiz', { quizId: 'nope', slug: 'copy-y' }, a.token)).error?.details,
    ).toEqual({
      code: 'quiz_not_found',
    })
    expect((await call('duplicateQuiz', { quizId, slug: 'copy-z' })).error?.details).toEqual({
      code: 'unauthenticated',
    })
  })
})

describe('archiveQuiz (B2)', () => {
  it('archives and unarchives with audit entries, owner only', async () => {
    const a = await createUser()
    const b = await createUser()
    const { quizId } = await create(a.token)
    expect((await call('archiveQuiz', { quizId, archived: true }, a.token)).result).toEqual({
      ok: true,
    })
    expect((await db().doc(`quizzes/${quizId}`).get()).data()!.archived).toBe(true)
    await call('archiveQuiz', { quizId, archived: false }, a.token)
    expect((await db().doc(`quizzes/${quizId}`).get()).data()!.archived).toBe(false)
    const actions = (await audit(quizId)).map((e) => e.action).sort()
    expect(actions).toEqual(['quiz_archived', 'quiz_created', 'quiz_unarchived'])

    const other = await call('archiveQuiz', { quizId, archived: true }, b.token)
    expect(other.error?.status).toBe('PERMISSION_DENIED')
    expect(other.error?.details).toEqual({ code: 'not_owner' })
    expect(
      (await call('archiveQuiz', { quizId: 'nope', archived: true }, a.token)).error?.details,
    ).toEqual({
      code: 'quiz_not_found',
    })
    expect((await call('archiveQuiz', { quizId, archived: true })).error?.details).toEqual({
      code: 'unauthenticated',
    })
    const bad = await call('archiveQuiz', { quizId, archived: 'yes' }, a.token)
    expect(bad.error?.status).toBe('INVALID_ARGUMENT')
  })
})
