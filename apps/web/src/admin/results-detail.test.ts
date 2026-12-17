import { describe, expect, it } from 'vitest'
import { detailQuestions, toAttemptDetail, toBankQuestion } from './results-detail.js'

const ts = (ms: number) => ({ toMillis: () => ms })

const bank = new Map([
  [
    'q1',
    toBankQuestion('q1', {
      text: { en: 'Capital of France?', ur: 'فرانس کا دارالحکومت؟' },
      options: { en: ['Berlin', 'Paris', 'Rome'], ur: ['برلن', 'پیرس', 'روم'] },
      correctIndex: 1,
    }),
  ],
  [
    'q2',
    toBankQuestion('q2', {
      text: { en: '2+2?' },
      options: { en: ['3', '4'] },
      correctIndex: 1,
    }),
  ],
])

describe('toAttemptDetail', () => {
  it('reads ids, option order, canonical answers and the tab log', () => {
    const d = toAttemptDetail('a1', {
      language: 'ur',
      status: 'submitted',
      questionIds: ['q1', 'q2'],
      optionOrder: { q1: [2, 0, 1] },
      answers: { q1: { selectedIndex: 1, result: 'correct' } },
      tabEvents: [
        { leftAt: 10, returnedAt: 30, awayMs: 20 },
        { leftAt: 50, returnedAt: null, awayMs: 0 },
      ],
      tabSwitchCount: 2,
      startedAt: ts(1000),
      submittedAt: ts(9000),
      timeTakenSec: 8,
    })
    expect(d).toMatchObject({
      attemptId: 'a1',
      language: 'ur',
      questionIds: ['q1', 'q2'],
      timeTakenSec: 8,
      tabSwitchCount: 2,
    })
    expect(d.tabEvents).toEqual([
      { leftAt: 10, returnedAt: 30, awayMs: 20 },
      { leftAt: 50, returnedAt: null, awayMs: 0 },
    ])
  })
})

describe('detailQuestions', () => {
  const detail = toAttemptDetail('a1', {
    language: 'ur',
    questionIds: ['q1', 'q2', 'gone'],
    // display position 0 shows canonical option 2, position 1 canonical 0, position 2 canonical 1
    optionOrder: { q1: [2, 0, 1], q2: [1, 0] },
    answers: {
      q1: { selectedIndex: 1, result: 'correct' }, // canonical 1 = Paris, shown at position 2
      q2: { selectedIndex: 0, result: 'wrong' },
      gone: { selectedIndex: 0, result: 'unanswered' },
    },
  })

  it('shows options in the attempt display order, with canonical chosen and correct marked', () => {
    const [q1] = detailQuestions(detail, bank)
    expect(q1!.text).toBe('فرانس کا دارالحکومت؟')
    expect(q1!.lang).toBe('ur')
    expect(q1!.options.map((o) => o.text)).toEqual(['روم', 'برلن', 'پیرس'])
    expect(q1!.options.map((o) => o.canonicalIndex)).toEqual([2, 0, 1])
    expect(q1!.options.map((o) => o.chosen)).toEqual([false, false, true])
    expect(q1!.options.map((o) => o.correct)).toEqual([false, false, true])
    expect(q1!.result).toBe('correct')
  })

  it('marks a wrong choice and the correct option separately', () => {
    const q2 = detailQuestions(detail, bank)[1]!
    // the attempt is Urdu but q2 has no Urdu text: falls back to English and says so
    expect(q2.lang).toBe('en')
    expect(q2.fallbackLang).toBe(true)
    expect(q2.options.map((o) => o.text)).toEqual(['4', '3'])
    expect(q2.options.map((o) => o.chosen)).toEqual([false, true])
    expect(q2.options.map((o) => o.correct)).toEqual([true, false])
    expect(q2.result).toBe('wrong')
  })

  it('reports a question that left the bank without options', () => {
    const q = detailQuestions(detail, bank)[2]!
    expect(q).toMatchObject({ id: 'gone', missing: true, options: [], result: 'unanswered' })
  })

  it('uses canonical order when optionOrder is missing or damaged', () => {
    const d = toAttemptDetail('a', {
      language: 'en',
      questionIds: ['q1', 'q2'],
      optionOrder: { q2: [5, 5] },
      answers: { q1: { selectedIndex: 2 } },
    })
    const [a, b] = detailQuestions(d, bank)
    expect(a!.options.map((o) => o.text)).toEqual(['Berlin', 'Paris', 'Rome'])
    expect(a!.options.map((o) => o.chosen)).toEqual([false, false, true])
    expect(b!.options.map((o) => o.text)).toEqual(['3', '4'])
    expect(a!.result).toBe('wrong') // derived when the stored result is absent
  })

  it('treats a skipped question as unanswered with nothing chosen', () => {
    const d = toAttemptDetail('a', {
      language: 'en',
      questionIds: ['q1'],
      answers: { q1: { selectedIndex: null, result: 'unanswered' } },
    })
    const q = detailQuestions(d, bank)[0]!
    expect(q.options.some((o) => o.chosen)).toBe(false)
    expect(q.result).toBe('unanswered')
  })
})
