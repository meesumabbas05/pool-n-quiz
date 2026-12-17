import { describe, expect, it, vi } from 'vitest'
import { BankCache } from './bank.js'
import { parseBankDoc, toQuestionView, type BankQuestion } from './question-view.js'

const q = (id: string): BankQuestion => ({
  id,
  categoryId: 'c',
  active: true,
  text: { ur: `u-${id}`, en: `e-${id}` },
  options: { ur: ['a', 'b', 'c'], en: ['A', 'B', 'C'] },
  image: null,
})

describe('toQuestionView', () => {
  it('returns id, text and options in the attempt language and display order, no answer', () => {
    const view = toQuestionView(q('x'), 'en', [2, 0, 1])
    expect(view).toEqual({ id: 'x', text: 'e-x', options: ['C', 'A', 'B'], image: null })
    expect(Object.keys(view).sort()).toEqual(['id', 'image', 'options', 'text'])
  })
  it('passes the image through', () => {
    expect(toQuestionView({ ...q('x'), image: 'http://i/x.png' }, 'ur', [0, 1, 2]).image).toBe(
      'http://i/x.png',
    )
  })
})

describe('parseBankDoc', () => {
  it('keeps only what candidates may be shown and drops the correct answer', () => {
    const parsed = parseBankDoc('x', {
      categoryId: 'c',
      active: true,
      text: { ur: 't' },
      options: { ur: ['a', 'b'] },
      correctIndex: 1,
      image: 'i',
      externalId: 'E',
    })
    expect(parsed).toEqual({
      id: 'x',
      categoryId: 'c',
      active: true,
      text: { ur: 't' },
      options: { ur: ['a', 'b'] },
      image: 'i',
    })
    expect('correctIndex' in parsed).toBe(false)
  })
  it('survives malformed documents', () => {
    expect(parseBankDoc('x', {})).toEqual({
      id: 'x',
      categoryId: '',
      active: false,
      text: {},
      options: {},
      image: null,
    })
  })
})

describe('BankCache', () => {
  const make = () => {
    const load = vi.fn(async () => new Map([['a', q('a')]]))
    return { load, cache: new BankCache(load, 60_000) }
  }

  it('loads once and serves from memory until 60 s are over', async () => {
    const { load, cache } = make()
    expect((await cache.lookup('quiz', 'a', 1000))?.id).toBe('a')
    await cache.lookup('quiz', 'a', 30_000)
    await cache.lookup('quiz', 'a', 60_999)
    expect(load).toHaveBeenCalledTimes(1)
    await cache.lookup('quiz', 'a', 61_001)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('shares one load between simultaneous callers', async () => {
    const { load, cache } = make()
    await Promise.all(Array.from({ length: 50 }, () => cache.lookup('quiz', 'a', 5)))
    expect(load).toHaveBeenCalledTimes(1)
  })

  it('reloads when a question is missing (at most every 2 s), then reports null', async () => {
    const { load, cache } = make()
    await cache.lookup('quiz', 'a', 1000)
    expect(await cache.lookup('quiz', 'zzz', 1001)).toBeNull()
    expect(load).toHaveBeenCalledTimes(1) // too soon after the last load
    expect(await cache.lookup('quiz', 'zzz', 3500)).toBeNull()
    expect(load).toHaveBeenCalledTimes(2)
    expect(await cache.lookup('quiz', 'zzz', 3600)).toBeNull()
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('fresh() always reloads and refreshes the cache for later lookups', async () => {
    const { load, cache } = make()
    await cache.lookup('quiz', 'a', 1000)
    const m = await cache.fresh('quiz', 1100)
    expect(m.size).toBe(1)
    expect(load).toHaveBeenCalledTimes(2)
    await cache.lookup('quiz', 'a', 1200)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('get() loads the bank once and serves later calls from the cache until the TTL passes', async () => {
    const { load, cache } = make()
    const a = await cache.get('quiz', 1000)
    await cache.get('quiz', 1001)
    await cache.get('quiz', 61_000)
    expect(a.size).toBe(1)
    expect(load).toHaveBeenCalledTimes(1)
    await cache.get('quiz', 61_001)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('invalidate() makes the next get() reload', async () => {
    const { load, cache } = make()
    await cache.get('quiz', 1000)
    cache.invalidate('quiz')
    await cache.get('quiz', 1001)
    expect(load).toHaveBeenCalledTimes(2)
  })

  it('does not cache a failed load', async () => {
    const load = vi
      .fn<() => Promise<Map<string, BankQuestion>>>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValue(new Map([['a', q('a')]]))
    const cache = new BankCache(load, 60_000)
    await expect(cache.lookup('quiz', 'a', 1)).rejects.toThrow('boom')
    expect((await cache.lookup('quiz', 'a', 2))?.id).toBe('a')
  })

  it('keeps at most the configured number of quizzes', async () => {
    const load = vi.fn(async () => new Map([['a', q('a')]]))
    const cache = new BankCache(load, 60_000, 2)
    await cache.lookup('q1', 'a', 1)
    await cache.lookup('q2', 'a', 2)
    await cache.lookup('q3', 'a', 3)
    expect(cache.size).toBe(2)
  })
})
