import { describe, expect, it } from 'vitest'
import { assignQuestions, shuffledOrder, type Rng } from './assignment.js'
import type { Category } from './types.js'

/** Small deterministic PRNG (mulberry32) for reproducible tests. */
function seeded(seed: number): Rng {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const ids = (prefix: string, n: number) => Array.from({ length: n }, (_, i) => `${prefix}${i + 1}`)

function bankOf(cats: Record<string, number>, inactive: string[] = []) {
  return Object.entries(cats).flatMap(([cat, n]) =>
    ids(`${cat}-q`, n).map((id) => ({ id, categoryId: cat, active: !inactive.includes(id) })),
  )
}

describe('shuffledOrder', () => {
  it('returns [] for 0 and [0] for 1', () => {
    expect(shuffledOrder(0, seeded(1))).toEqual([])
    expect(shuffledOrder(1, seeded(1))).toEqual([0])
  })
  it('is a permutation of 0..n-1', () => {
    for (let s = 1; s <= 20; s++) {
      const p = shuffledOrder(10, seeded(s))
      expect([...p].sort((a, b) => a - b)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9])
    }
  })
  it('is deterministic for the same rng sequence', () => {
    expect(shuffledOrder(8, seeded(42))).toEqual(shuffledOrder(8, seeded(42)))
  })
  it('only uses rng (an rng of constant 0 gives a fixed rotation)', () => {
    // Fisher-Yates from the end with j = 0 each time: [1,2,3,0]
    expect(shuffledOrder(4, () => 0)).toEqual([1, 2, 3, 0])
  })
  it('keeps order when rng is just below 1', () => {
    expect(shuffledOrder(4, () => 0.999999)).toEqual([0, 1, 2, 3])
  })
  it('is roughly uniform', () => {
    const rng = seeded(7)
    const counts = new Map<string, number>()
    for (let i = 0; i < 6000; i++) {
      const k = shuffledOrder(3, rng).join('')
      counts.set(k, (counts.get(k) ?? 0) + 1)
    }
    expect(counts.size).toBe(6)
    for (const c of counts.values()) expect(c).toBeGreaterThan(800)
  })
})

describe('assignQuestions', () => {
  const cats: Category[] = [
    { id: 'A', name: 'A', count: 3 },
    { id: 'B', name: 'B', count: 2 },
  ]

  it('picks exactly count distinct questions per category', () => {
    const bank = bankOf({ A: 10, B: 6 })
    const r = assignQuestions({ categories: cats, bank, seenCounts: {}, rng: seeded(1) })
    expect(r.questionIds).toHaveLength(5)
    expect(new Set(r.questionIds).size).toBe(5)
    expect(r.questionIds.filter((q) => q.startsWith('A-')).length).toBe(3)
    expect(r.questionIds.filter((q) => q.startsWith('B-')).length).toBe(2)
    expect(r.reusedCategoryIds).toEqual([])
  })

  it('only picks active questions of the right category', () => {
    const bank = [
      ...bankOf({ A: 5, B: 5 }, ['A-q1', 'A-q2', 'B-q1']),
      { id: 'other', categoryId: 'Z', active: true },
    ]
    for (let s = 1; s <= 30; s++) {
      const r = assignQuestions({ categories: cats, bank, seenCounts: {}, rng: seeded(s) })
      expect(r.questionIds).not.toContain('A-q1')
      expect(r.questionIds).not.toContain('A-q2')
      expect(r.questionIds).not.toContain('B-q1')
      expect(r.questionIds).not.toContain('other')
    }
  })

  it('throws bank_too_small when active questions are fewer than count', () => {
    const bank = bankOf({ A: 5, B: 5 }, ['A-q1', 'A-q2', 'A-q3'])
    expect(() =>
      assignQuestions({ categories: cats, bank, seenCounts: {}, rng: seeded(1) }),
    ).toThrow(new Error('bank_too_small'))
    try {
      assignQuestions({ categories: cats, bank, seenCounts: {}, rng: seeded(1) })
    } catch (e) {
      expect((e as Error).message).toBe('bank_too_small')
    }
  })

  it('succeeds when active questions equal count exactly', () => {
    const bank = bankOf({ A: 3, B: 2 })
    const r = assignQuestions({ categories: cats, bank, seenCounts: {}, rng: seeded(3) })
    expect([...r.questionIds].sort()).toEqual(['A-q1', 'A-q2', 'A-q3', 'B-q1', 'B-q2'])
  })

  it('prefers unseen questions over seen ones', () => {
    const bank = bankOf({ A: 6, B: 4 })
    const seenCounts = { 'A-q1': 1, 'A-q2': 4, 'A-q3': 1, 'B-q1': 2 }
    for (let s = 1; s <= 30; s++) {
      const r = assignQuestions({ categories: cats, bank, seenCounts, rng: seeded(s) })
      // A has 3 unseen (q4..q6): exactly those; B has 3 unseen (q2..q4), picks 2 of them
      expect(r.questionIds.filter((q) => q.startsWith('A-')).sort()).toEqual([
        'A-q4',
        'A-q5',
        'A-q6',
      ])
      expect(r.questionIds).not.toContain('B-q1')
      expect(r.reusedCategoryIds).toEqual([])
    }
  })

  it('treats seen count 0 as unseen', () => {
    const bank = bankOf({ A: 3, B: 2 })
    const r = assignQuestions({
      categories: cats,
      bank,
      seenCounts: { 'A-q1': 0 },
      rng: seeded(1),
    })
    expect(r.reusedCategoryIds).toEqual([])
  })

  it('falls back to the least-seen questions and flags the category', () => {
    // A: q1..q5; unseen = q5 only; need 3 -> q5 + two least-seen among q1..q4
    const bank = bankOf({ A: 5, B: 3 })
    const seenCounts = { 'A-q1': 3, 'A-q2': 1, 'A-q3': 2, 'A-q4': 1 }
    for (let s = 1; s <= 30; s++) {
      const r = assignQuestions({ categories: cats, bank, seenCounts, rng: seeded(s) })
      const a = r.questionIds.filter((q) => q.startsWith('A-')).sort()
      expect(a).toEqual(['A-q2', 'A-q4', 'A-q5'])
      expect(r.reusedCategoryIds).toEqual(['A'])
    }
  })

  it('breaks ties among equally seen questions randomly', () => {
    const bank = bankOf({ A: 4, B: 2 })
    const seenCounts = { 'A-q1': 1, 'A-q2': 1, 'A-q3': 1, 'A-q4': 1 }
    const picked = new Set<string>()
    for (let s = 1; s <= 60; s++) {
      const r = assignQuestions({ categories: cats, bank, seenCounts, rng: seeded(s) })
      const a = r.questionIds.filter((q) => q.startsWith('A-'))
      expect(a).toHaveLength(3)
      a.forEach((q) => picked.add(q))
    }
    expect(picked.size).toBe(4)
  })

  it('lists reused categories in category order', () => {
    const bank = bankOf({ A: 3, B: 2 })
    const seenCounts = { 'A-q1': 1, 'B-q1': 1 }
    const r = assignQuestions({ categories: cats, bank, seenCounts, rng: seeded(5) })
    expect(r.reusedCategoryIds).toEqual(['A', 'B'])
  })

  it('shuffles across categories (not grouped by category)', () => {
    const bank = bankOf({ A: 10, B: 10 })
    const big: Category[] = [
      { id: 'A', name: 'A', count: 5 },
      { id: 'B', name: 'B', count: 5 },
    ]
    let interleaved = 0
    for (let s = 1; s <= 40; s++) {
      const r = assignQuestions({ categories: big, bank, seenCounts: {}, rng: seeded(s) })
      const firstFive = r.questionIds.slice(0, 5)
      if (firstFive.some((q) => q.startsWith('A-')) && firstFive.some((q) => q.startsWith('B-')))
        interleaved++
    }
    expect(interleaved).toBeGreaterThan(30)
  })

  it('is deterministic for the same rng sequence and does not mutate input', () => {
    const bank = bankOf({ A: 8, B: 8 })
    const seenCounts = { 'A-q1': 2 }
    const snapshot = JSON.stringify({ bank, seenCounts, cats })
    const r1 = assignQuestions({ categories: cats, bank, seenCounts, rng: seeded(99) })
    const r2 = assignQuestions({ categories: cats, bank, seenCounts, rng: seeded(99) })
    expect(r1).toEqual(r2)
    expect(JSON.stringify({ bank, seenCounts, cats })).toBe(snapshot)
  })

  it('works with a degenerate rng that always returns 0', () => {
    const bank = bankOf({ A: 5, B: 5 })
    const r = assignQuestions({ categories: cats, bank, seenCounts: {}, rng: () => 0 })
    expect(new Set(r.questionIds).size).toBe(5)
  })

  it('throws duplicate_category_id instead of returning a duplicate question', () => {
    const bank = bankOf({ A: 6 })
    const dup: Category[] = [
      { id: 'A', name: 'A', count: 2 },
      { id: 'A', name: 'A again', count: 2 },
    ]
    expect(() =>
      assignQuestions({ categories: dup, bank, seenCounts: {}, rng: seeded(1) }),
    ).toThrow(new Error('duplicate_category_id'))
  })

  it('handles a category count of zero categories', () => {
    expect(assignQuestions({ categories: [], bank: [], seenCounts: {}, rng: seeded(1) })).toEqual({
      questionIds: [],
      reusedCategoryIds: [],
    })
  })
})
