import { describe, expect, it } from 'vitest'
import { createAttemptStore } from './store.js'

const memory = () => {
  const m = new Map<string, string>()
  return {
    m,
    getItem: (k: string) => m.get(k) ?? null,
    setItem: (k: string, v: string) => void m.set(k, v),
    removeItem: (k: string) => void m.delete(k),
  }
}

describe('attempt store (E3)', () => {
  it('keeps the attempt under quiz-attempt:{slug} and the language under quiz-lang:{slug}', () => {
    const s = memory()
    const store = createAttemptStore('maths', s)
    store.saveAttempt({ attemptId: 'a.b', attemptToken: 'tok' })
    store.saveLang('ur')
    expect(JSON.parse(s.m.get('quiz-attempt:maths')!)).toEqual({
      attemptId: 'a.b',
      attemptToken: 'tok',
    })
    expect(s.m.get('quiz-lang:maths')).toBe('ur')
    expect(store.loadAttempt()).toEqual({ attemptId: 'a.b', attemptToken: 'tok' })
    expect(store.loadLang()).toBe('ur')
    store.clearAttempt()
    expect(store.loadAttempt()).toBeNull()
  })

  it('keeps the submission ID with the attempt when there is one', () => {
    const s = memory()
    const store = createAttemptStore('maths', s)
    store.saveAttempt({ attemptId: 'a.b', attemptToken: 'tok', submissionId: 'ABCD-2345' })
    expect(store.loadAttempt()).toEqual({
      attemptId: 'a.b',
      attemptToken: 'tok',
      submissionId: 'ABCD-2345',
    })
    s.m.set(
      'quiz-attempt:maths',
      JSON.stringify({ attemptId: 'a', attemptToken: 'b', submissionId: 5 }),
    )
    expect(store.loadAttempt()).toEqual({ attemptId: 'a', attemptToken: 'b' })
  })

  it('ignores damaged values', () => {
    const s = memory()
    s.m.set('quiz-attempt:q', '{nope')
    s.m.set('quiz-lang:q', 'fr')
    const store = createAttemptStore('q', s)
    expect(store.loadAttempt()).toBeNull()
    expect(store.loadLang()).toBeNull()
    s.m.set('quiz-attempt:q', JSON.stringify({ attemptId: 1 }))
    expect(store.loadAttempt()).toBeNull()
  })

  it('survives storage that throws (private mode)', () => {
    const boom = () => {
      throw new Error('denied')
    }
    const store = createAttemptStore('q', { getItem: boom, setItem: boom, removeItem: boom })
    expect(store.loadAttempt()).toBeNull()
    expect(() => store.saveAttempt({ attemptId: 'a', attemptToken: 'b' })).not.toThrow()
    expect(() => store.clearAttempt()).not.toThrow()
  })

  it('is per slug', () => {
    const s = memory()
    createAttemptStore('a', s).saveAttempt({ attemptId: 'x', attemptToken: 'y' })
    expect(createAttemptStore('b', s).loadAttempt()).toBeNull()
  })
})
