/* eslint-disable @typescript-eslint/no-explicit-any */
import { beforeEach, describe, expect, it } from 'vitest'
import { writeImport } from '../../src/lib/import-batch.js'
import { call, clearFirestore, createUser, db, validConfig } from './helpers.js'

beforeEach(clearFirestore)

async function setup() {
  const u = await createUser()
  const config = validConfig()
  const r = await call('createQuiz', { config }, u.token)
  expect(r.error).toBeUndefined()
  return { u, quizId: (r.result as { quizId: string }).quizId }
}

const q = (n: number | string, over: Record<string, unknown> = {}) => ({
  externalId: `Q-${n}`,
  categoryId: 'fiqh',
  text: { ur: `سوال ${n}`, en: `Question ${n}` },
  options: { ur: ['ا', 'ب', 'ج'], en: ['a', 'b', 'c'] },
  correctIndex: 1,
  image: null,
  active: true,
  sourceRow: 2,
  ...over,
})

const importInput = (quizId: string, questions: unknown[], over: Record<string, unknown> = {}) => ({
  quizId,
  fileName: 'bank.csv',
  mapping: { category: { column: 1 }, question_en: { column: 2 }, image: { fixed: 'x' } },
  rowsTotal: questions.length,
  problemCount: 0,
  onExisting: 'update',
  questions,
  ...over,
})

async function audit(quizId: string, action: string) {
  const s = await db().collection('auditLog').where('quizId', '==', quizId).get()
  return s.docs.map((d) => d.data()).filter((d) => d.action === action)
}
const questionIds = async (quizId: string) =>
  (await db().collection(`quizzes/${quizId}/questions`).get()).docs.map((d) => d.id).sort()

describe('access rules shared by the question callables', () => {
  it.each(['importQuestions', 'undoImportBatch', 'saveQuestion', 'setQuestionActive'])(
    '%s needs sign-in, an existing quiz and the owner',
    async (name) => {
      const { u, quizId } = await setup()
      const other = await createUser()
      const anon = await call(name, { quizId })
      expect(anon.error?.status).toBe('UNAUTHENTICATED')
      expect(anon.error?.details).toEqual({ code: 'unauthenticated' })
      const missing = await call(name, { quizId: 'nope' }, u.token)
      expect(missing.error?.status).toBe('NOT_FOUND')
      expect(missing.error?.details).toEqual({ code: 'quiz_not_found' })
      const notOwner = await call(name, { quizId }, other.token)
      expect(notOwner.error?.status).toBe('PERMISSION_DENIED')
      expect(notOwner.error?.details).toEqual({ code: 'not_owner' })
    },
  )
})

describe('importQuestions', () => {
  it('creates questions, generates ids, writes the batch doc and the audit entry', async () => {
    const { u, quizId } = await setup()
    const input = importInput(quizId, [q(1), q('x', { externalId: null })], { problemCount: 2 })
    const r = await call('importQuestions', input, u.token)
    expect(r.error).toBeUndefined()
    const res = r.result as { batchId: string; created: number; updated: number; skipped: number }
    expect(res).toMatchObject({ created: 2, updated: 0, skipped: 0 })

    const ids = await questionIds(quizId)
    expect(ids).toHaveLength(2)
    expect(ids).toContain('Q-1')
    const doc = (await db().doc(`quizzes/${quizId}/questions/Q-1`).get()).data()!
    expect(doc).toMatchObject({
      externalId: 'Q-1',
      categoryId: 'fiqh',
      text: { ur: 'سوال 1', en: 'Question 1' },
      options: { ur: ['ا', 'ب', 'ج'], en: ['a', 'b', 'c'] },
      correctIndex: 1,
      image: null,
      active: true,
      importBatchId: res.batchId,
    })
    expect(doc.sourceRow).toBeUndefined()
    expect(doc.createdAt.toDate).toBeTypeOf('function')
    expect(doc.updatedAt.toDate).toBeTypeOf('function')
    const generatedId = ids.find((i) => i !== 'Q-1')!
    const gen = (await db().doc(`quizzes/${quizId}/questions/${generatedId}`).get()).data()!
    expect(gen.externalId).toBe(generatedId)

    const batch = (await db().doc(`quizzes/${quizId}/importBatches/${res.batchId}`).get()).data()!
    expect(batch).toMatchObject({
      fileName: 'bank.csv',
      mapping: input.mapping,
      rowsTotal: 2,
      rowsImported: 2,
      problemCount: 2,
      createdBy: u.uid,
      undone: false,
    })
    expect([...batch.createdIds].sort()).toEqual(ids)
    expect(batch.updatedIds).toEqual([])
    expect(batch.createdAt.toDate).toBeTypeOf('function')

    const log = await audit(quizId, 'questions_imported')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actorUid: u.uid, before: null })
    expect(log[0]!.after).toMatchObject({ batchId: res.batchId, created: 2, skipped: 0 })
  })

  it('update overwrites an existing id and keeps its previous version; skip leaves it alone', async () => {
    const { u, quizId } = await setup()
    await call('importQuestions', importInput(quizId, [q(1), q(2)]), u.token)
    const createdAt = (await db().doc(`quizzes/${quizId}/questions/Q-1`).get()).data()!.createdAt

    const upd = await call(
      'importQuestions',
      importInput(quizId, [q(1, { text: { ur: 'نیا', en: 'New' } }), q(3)], {
        onExisting: 'update',
      }),
      u.token,
    )
    const res = upd.result as { batchId: string; created: number; updated: number; skipped: number }
    expect(res).toMatchObject({ created: 1, updated: 1, skipped: 0 })
    const now = (await db().doc(`quizzes/${quizId}/questions/Q-1`).get()).data()!
    expect(now.text.en).toBe('New')
    expect(now.importBatchId).toBe(res.batchId)
    expect(now.createdAt.isEqual(createdAt)).toBe(true)
    const prev = (
      await db().doc(`quizzes/${quizId}/importBatches/${res.batchId}/previous/Q-1`).get()
    ).data()!
    expect(prev.text.en).toBe('Question 1')
    const batch = (await db().doc(`quizzes/${quizId}/importBatches/${res.batchId}`).get()).data()!
    expect(batch).toMatchObject({ createdIds: ['Q-3'], updatedIds: ['Q-1'], rowsImported: 2 })

    const skip = await call(
      'importQuestions',
      importInput(quizId, [q(2, { text: { ur: 'x', en: 'Changed' } }), q(4)], {
        onExisting: 'skip',
      }),
      u.token,
    )
    expect(skip.result).toMatchObject({ created: 1, updated: 0, skipped: 1 })
    expect((await db().doc(`quizzes/${quizId}/questions/Q-2`).get()).data()!.text.en).toBe(
      'Question 2',
    )
    const skipBatch = (
      await db()
        .doc(`quizzes/${quizId}/importBatches/${(skip.result as any).batchId}`)
        .get()
    ).data()!
    expect(skipBatch.rowsImported).toBe(1)
  })

  it('rejects more than 2000 questions', async () => {
    const { u, quizId } = await setup()
    const r = await call('importQuestions', importInput(quizId, new Array(2001).fill(0)), u.token)
    expect(r.error?.status).toBe('INVALID_ARGUMENT')
    expect(r.error?.details).toEqual({ code: 'too_many_questions' })
    expect(await questionIds(quizId)).toEqual([])
  })

  it('re-validates every question and writes nothing when any is invalid', async () => {
    const { u, quizId } = await setup()
    const r = await call(
      'importQuestions',
      importInput(quizId, [
        q(1),
        q(2, { categoryId: 'nope' }),
        q(3, { correctIndex: 3 }),
        q(4, { options: { ur: ['a', 'b'], en: ['a', 'b', 'c'] } }),
        q(5, { text: { ur: 'x' } }),
        q(6, { options: { ur: ['a'], en: ['a'] }, correctIndex: 0 }),
        q(1),
        'junk',
      ]),
      u.token,
    )
    expect(r.error?.status).toBe('INVALID_ARGUMENT')
    const d = r.error!.details as any
    expect(d.code).toBe('validation_failed')
    const byField = (f: string) =>
      d.errors.filter((e: any) => e.field === f).map((e: any) => e.code)
    expect(byField('questions[0]')).toEqual([])
    expect(byField('questions[1]')).toEqual(['unknown_category'])
    expect(byField('questions[2]')).toEqual(['correct_out_of_range'])
    expect(byField('questions[3]')).toEqual(['option_count_mismatch'])
    expect(byField('questions[4]')).toEqual(['missing_question_text'])
    expect(byField('questions[5]')).toEqual(['too_few_options'])
    expect(byField('questions[6]')).toEqual(['duplicate_id'])
    expect(byField('questions[7]')).toEqual(['type_invalid'])
    expect(await questionIds(quizId)).toEqual([])
    expect((await db().collection(`quizzes/${quizId}/importBatches`).get()).size).toBe(0)
    expect(await audit(quizId, 'questions_imported')).toEqual([])
  })

  it('checks types and sizes of every input field', async () => {
    const { u, quizId } = await setup()
    const bad = async (
      input: Record<string, unknown>,
      expected: { field: string; code: string },
    ) => {
      const r = await call('importQuestions', { ...importInput(quizId, [q(1)]), ...input }, u.token)
      expect(r.error?.status).toBe('INVALID_ARGUMENT')
      expect((r.error!.details as any).code).toBe('validation_failed')
      expect((r.error!.details as any).errors).toContainEqual(expected)
    }
    await bad({ fileName: 5 }, { field: 'fileName', code: 'type_invalid' })
    await bad({ fileName: 'x'.repeat(201) }, { field: 'fileName', code: 'file_name_too_long' })
    await bad({ mapping: 'x' }, { field: 'mapping', code: 'type_invalid' })
    await bad({ mapping: { bogus: { column: 0 } } }, { field: 'mapping', code: 'type_invalid' })
    await bad({ mapping: { category: { column: -2 } } }, { field: 'mapping', code: 'type_invalid' })
    await bad({ rowsTotal: '3' }, { field: 'rowsTotal', code: 'type_invalid' })
    await bad({ problemCount: 1_000_001 }, { field: 'problemCount', code: 'type_invalid' })
    await bad({ onExisting: 'overwrite' }, { field: 'onExisting', code: 'type_invalid' })
    await bad({ questions: {} }, { field: 'questions', code: 'type_invalid' })
    await bad(
      { questions: [q(1, { text: { ur: 'x'.repeat(2001), en: 'y' } })] },
      { field: 'questions[0]', code: 'text_too_long' },
    )
    await bad(
      { questions: [q(1, { options: { ur: ['a', 'b'.repeat(501)], en: ['a', 'b'] } })] },
      { field: 'questions[0]', code: 'option_too_long' },
    )
    await bad(
      { questions: [q(1, { image: 'i'.repeat(1001) })] },
      { field: 'questions[0]', code: 'image_too_long' },
    )
    await bad(
      { questions: [q(1, { active: 'yes' })] },
      { field: 'questions[0]', code: 'type_invalid' },
    )
    await bad(
      { questions: [q(1, { externalId: 'a/b' })] },
      { field: 'questions[0]', code: 'invalid_id' },
    )
    for (const id of ['.', '..', '__x__']) {
      await bad(
        { questions: [q(1, { externalId: id })] },
        { field: 'questions[0]', code: 'invalid_id' },
      )
    }
    await bad(
      { questions: [q(1, { externalId: 7 })] },
      { field: 'questions[0]', code: 'type_invalid' },
    )
    await bad(
      { questions: [q(1, { correctIndex: '1' })] },
      { field: 'questions[0]', code: 'type_invalid' },
    )
    expect(await questionIds(quizId)).toEqual([])
  })

  it('imports 2000 questions including 700 overwrites (more than 500 write operations)', async () => {
    const { u, quizId } = await setup()
    const first = Array.from({ length: 700 }, (_, i) => q(i))
    expect(
      (await call('importQuestions', importInput(quizId, first), u.token)).error,
    ).toBeUndefined()
    const all = Array.from({ length: 2000 }, (_, i) =>
      q(i, i < 700 ? { text: { ur: 'نیا', en: 'Updated' } } : {}),
    )
    const r = await call('importQuestions', importInput(quizId, all), u.token)
    expect(r.error).toBeUndefined()
    const res = r.result as { batchId: string; created: number; updated: number }
    expect(res).toMatchObject({ created: 1300, updated: 700 })
    expect((await db().collection(`quizzes/${quizId}/questions`).get()).size).toBe(2000)
    expect(
      (await db().collection(`quizzes/${quizId}/importBatches/${res.batchId}/previous`).get()).size,
    ).toBe(700)
    const batch = (await db().doc(`quizzes/${quizId}/importBatches/${res.batchId}`).get()).data()!
    expect(batch.createdIds).toHaveLength(1300)
    expect(batch.updatedIds).toHaveLength(700)
    expect((await db().doc(`quizzes/${quizId}/questions/Q-5`).get()).data()!.text.en).toBe(
      'Updated',
    )
  }, 120000)
})

describe('writeImport cleanup', () => {
  it('rolls back created and updated questions and removes the batch when a write fails part way', async () => {
    const { quizId } = await setup()
    const f = db()
    await f.doc(`quizzes/${quizId}/questions/Q-1`).set({ text: { en: 'original' }, active: true })
    const base = (externalId: string | null) => ({
      externalId,
      categoryId: 'fiqh',
      text: { ur: 'x', en: 'y' },
      options: { ur: ['a', 'b'], en: ['a', 'b'] },
      correctIndex: 0,
      image: null,
      active: true,
    })
    const questions = [base('Q-1'), ...Array.from({ length: 1100 }, (_, i) => base(`N-${i}`))]
    await expect(
      writeImport({
        firestore: f,
        quizId,
        uid: 'u',
        meta: {
          fileName: 'f',
          mapping: {},
          rowsTotal: 1101,
          problemCount: 0,
          onExisting: 'update',
        },
        questions,
        hooks: {
          afterQuestionChunk: (i) => {
            if (i === 1) throw new Error('boom')
          },
        },
      }),
    ).rejects.toThrow('boom')
    expect(await questionIds(quizId)).toEqual(['Q-1'])
    expect((await f.doc(`quizzes/${quizId}/questions/Q-1`).get()).data()).toEqual({
      text: { en: 'original' },
      active: true,
    })
    expect((await f.collection(`quizzes/${quizId}/importBatches`).get()).size).toBe(0)
  }, 60000)
})

describe('undoImportBatch', () => {
  it('deletes created questions, restores updated ones, marks the batch undone', async () => {
    const { u, quizId } = await setup()
    await call('importQuestions', importInput(quizId, [q(1), q(2)]), u.token)
    const second = await call(
      'importQuestions',
      importInput(quizId, [q(1, { text: { ur: 'نیا', en: 'New' } }), q(3)]),
      u.token,
    )
    const batchId = (second.result as { batchId: string }).batchId
    const r = await call('undoImportBatch', { quizId, batchId }, u.token)
    expect(r.error).toBeUndefined()
    expect(r.result).toEqual({ deleted: 1, restored: 1 })
    expect(await questionIds(quizId)).toEqual(['Q-1', 'Q-2'])
    expect((await db().doc(`quizzes/${quizId}/questions/Q-1`).get()).data()!.text.en).toBe(
      'Question 1',
    )
    const batch = (await db().doc(`quizzes/${quizId}/importBatches/${batchId}`).get()).data()!
    expect(batch.undone).toBe(true)
    const log = await audit(quizId, 'import_undone')
    expect(log).toHaveLength(1)
    expect(log[0]).toMatchObject({ actorUid: u.uid })
  })

  it('a second undo fails with already_undone and changes nothing', async () => {
    const { u, quizId } = await setup()
    const imp = await call('importQuestions', importInput(quizId, [q(1)]), u.token)
    const batchId = (imp.result as { batchId: string }).batchId
    await call('undoImportBatch', { quizId, batchId }, u.token)
    const again = await call('undoImportBatch', { quizId, batchId }, u.token)
    expect(again.error?.status).toBe('FAILED_PRECONDITION')
    expect(again.error?.details).toEqual({ code: 'already_undone' })
    expect(await audit(quizId, 'import_undone')).toHaveLength(1)
  })

  it('unknown or malformed batch ids are batch_not_found', async () => {
    const { u, quizId } = await setup()
    for (const batchId of ['nope', '', 5, 'a/b', '.', '..', '__x__', undefined]) {
      const r = await call('undoImportBatch', { quizId, batchId }, u.token)
      expect(r.error?.status).toBe('NOT_FOUND')
      expect(r.error?.details).toEqual({ code: 'batch_not_found' })
    }
  })

  it('undoes a large batch (more than 500 operations)', async () => {
    const { u, quizId } = await setup()
    const imp = await call(
      'importQuestions',
      importInput(
        quizId,
        Array.from({ length: 1200 }, (_, i) => q(i)),
      ),
      u.token,
    )
    const r = await call(
      'undoImportBatch',
      { quizId, batchId: (imp.result as any).batchId },
      u.token,
    )
    expect(r.result).toEqual({ deleted: 1200, restored: 0 })
    expect(await questionIds(quizId)).toEqual([])
  }, 60000)
})

describe('saveQuestion', () => {
  const body = (extra: Record<string, unknown> = {}) => {
    return { ...q(1), sourceRow: undefined, ...extra }
  }

  it('creates with the given externalId, overwrites on a second save, and audits', async () => {
    const { u, quizId } = await setup()
    const r = await call('saveQuestion', { quizId, question: body() }, u.token)
    expect(r.result).toEqual({ questionId: 'Q-1' })
    const doc = (await db().doc(`quizzes/${quizId}/questions/Q-1`).get()).data()!
    expect(doc).toMatchObject({ externalId: 'Q-1', importBatchId: null, correctIndex: 1 })
    const created = doc.createdAt

    const again = await call(
      'saveQuestion',
      { quizId, question: body({ text: { ur: 'ن', en: 'Edited' }, correctIndex: 2 }) },
      u.token,
    )
    expect(again.result).toEqual({ questionId: 'Q-1' })
    const edited = (await db().doc(`quizzes/${quizId}/questions/Q-1`).get()).data()!
    expect(edited.text.en).toBe('Edited')
    expect(edited.createdAt.isEqual(created)).toBe(true)
    const log = await audit(quizId, 'question_saved')
    expect(log).toHaveLength(2)
    expect(log.some((l) => l.before === null)).toBe(true)
  })

  it('uses questionId when given, and generates an id when neither id is given', async () => {
    const { u, quizId } = await setup()
    const a = await call(
      'saveQuestion',
      { quizId, question: body({ externalId: null, questionId: 'MY-ID' }) },
      u.token,
    )
    expect(a.result).toEqual({ questionId: 'MY-ID' })
    expect((await db().doc(`quizzes/${quizId}/questions/MY-ID`).get()).data()!.externalId).toBe(
      'MY-ID',
    )
    const b = await call('saveQuestion', { quizId, question: body({ externalId: null }) }, u.token)
    const id = (b.result as { questionId: string }).questionId
    expect(id).toMatch(/^[A-Za-z0-9]{20}$/)
    expect((await db().doc(`quizzes/${quizId}/questions/${id}`).get()).data()!.externalId).toBe(id)
  })

  it('applies the same validation and size limits as import', async () => {
    const { u, quizId } = await setup()
    const code = async (extra: Record<string, unknown>) => {
      const r = await call('saveQuestion', { quizId, question: body(extra) }, u.token)
      expect(r.error?.status).toBe('INVALID_ARGUMENT')
      return (r.error!.details as any).errors.map((e: any) => e.code)
    }
    expect(await code({ categoryId: 'zzz' })).toEqual(['unknown_category'])
    expect(await code({ text: { ur: 'x'.repeat(2001), en: 'y' } })).toEqual(['text_too_long'])
    expect(await code({ options: { ur: ['a', 'b'], en: ['a', 'b'] }, correctIndex: 5 })).toEqual([
      'correct_out_of_range',
    ])
    expect(await code({ questionId: 'bad id' })).toEqual(['invalid_id'])
    for (const id of ['.', '..', '__x__']) {
      expect(await code({ questionId: id })).toEqual(['invalid_id'])
      expect(await code({ externalId: id })).toEqual(['invalid_id'])
    }
    expect(await code({ questionId: 5 })).toEqual(['type_invalid'])
    expect(await code({ active: 'x' })).toEqual(['type_invalid'])
    const notObj = await call('saveQuestion', { quizId, question: 'x' }, u.token)
    expect((notObj.error!.details as any).errors).toEqual([
      { field: 'question', code: 'type_invalid' },
    ])
    expect(await questionIds(quizId)).toEqual([])
  })
})

describe('setQuestionActive', () => {
  it('toggles active and writes question_deactivated / question_activated', async () => {
    const { u, quizId } = await setup()
    await call('importQuestions', importInput(quizId, [q(1)]), u.token)
    const off = await call(
      'setQuestionActive',
      { quizId, questionId: 'Q-1', active: false },
      u.token,
    )
    expect(off.result).toEqual({ ok: true })
    expect((await db().doc(`quizzes/${quizId}/questions/Q-1`).get()).data()!.active).toBe(false)
    expect(await audit(quizId, 'question_deactivated')).toHaveLength(1)
    await call('setQuestionActive', { quizId, questionId: 'Q-1', active: true }, u.token)
    expect((await db().doc(`quizzes/${quizId}/questions/Q-1`).get()).data()!.active).toBe(true)
    expect(await audit(quizId, 'question_activated')).toHaveLength(1)
  })

  it('unknown question is question_not_found; non-boolean active is rejected', async () => {
    const { u, quizId } = await setup()
    for (const questionId of ['nope', 5, 'a/b', '.', '..', '__x__', undefined]) {
      const r = await call('setQuestionActive', { quizId, questionId, active: true }, u.token)
      expect(r.error?.status).toBe('NOT_FOUND')
      expect(r.error?.details).toEqual({ code: 'question_not_found' })
    }
    const r = await call('setQuestionActive', { quizId, questionId: 'x', active: 'no' }, u.token)
    expect((r.error!.details as any).errors).toEqual([{ field: 'active', code: 'type_invalid' }])
  })
})
