// Question assignment (FR-23 to FR-25). Pure: all randomness comes from `rng`.
import type { Category } from './types.js'

export type Rng = () => number // [0, 1)

/** Uniformly random permutation of 0..n-1 (Fisher-Yates). */
export function shuffledOrder(n: number, rng: Rng): number[] {
  const order = Array.from({ length: n }, (_, i) => i)
  for (let i = n - 1; i > 0; i--) {
    const j = Math.min(Math.floor(rng() * (i + 1)), i)
    const tmp = order[i]!
    order[i] = order[j]!
    order[j] = tmp
  }
  return order
}

function shuffled<T>(items: T[], rng: Rng): T[] {
  return shuffledOrder(items.length, rng).map((i) => items[i]!)
}

export function assignQuestions(input: {
  categories: Category[]
  bank: { id: string; categoryId: string; active: boolean }[]
  seenCounts: Record<string, number>
  rng: Rng
}): { questionIds: string[]; reusedCategoryIds: string[] } {
  const { categories, bank, seenCounts, rng } = input
  const picked: string[] = []
  const reusedCategoryIds: string[] = []

  // Duplicate category ids would select the same pool twice and return duplicate questions.
  if (new Set(categories.map((c) => c.id)).size !== categories.length) {
    throw new Error('duplicate_category_id')
  }

  for (const cat of categories) {
    const pool = bank.filter((q) => q.active && q.categoryId === cat.id).map((q) => q.id)
    if (pool.length < cat.count) throw new Error('bank_too_small')

    const seenOf = (id: string) => seenCounts[id] ?? 0
    const unseen = shuffled(
      pool.filter((id) => seenOf(id) === 0),
      rng,
    )
    const chosen = unseen.slice(0, cat.count)

    if (chosen.length < cat.count) {
      // Fill from seen questions, least-seen first; random order within equal counts.
      const seen = pool.filter((id) => seenOf(id) > 0)
      const byCount = new Map<number, string[]>()
      for (const id of seen) {
        const list = byCount.get(seenOf(id)) ?? []
        list.push(id)
        byCount.set(seenOf(id), list)
      }
      const counts = [...byCount.keys()].sort((a, b) => a - b)
      for (const c of counts) {
        for (const id of shuffled(byCount.get(c)!, rng)) {
          if (chosen.length === cat.count) break
          chosen.push(id)
        }
        if (chosen.length === cat.count) break
      }
      reusedCategoryIds.push(cat.id)
    }
    picked.push(...chosen)
  }

  return { questionIds: shuffled(picked, rng), reusedCategoryIds }
}
