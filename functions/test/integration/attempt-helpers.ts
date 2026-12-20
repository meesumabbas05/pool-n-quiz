import type { Lang, QuizConfig } from '@quiz/shared'
import { call, createUser, db, validConfig, type CallResult, type TestUser } from './helpers.js'

export type Seeded = {
  owner: TestUser
  quizId: string
  slug: string
  config: QuizConfig
}

/** Question text/options are derived from the id so tests can tell display from canonical order. */
export const optionText = (id: string, lang: Lang, i: number) => `${lang}:${id}:o${i}`
export const correctOf = (n: number) => n % 4

/** Writes a question straight into the bank (as importQuestions would). */
export async function seedQuestion(
  quizId: string,
  id: string,
  categoryId: string,
  n: number,
  extra: Record<string, unknown> = {},
) {
  await db()
    .doc(`quizzes/${quizId}/questions/${id}`)
    .set({
      externalId: id,
      categoryId,
      text: { ur: `ur:${id}`, en: `en:${id}`, ro: `ro:${id}` },
      options: {
        ur: [0, 1, 2, 3].map((i) => optionText(id, 'ur', i)),
        en: [0, 1, 2, 3].map((i) => optionText(id, 'en', i)),
        ro: [0, 1, 2, 3].map((i) => optionText(id, 'ro', i)),
      },
      correctIndex: correctOf(n),
      image: null,
      active: true,
      importBatchId: null,
      ...extra,
    })
}

/**
 * Creates an owner and a quiz (default config: 3 fiqh + 1 seerah, ur + en) with a bank of
 * `fiqh` and `seerah` questions, then opens it with the manual switch.
 */
export async function seedQuiz(
  opts: { config?: Partial<QuizConfig>; fiqh?: number; seerah?: number; open?: boolean } = {},
): Promise<Seeded> {
  const owner = await createUser()
  const config = validConfig(opts.config)
  const r = await call('createQuiz', { config }, owner.token)
  if (r.error) throw new Error(`createQuiz failed: ${JSON.stringify(r.error)}`)
  const quizId = (r.result as { quizId: string }).quizId
  const cat = config.categories
  for (let i = 0; i < (opts.fiqh ?? 9); i++) await seedQuestion(quizId, `f${i}`, cat[0]!.id, i)
  if (cat[1]) {
    for (let i = 0; i < (opts.seerah ?? 3); i++) await seedQuestion(quizId, `s${i}`, cat[1].id, i)
  }
  if (opts.open !== false) await setState(owner, quizId, 'open')
  return { owner, quizId, slug: config.slug, config }
}

export async function setState(
  owner: TestUser,
  quizId: string,
  state: 'open' | 'closed' | null,
  closeAfterHours?: number,
) {
  const r = await call('setManualState', { quizId, state, closeAfterHours }, owner.token)
  if (r.error) throw new Error(`setManualState failed: ${JSON.stringify(r.error)}`)
}

let counter = 0
/** Letters-only suffix for a counter (names are English letters only, Decision 9). */
export function letters(n: number): string {
  let out = ''
  let v = n
  do {
    out = String.fromCharCode(97 + (v % 26)) + out
    v = Math.floor(v / 26)
  } while (v > 0)
  return out
}
/** A fresh, valid candidate identity (distinct phone and names each call). */
export function identity(overrides: Record<string, unknown> = {}) {
  const n = 3000000 + counter++
  return {
    language: 'ur',
    name: `Ali ${letters(n)}`,
    fatherName: `Khan ${letters(n)}`,
    phone: `0${n.toString().padStart(10, '3')}`,
    dob: '2012-05-06',
    ...overrides,
  }
}

export type Started = {
  status: 'started' | 'resumed'
  attemptId: string
  attemptToken: string
  submissionId: string | null
  deadlineAt: number
  serverNow: number
  questionCount: number
  questionIndex: number
  question: { id: string; text: string; options: string[]; image: string | null }
}

export async function start(slug: string, id: Record<string, unknown>): Promise<Started> {
  const r = await call('startAttempt', { slug, ...id })
  if (r.error) throw new Error(`startAttempt failed: ${JSON.stringify(r.error)}`)
  return r.result as unknown as Started
}

export const attemptDoc = async (quizId: string, attemptId: string) =>
  (await db().doc(`quizzes/${quizId}/attempts/${attemptId}`).get()).data()

export const errorOf = (r: CallResult) => ({ status: r.error?.status, details: r.error?.details })
