import { describe, expect, expectTypeOf, it } from 'vitest'
import type {
  AnswerResult,
  Attempt,
  AttemptStatus,
  Candidate,
  Category,
  Lang,
  ManualState,
  NegativeMarking,
  Phone,
  Question,
  QuizConfig,
  QuizWindow,
} from './types.js'

describe('types', () => {
  it('has the contract unions', () => {
    expectTypeOf<Lang>().toEqualTypeOf<'ur' | 'en' | 'ro'>()
    expectTypeOf<AnswerResult>().toEqualTypeOf<'correct' | 'wrong' | 'unanswered'>()
    expectTypeOf<AttemptStatus>().toEqualTypeOf<
      'pending' | 'approved' | 'in_progress' | 'submitted' | 'timed_out' | 'void'
    >()
  })

  it('has the contract shapes', () => {
    expectTypeOf<Category>().toEqualTypeOf<{ id: string; name: string; count: number }>()
    expectTypeOf<NegativeMarking>().toEqualTypeOf<{ enabled: boolean; penalty: number }>()
    expectTypeOf<ManualState['state']>().toEqualTypeOf<'open' | 'closed' | null>()
    expectTypeOf<ManualState['until']>().toEqualTypeOf<number | null>()
    expectTypeOf<ManualState['setAt']>().toEqualTypeOf<number | null>()
    expectTypeOf<QuizWindow['label']>().toEqualTypeOf<string | undefined>()
    expectTypeOf<Phone['seenCounts']>().toEqualTypeOf<Record<string, number>>()
    expectTypeOf<QuizConfig['rules']['newNameOnSamePhone']>().toEqualTypeOf<'auto' | 'approval'>()
    expectTypeOf<QuizConfig['display']['tabWarningText']>().toEqualTypeOf<
      Partial<Record<Lang, string>>
    >()
    expectTypeOf<Question['correctIndex']>().toEqualTypeOf<number>()
    expectTypeOf<Candidate['extraAttemptsGranted']>().toEqualTypeOf<number>()
    expectTypeOf<Attempt['status']>().toEqualTypeOf<AttemptStatus>()
  })

  it('accepts a complete QuizConfig literal', () => {
    const config: QuizConfig = {
      title: 'T',
      slug: 'abc',
      durationSec: 600,
      questionsPerAttempt: 2,
      categories: [{ id: 'c1', name: 'GK', count: 2 }],
      languages: ['ur', 'en'],
      marksPerQuestion: 1,
      negativeMarking: { enabled: true, penalty: 0.25 },
      rules: { newNameOnSamePhone: 'auto', autoNamesPerPhone: 3, defaultCountryCode: '92' },
      display: { shuffleOptions: true, autoSubmitAfterSwitches: 0, tabWarningText: { en: 'Stay' } },
    }
    expect(config.categories).toHaveLength(1)
  })
})
