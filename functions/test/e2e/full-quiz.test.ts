/* eslint-disable @typescript-eslint/no-explicit-any */
import { Timestamp } from 'firebase-admin/firestore'
import { beforeAll, describe, expect, it } from 'vitest'
import {
  RESULT_COLUMNS,
  buildResultRows,
  groupByPhone,
  resultsCsv,
  type ResultAttemptInput,
} from '@quiz/shared'
import {
  call,
  clearFirestore,
  createUser,
  db,
  validConfig,
  type TestUser,
} from '../integration/helpers.js'

// Stage G2: one quiz, driven through the callables only. Candidate i answers exactly i of the
// 20 questions correctly (the rest wrong), so after grading, ranks are fully determined:
// candidate 19 is rank 1 ... candidate 0 is rank 20. Candidate TIMED_OUT answers its first
// i questions correctly and then runs out of time: the rest are unanswered.

const N = 20
const PER_ATTEMPT = 20
const TIMED_OUT = 13
const SHARED_PHONE = [0, 1] // two candidates, one phone, different names
const FS = process.env.FIRESTORE_EMULATOR_HOST ?? '127.0.0.1:8080'

// Option text carries its canonical index so the test can pick a display position without
// reading the stored shuffle.
const optText = (lang: string, qid: string, c: number) => `${lang}|${qid}|c${c}`
const correctOf = (n: number) => n % 4

const forbiddenKey = /correct|score|result|wrong|unanswered|marks|rank/i
/** Every key path in a response (recursively) that must never reach a candidate. */
function forbiddenPaths(v: unknown, path = ''): string[] {
  if (Array.isArray(v)) return v.flatMap((x, i) => forbiddenPaths(x, `${path}[${i}]`))
  if (v && typeof v === 'object') {
    return Object.entries(v).flatMap(([k, x]) => [
      ...(forbiddenKey.test(k) ? [`${path}.${k}`] : []),
      ...forbiddenPaths(x, `${path}.${k}`),
    ])
  }
  return []
}

type Seen = { name: string; response: unknown }
const candidateResponses: Seen[] = []
/** A candidate callable (no auth); every response is kept for the generic scan. */
async function cc(name: string, data: unknown) {
  const r = await call(name, data)
  if (r.error) throw new Error(`${name} failed: ${JSON.stringify(r.error)}`)
  candidateResponses.push({ name, response: r.result })
  return r.result as any
}

// Firestore REST value -> plain JS (timestamps become epoch ms), for reading as the owner.
function decode(v: any): any {
  if ('stringValue' in v) return v.stringValue
  if ('integerValue' in v) return Number(v.integerValue)
  if ('doubleValue' in v) return v.doubleValue
  if ('booleanValue' in v) return v.booleanValue
  if ('nullValue' in v) return null
  if ('timestampValue' in v) return Date.parse(v.timestampValue)
  if ('arrayValue' in v) return (v.arrayValue.values ?? []).map(decode)
  if ('mapValue' in v) {
    return Object.fromEntries(
      Object.entries(v.mapValue.fields ?? {}).map(([k, x]) => [k, decode(x)]),
    )
  }
  throw new Error(`unknown value ${JSON.stringify(v)}`)
}
async function readCollection(path: string, token?: string) {
  const res = await fetch(
    `http://${FS}/v1/projects/demo-quiz/databases/(default)/documents/${path}?pageSize=300`,
    { headers: token ? { authorization: `Bearer ${token}` } : {} },
  )
  if (!res.ok) return { status: res.status, docs: [] as { id: string; data: any }[] }
  const body = (await res.json()) as { documents?: any[] }
  const docs = (body.documents ?? []).map((d) => ({
    id: String(d.name).split('/').pop() as string,
    data: decode({ mapValue: { fields: d.fields } }),
  }))
  return { status: res.status, docs }
}

let owner: TestUser
let outsider: TestUser
let quizId: string
let slug: string
const attemptOf: Record<number, { attemptId: string; token: string }> = {}
const submitStatus: Record<number, string> = {}
const identities = Array.from({ length: N }, (_, i) => ({
  language: i % 2 === 0 ? 'ur' : 'en',
  name: `Candidate${i}`,
  fatherName: `Father${i}`,
  phone: SHARED_PHONE.includes(i) ? '03001110000' : `0300${(2000000 + i).toString()}`,
}))

async function runCandidate(i: number) {
  const id = identities[i]!
  const pub = await cc('getQuizPublic', { slug })
  expect(pub.open).toBe(true)
  const started = await cc('startAttempt', { slug, ...id })
  expect(started.status).toBe('started')
  const creds = { attemptId: started.attemptId, attemptToken: started.attemptToken }
  attemptOf[i] = { attemptId: started.attemptId, token: started.attemptToken }
  const current = await cc('getCurrentQuestion', creds)
  expect(current.question).toEqual(started.question)

  const wanted = i // number of correct answers for this candidate
  let q = started.question as { id: string; options: string[] }
  const answers = i === TIMED_OUT ? wanted : N
  for (let k = 0; k < PER_ATTEMPT; k++) {
    if (k === answers) break // the timed-out candidate stops here
    const qn = Number(q.id.slice(1)) // bank ids look like f3 / s2: any number works as the key
    const canonical = k < wanted ? correctOf(qn) : (correctOf(qn) + 1) % 4
    const pos = q.options.findIndex((o) => o === optText(id.language, q.id, canonical))
    expect(pos, `option for ${q.id}`).toBeGreaterThanOrEqual(0)
    const saved = await cc('saveAnswer', { ...creds, questionIndex: k, selectedIndex: pos })
    if (k < PER_ATTEMPT - 1) {
      expect(saved.status).toBe('in_progress')
      q = saved.question
    } else {
      expect(saved.status).toBe('last_answered')
    }
  }
  if (i === TIMED_OUT) {
    // move the deadline into the past (as the integration tests do) so submit times out
    await db()
      .doc(`quizzes/${quizId}/attempts/${started.attemptId}`)
      .update({ deadlineAt: Timestamp.fromMillis(Date.now() - 60_000) })
  }
  const submitted = await cc('submitAttempt', creds)
  submitStatus[i] = submitted.status
}

beforeAll(async () => {
  await clearFirestore()
  owner = await createUser()
  outsider = await createUser()
  const config = validConfig({
    questionsPerAttempt: PER_ATTEMPT,
    categories: [
      { id: 'fiqh', name: 'Fiqh', count: 12 },
      { id: 'seerah', name: 'Seerah', count: 8 },
    ],
    languages: ['ur', 'en'],
  })
  slug = config.slug
  const created = await call('createQuiz', { config }, owner.token)
  expect(created.error).toBeUndefined()
  quizId = (created.result as any).quizId

  const bank = [
    ...Array.from({ length: 16 }, (_, n) => ({ id: `f${n}`, cat: 'fiqh', n })),
    ...Array.from({ length: 10 }, (_, n) => ({ id: `s${n}`, cat: 'seerah', n })),
  ]
  const imported = await call(
    'importQuestions',
    {
      quizId,
      fileName: 'bank.csv',
      mapping: {},
      rowsTotal: bank.length,
      problemCount: 0,
      onExisting: 'update',
      questions: bank.map((b, row) => ({
        externalId: b.id,
        categoryId: b.cat,
        text: { ur: `ur ${b.id}`, en: `en ${b.id}` },
        options: {
          ur: [0, 1, 2, 3].map((c) => optText('ur', b.id, c)),
          en: [0, 1, 2, 3].map((c) => optText('en', b.id, c)),
        },
        correctIndex: correctOf(Number(b.id.slice(1))),
        image: null,
        active: true,
        sourceRow: row + 2,
      })),
    },
    owner.token,
  )
  expect(imported.error).toBeUndefined()
  expect(imported.result).toMatchObject({ created: bank.length, updated: 0, skipped: 0 })
  const open = await call('setManualState', { quizId, state: 'open' }, owner.token)
  expect(open.error).toBeUndefined()

  // Warm-up, as on event day (docs/runbook.md): one start before the parallel burst, so the
  // function workers are running and the quiz is already locked. Without it the first 20 starts
  // overlap on cold workers and an unlocked quiz document and the Firestore emulator answers
  // "Transaction lock timeout" (INTERNAL) for most of them; see load/README.md. The warm-up
  // candidate is deleted again so the test sees exactly its 20 candidates.
  const warm = await call('startAttempt', {
    slug,
    language: 'en',
    name: 'Warm',
    fatherName: 'Up',
    phone: '03009990000',
  })
  expect(warm.error).toBeUndefined()
  for (const sub of ['attempts', 'candidates', 'phones']) {
    await db().recursiveDelete(db().collection(`quizzes/${quizId}/${sub}`))
  }
})

describe('full quiz through the callables', () => {
  it('runs 20 candidates in parallel, grades, reads and exports', async () => {
    await Promise.all(identities.map((_, i) => runCandidate(i)))

    // statuses: everyone submitted, except the one that ran out of time
    for (let i = 0; i < N; i++) {
      expect(submitStatus[i], `candidate ${i}`).toBe(i === TIMED_OUT ? 'timed_out' : 'submitted')
    }

    // no candidate-facing response ever carried an answer key, result or score
    expect(candidateResponses.length).toBeGreaterThan(N * (PER_ATTEMPT + 3))
    const leaks = candidateResponses.flatMap((r) =>
      forbiddenPaths(r.response).map((p) => `${r.name}${p}`),
    )
    expect(leaks).toEqual([])
    // the scan would notice one: sanity check of the scanner itself
    expect(forbiddenPaths({ a: [{ correctIndex: 1 }], b: { result: 'x', score: 2 } })).toHaveLength(
      3,
    )

    // nothing graded before gradeQuiz: counts are still zero in storage
    const before = await db().doc(`quizzes/${quizId}/attempts/${attemptOf[5]!.attemptId}`).get()
    expect(before.data()!.correctCount).toBe(0)
    expect(before.data()!.gradedAt ?? null).toBeNull()

    // only the owner may grade
    const denied = await call('gradeQuiz', { quizId }, outsider.token)
    expect(denied.error?.status).toBe('PERMISSION_DENIED')
    const graded = await call('gradeQuiz', { quizId }, owner.token)
    expect(graded.result).toEqual({ graded: N, missingQuestionIds: [] })
    // idempotent
    expect((await call('gradeQuiz', { quizId }, owner.token)).result).toMatchObject({ graded: N })

    // owner reads attempts and candidates through the security rules
    // signed out and a signed-in non-owner are both refused by the rules
    for (const who of [undefined, outsider.token]) {
      expect((await readCollection(`quizzes/${quizId}/attempts`, who)).status).toBe(403)
    }
    const att = await readCollection(`quizzes/${quizId}/attempts`, owner.token)
    const cand = await readCollection(`quizzes/${quizId}/candidates`, owner.token)
    expect(att.status).toBe(200)
    expect(att.docs).toHaveLength(N)
    expect(cand.docs).toHaveLength(N)

    const byId = new Map(att.docs.map((d) => [d.id, d.data]))
    for (let i = 0; i < N; i++) {
      const a = byId.get(attemptOf[i]!.attemptId)!
      const timedOut = i === TIMED_OUT
      expect(a.status, `candidate ${i}`).toBe(timedOut ? 'timed_out' : 'submitted')
      expect(a.correctCount, `candidate ${i} correct`).toBe(i)
      expect(a.wrongCount, `candidate ${i} wrong`).toBe(timedOut ? 0 : N - i)
      expect(a.unansweredCount, `candidate ${i} unanswered`).toBe(timedOut ? N - i : 0)
      expect(typeof a.gradedAt).toBe('number')
      // every assigned question carries a result after grading
      expect(Object.keys(a.answers)).toHaveLength(PER_ATTEMPT)
    }

    // buildResultRows over exactly what the owner read
    const attempts: ResultAttemptInput[] = att.docs.map(({ id, data: d }) => ({
      attemptId: id,
      candidateKey: d.candidateKey,
      status: d.status,
      finishedAt: d.submittedAt,
      correctCount: d.correctCount,
      wrongCount: d.wrongCount,
      unansweredCount: d.unansweredCount,
      timeTakenSec: d.timeTakenSec,
      attemptDisqualified: d.disqualified != null,
      candidateDisqualified: false,
      language: d.language,
      windowId: d.windowId ?? null,
      tabSwitchCount: d.tabSwitchCount ?? 0,
      tabAwayMs: d.tabAwayMs ?? 0,
      flags: d.flags ?? [],
      isRedo: d.isRedo === true,
      attemptDisqualifiedReason: null,
      gradedAt: d.gradedAt,
    }))
    const candidates = Object.fromEntries(
      cand.docs.map(({ id, data: c }) => [
        id,
        {
          name: c.name,
          fatherName: c.fatherName,
          phoneNorm: c.phoneNorm,
          disqualifiedReason: null,
        },
      ]),
    )
    const rows = buildResultRows({
      attempts,
      candidates,
      settings: { marksPerQuestion: 1, negativeMarking: { enabled: false, penalty: 0.25 } },
    })
    expect(rows).toHaveLength(N)
    rows.forEach((r, idx) => {
      // best first: candidate 19 ranks 1st, candidate 0 ranks 20th
      const i = N - 1 - idx
      expect(r.rank, r.name).toBe(idx + 1)
      expect(r.name).toBe(`Candidate${i}`)
      expect(r.score).toBe(i)
      expect(r.correctCount).toBe(i)
      expect(r.status).toBe(i === TIMED_OUT ? 'timed_out' : 'submitted')
      expect(r.attemptId).toBe(attemptOf[i]!.attemptId)
    })
    expect(rows.find((r) => r.name === `Candidate${TIMED_OUT}`)!.rank).toBe(N - TIMED_OUT)

    // two candidates share one phone and are both listed, with different names
    const groups = groupByPhone(rows)
    expect(groups).toHaveLength(1)
    expect(groups[0]!.rows.map((r) => r.name).sort()).toEqual(['Candidate0', 'Candidate1'])

    // CSV: BOM, CRLF, header, one line per row in rank order
    const csv = resultsCsv(rows, {})
    expect(csv.charCodeAt(0)).toBe(0xfeff)
    const lines = csv.slice(1).split('\r\n').filter(Boolean)
    expect(lines).toHaveLength(N + 1)
    expect(lines[0]).toBe(RESULT_COLUMNS.join(','))
    const col = (line: string, name: (typeof RESULT_COLUMNS)[number]) =>
      line.split(',')[RESULT_COLUMNS.indexOf(name)]
    lines.slice(1).forEach((line, idx) => {
      const i = N - 1 - idx
      expect(col(line, 'rank')).toBe(String(idx + 1))
      expect(col(line, 'name')).toBe(`Candidate${i}`)
      expect(col(line, 'score')).toBe(String(i))
      expect(col(line, 'correct')).toBe(String(i))
      expect(col(line, 'unanswered')).toBe(i === TIMED_OUT ? String(N - i) : '0')
    })
  })
})
