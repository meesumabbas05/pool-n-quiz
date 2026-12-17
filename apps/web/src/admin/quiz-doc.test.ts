import { describe, expect, it } from 'vitest'
import { toQuizRow } from './quiz-doc.js'
import { defaultConfig } from './quiz-form.js'

describe('toQuizRow', () => {
  it('extracts the config and derives locked/archived/createdAt', () => {
    const cfg = defaultConfig()
    const row = toQuizRow('q1', {
      ...cfg,
      ownerUid: 'u',
      archived: true,
      lockedAt: { toMillis: () => 5 },
      createdAt: { toMillis: () => 99 },
      extra: 1,
    })
    expect(row).toEqual({ id: 'q1', config: cfg, archived: true, locked: true, createdAtMs: 99 })
  })

  it('treats a null lockedAt as unlocked', () => {
    const row = toQuizRow('q1', { ...defaultConfig(), archived: false, lockedAt: null })
    expect(row.locked).toBe(false)
    expect(row.archived).toBe(false)
  })
})
