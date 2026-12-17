import { beforeEach, describe, expect, it } from 'vitest'
import { finishDuplicate, type QuestionWriter } from '../../src/lib/duplicate.js'
import { clearFirestore, db } from './helpers.js'

beforeEach(clearFirestore)

async function seed() {
  const f = db()
  await f.doc('quizzes/src/questions/q1').set({ a: 1 })
  await f.doc('quizzes/src/questions/q2').set({ a: 2 })
  // the half-made duplicate as the transaction leaves it
  await f.doc('quizzes/new').set({ slug: 'copy', ownerUid: 'u' })
  await f.doc('slugs/copy').set({ quizId: 'new' })
  return f
}

const args = (f: ReturnType<typeof db>, makeWriter?: () => QuestionWriter) => ({
  firestore: f,
  fromQuizId: 'src',
  newQuizId: 'new',
  slug: 'copy',
  uid: 'u',
  makeWriter,
})

describe('finishDuplicate', () => {
  it('copies the questions and only then writes the quiz_duplicated audit entry', async () => {
    const f = await seed()
    await finishDuplicate(args(f))
    const qs = await f.collection('quizzes/new/questions').get()
    expect(qs.docs.map((d) => d.id).sort()).toEqual(['q1', 'q2'])
    const log = await f.collection('auditLog').get()
    expect(log.docs.map((d) => d.data())).toEqual([
      expect.objectContaining({
        action: 'quiz_duplicated',
        quizId: 'new',
        actorUid: 'u',
        before: null,
        after: { fromQuizId: 'src' },
      }),
    ])
  })

  it('detects a failed write, removes quiz, slug and copied questions, writes no audit', async () => {
    const f = await seed()
    let n = 0
    const failing = (): QuestionWriter => {
      const real = f.bulkWriter()
      return {
        // first question is really written, the second one fails
        create: (ref, data) =>
          n++ === 0 ? real.create(ref, data) : Promise.reject(new Error('write failed')),
        close: () => real.close(),
      }
    }
    await expect(finishDuplicate(args(f, failing))).rejects.toThrow('write failed')
    expect((await f.doc('quizzes/new').get()).exists).toBe(false)
    expect((await f.doc('slugs/copy').get()).exists).toBe(false)
    expect((await f.collection('quizzes/new/questions').get()).size).toBe(0)
    expect((await f.collection('auditLog').get()).size).toBe(0)
    // the source is untouched
    expect((await f.collection('quizzes/src/questions').get()).size).toBe(2)
  })
})
