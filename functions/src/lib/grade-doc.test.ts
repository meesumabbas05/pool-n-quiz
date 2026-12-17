import { describe, expect, it } from 'vitest'
import { planGrade } from './grade-doc.js'

const correct = new Map([
  ['q1', 0],
  ['q2', 2],
  ['q3', 1],
])

describe('planGrade', () => {
  it('grades every assigned question and fills in unanswered ones', () => {
    const plan = planGrade(
      {
        questionIds: ['q1', 'q2', 'q3'],
        answers: {
          q1: { selectedIndex: 0, answeredAt: 'T1' },
          q2: { selectedIndex: 3, answeredAt: 'T2' },
        },
      },
      correct,
    )
    expect(plan.patch).toEqual({
      answers: {
        q1: { selectedIndex: 0, answeredAt: 'T1', result: 'correct' },
        q2: { selectedIndex: 3, answeredAt: 'T2', result: 'wrong' },
        q3: { selectedIndex: null, answeredAt: null, result: 'unanswered' },
      },
      correctCount: 1,
      wrongCount: 1,
      unansweredCount: 1,
    })
    expect(plan.missing).toEqual([])
    expect(plan.unchanged).toBe(false)
  })

  it('treats a skipped answer as unanswered and keeps its stored fields', () => {
    const plan = planGrade(
      { questionIds: ['q1'], answers: { q1: { selectedIndex: null, answeredAt: 'T' } } },
      correct,
    )
    expect(plan.patch.answers.q1).toEqual({
      selectedIndex: null,
      answeredAt: 'T',
      result: 'unanswered',
    })
    expect(plan.patch.unansweredCount).toBe(1)
  })

  it('grades a question missing from the bank as unanswered and reports it', () => {
    const plan = planGrade(
      {
        questionIds: ['q1', 'gone', 'gone2'],
        answers: { gone: { selectedIndex: 1, answeredAt: 'T' }, q1: { selectedIndex: 0 } },
      },
      correct,
    )
    expect(plan.missing).toEqual(['gone', 'gone2'])
    expect(plan.patch).toMatchObject({ correctCount: 1, wrongCount: 0, unansweredCount: 2 })
    expect(plan.patch.answers.gone).toEqual({
      selectedIndex: 1,
      answeredAt: 'T',
      result: 'unanswered',
    })
  })

  it('is idempotent: grading a graded attempt again changes nothing', () => {
    const first = planGrade(
      { questionIds: ['q1', 'q2'], answers: { q1: { selectedIndex: 0 } } },
      correct,
    )
    const graded = { questionIds: ['q1', 'q2'], ...first.patch, gradedAt: 'G' }
    const again = planGrade(graded, correct)
    expect(again.patch).toEqual(first.patch)
    expect(again.unchanged).toBe(true)
    expect(planGrade({ ...graded, gradedAt: null }, correct).unchanged).toBe(false)
  })

  it('regrades when the answer key changed', () => {
    const graded = {
      questionIds: ['q1'],
      answers: { q1: { selectedIndex: 0, answeredAt: null, result: 'correct' } },
      correctCount: 1,
      wrongCount: 0,
      unansweredCount: 0,
      gradedAt: 'G',
    }
    const plan = planGrade(graded, new Map([['q1', 2]]))
    expect(plan.unchanged).toBe(false)
    expect(plan.patch).toMatchObject({ correctCount: 0, wrongCount: 1 })
  })

  it('survives odd stored data', () => {
    expect(planGrade({}, correct).patch).toEqual({
      answers: {},
      correctCount: 0,
      wrongCount: 0,
      unansweredCount: 0,
    })
    const plan = planGrade({ questionIds: ['q1', 5, 'q1'], answers: 'x' }, correct)
    expect(plan.patch.unansweredCount).toBe(1)
  })

  it('keeps answers of questions that are not assigned', () => {
    const plan = planGrade({ questionIds: ['q1'], answers: { zz: { selectedIndex: 1 } } }, correct)
    expect(plan.patch.answers.zz).toEqual({ selectedIndex: 1 })
  })
})
