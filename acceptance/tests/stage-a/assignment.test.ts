import { describe, expect, it } from 'vitest';
import { assignQuestions, shuffledOrder } from '@quiz/shared';
import { mulberry32 } from './helpers';

type BankItem = { id: string; categoryId: string; active: boolean };

function bankOf(categoryId: string, n: number, active = true, prefix = categoryId): BankItem[] {
  return Array.from({ length: n }, (_, i) => ({ id: `${prefix}${i + 1}`, categoryId, active }));
}

const catA3B2 = [
  { id: 'a', name: 'A', count: 3 },
  { id: 'b', name: 'B', count: 2 },
];

describe('A5 assignQuestions', () => {
  it('A5.1 picks count distinct active questions per category, none inactive, no reuse', () => {
    const bank = [...bankOf('a', 10), ...bankOf('b', 10), ...bankOf('a', 5, false, 'ax'), ...bankOf('b', 5, false, 'bx')];
    const byId = new Map(bank.map((q) => [q.id, q]));
    for (let seed = 1; seed <= 30; seed++) {
      const out = assignQuestions({ categories: catA3B2, bank, seenCounts: {}, rng: mulberry32(seed) });
      expect(out.questionIds).toHaveLength(5);
      expect(new Set(out.questionIds).size).toBe(5);
      const qs = out.questionIds.map((id) => byId.get(id)!);
      expect(qs.every(Boolean)).toBe(true);
      expect(qs.filter((q) => q.categoryId === 'a')).toHaveLength(3);
      expect(qs.filter((q) => q.categoryId === 'b')).toHaveLength(2);
      expect(qs.every((q) => q.active)).toBe(true);
      expect(out.reusedCategoryIds).toEqual([]);
    }
  });

  it('A5.2 same seed -> identical output; different seeds vary', () => {
    const bank = [...bankOf('a', 10), ...bankOf('b', 10)];
    const run = (seed: number) => assignQuestions({ categories: catA3B2, bank, seenCounts: {}, rng: mulberry32(seed) });
    expect(run(42)).toEqual(run(42));
    expect(run(7)).toEqual(run(7));
    const outs = new Set<string>();
    for (let seed = 1; seed <= 20; seed++) outs.add(JSON.stringify(run(seed).questionIds));
    expect(outs.size).toBeGreaterThan(1);
  });

  it('A5.3 final order is mixed across categories (not grouped)', () => {
    const bank = [...bankOf('a', 10), ...bankOf('b', 10)];
    let bBeforeA = false;
    for (let seed = 1; seed <= 50 && !bBeforeA; seed++) {
      const { questionIds } = assignQuestions({ categories: catA3B2, bank, seenCounts: {}, rng: mulberry32(seed) });
      const firstB = questionIds.findIndex((id) => id.startsWith('b'));
      const lastA = questionIds.map((id) => id.startsWith('a')).lastIndexOf(true);
      if (firstB !== -1 && firstB < lastA) bBeforeA = true;
    }
    expect(bBeforeA).toBe(true);
  });

  it('A5.4 unseen preferred; remainder from lowest seen count; category reported as reused', () => {
    const bank = [...bankOf('a', 10), ...bankOf('b', 10)];
    // a1..a8 seen, a9/a10 unseen. Lowest seen count is 1 (a1, a2).
    const seenCounts: Record<string, number> = { a1: 1, a2: 1, a3: 2, a4: 2, a5: 3, a6: 3, a7: 4, a8: 5 };
    const seenPicks = new Set<string>();
    for (let seed = 1; seed <= 40; seed++) {
      const out = assignQuestions({ categories: catA3B2, bank, seenCounts, rng: mulberry32(seed) });
      const aIds = out.questionIds.filter((id) => id.startsWith('a'));
      expect(aIds).toHaveLength(3);
      expect(aIds).toContain('a9');
      expect(aIds).toContain('a10');
      const seen = aIds.filter((id) => id !== 'a9' && id !== 'a10');
      expect(seen).toHaveLength(1);
      expect(['a1', 'a2']).toContain(seen[0]);
      seenPicks.add(seen[0]);
      expect(out.reusedCategoryIds).toEqual(['a']);
    }
    // ties among the least-seen group are broken randomly
    expect(seenPicks.size).toBe(2);
  });

  it('A5.5 all seen -> picks drawn only from the minimum-count group until exhausted', () => {
    const bank = bankOf('a', 8);
    const seenCounts: Record<string, number> = { a1: 1, a2: 3, a3: 1, a4: 2, a5: 1, a6: 2, a7: 4, a8: 3 };
    for (let seed = 1; seed <= 30; seed++) {
      const out3 = assignQuestions({
        categories: [{ id: 'a', name: 'A', count: 3 }],
        bank,
        seenCounts,
        rng: mulberry32(seed),
      });
      expect([...out3.questionIds].sort()).toEqual(['a1', 'a3', 'a5']);
      expect(out3.reusedCategoryIds).toEqual(['a']);

      const out4 = assignQuestions({
        categories: [{ id: 'a', name: 'A', count: 4 }],
        bank,
        seenCounts,
        rng: mulberry32(seed),
      });
      expect(out4.questionIds).toHaveLength(4);
      expect(out4.questionIds).toEqual(expect.arrayContaining(['a1', 'a3', 'a5']));
      const extra = out4.questionIds.filter((id) => !['a1', 'a3', 'a5'].includes(id));
      expect(extra).toHaveLength(1);
      expect(['a4', 'a6']).toContain(extra[0]);
    }
  });

  it('A5.6 inactive questions are never chosen, even if unseen', () => {
    const bank: BankItem[] = [
      ...bankOf('a', 5),
      { id: 'aInactive1', categoryId: 'a', active: false },
      { id: 'aInactive2', categoryId: 'a', active: false },
    ];
    const seenCounts: Record<string, number> = { a1: 1, a2: 1, a3: 1, a4: 1, a5: 1 };
    for (let seed = 1; seed <= 30; seed++) {
      const out = assignQuestions({
        categories: [{ id: 'a', name: 'A', count: 3 }],
        bank,
        seenCounts,
        rng: mulberry32(seed),
      });
      expect(out.questionIds).toHaveLength(3);
      expect(out.questionIds.some((id) => id.startsWith('aInactive'))).toBe(false);
    }
  });

  it('A5.7 fewer active questions than count -> throws bank_too_small', () => {
    const bank = [...bankOf('a', 2), ...bankOf('a', 3, false, 'ax'), ...bankOf('b', 10)];
    let caught: unknown;
    try {
      assignQuestions({ categories: catA3B2, bank, seenCounts: {}, rng: mulberry32(1) });
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe('bank_too_small');
  });

  it('A5.8 questions of categories not in the quiz are never chosen', () => {
    const bank = [...bankOf('z', 20), ...bankOf('a', 4), ...bankOf('b', 3)];
    const seenCounts: Record<string, number> = { a1: 2, a2: 2, a3: 2, a4: 2, b1: 1, b2: 1, b3: 1 };
    for (let seed = 1; seed <= 30; seed++) {
      const out = assignQuestions({ categories: catA3B2, bank, seenCounts, rng: mulberry32(seed) });
      expect(out.questionIds).toHaveLength(5);
      expect(out.questionIds.some((id) => id.startsWith('z'))).toBe(false);
    }
  });
});

describe('A5 shuffledOrder', () => {
  it('A5.9 shuffledOrder(5) is a permutation of 0..4', () => {
    for (let seed = 1; seed <= 20; seed++) {
      const p = shuffledOrder(5, mulberry32(seed));
      expect(p).toHaveLength(5);
      expect([...p].sort((x, y) => x - y)).toEqual([0, 1, 2, 3, 4]);
    }
  });

  it('A5.9 n=0 -> [], n=1 -> [0]', () => {
    expect(shuffledOrder(0, mulberry32(1))).toEqual([]);
    expect(shuffledOrder(1, mulberry32(1))).toEqual([0]);
  });

  it('A5.9 distribution is roughly uniform (6000 runs of n=3)', () => {
    const rng = mulberry32(12345);
    const counts = new Map<string, number>();
    for (let i = 0; i < 6000; i++) {
      const k = shuffledOrder(3, rng).join(',');
      counts.set(k, (counts.get(k) ?? 0) + 1);
    }
    expect(counts.size).toBe(6);
    for (const [perm, c] of counts) {
      expect(c, `permutation ${perm}`).toBeGreaterThanOrEqual(800);
      expect(c, `permutation ${perm}`).toBeLessThanOrEqual(1200);
    }
  });
});
