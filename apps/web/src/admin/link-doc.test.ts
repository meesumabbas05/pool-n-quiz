import { describe, expect, it } from 'vitest'
import type { ManualState, QuizWindow } from '@quiz/shared'
import { resolveOpenState } from '@quiz/shared'
import {
  describeOpen,
  draftFromRow,
  emptyWindowDraft,
  fromLocalInput,
  linkMessage,
  manualOf,
  parseCloseAfter,
  qrFileName,
  quizLink,
  toLocalInput,
  toWindowRow,
  validateWindowDraft,
} from './link-doc.js'

const ts = (ms: number) => ({ toMillis: () => ms })

describe('quizLink and qrFileName', () => {
  it('builds the fixed link from the page origin', () => {
    expect(quizLink('https://quiz.example.org', 'ramzan-1')).toBe(
      'https://quiz.example.org/q/ramzan-1',
    )
    expect(quizLink('https://quiz.example.org/', 'a-b')).toBe('https://quiz.example.org/q/a-b')
  })
  it('names the QR download after the slug', () => {
    expect(qrFileName('ramzan-1')).toBe('quiz-ramzan-1-qr.png')
  })
})

describe('stored documents', () => {
  it('reads a window and skips malformed ones', () => {
    expect(toWindowRow('w1', { label: 'Hall', startAt: ts(10), endAt: ts(20) })).toEqual({
      id: 'w1',
      label: 'Hall',
      startAt: 10,
      endAt: 20,
    })
    expect(toWindowRow('w2', { label: null, startAt: ts(1), endAt: ts(2) })).toEqual({
      id: 'w2',
      label: '',
      startAt: 1,
      endAt: 2,
    })
    expect(toWindowRow('w3', {})).toBeNull()
  })
  it('reads the manual state with Timestamps or nothing', () => {
    expect(manualOf({ manualState: { state: 'open', setAt: ts(5), until: ts(9) } })).toEqual({
      state: 'open',
      setAt: 5,
      until: 9,
    })
    expect(manualOf({})).toEqual({ state: null, setAt: null, until: null })
    expect(manualOf({ manualState: { state: 'weird' } })).toEqual({
      state: null,
      setAt: null,
      until: null,
    })
  })
})

describe('datetime-local helpers', () => {
  it('round-trips to the minute in local time', () => {
    const ms = new Date(2026, 11, 21, 18, 30).getTime()
    expect(toLocalInput(ms)).toBe('2026-12-21T18:30')
    expect(fromLocalInput('2026-12-21T18:30')).toBe(ms)
  })
  it('rejects empty and nonsense input', () => {
    expect(fromLocalInput('')).toBeNull()
    expect(fromLocalInput('tomorrow')).toBeNull()
  })
})

describe('window drafts', () => {
  const draft = (over: Partial<ReturnType<typeof emptyWindowDraft>> = {}) => ({
    ...emptyWindowDraft(new Date(2026, 11, 21, 18, 0).getTime()),
    ...over,
  })

  it('starts a new window at the current hour for one hour', () => {
    const d = emptyWindowDraft(new Date(2026, 11, 21, 18, 20).getTime())
    expect(d).toEqual({ id: null, label: '', start: '2026-12-21T18:00', end: '2026-12-21T19:00' })
  })

  it('turns a valid draft into the saveWindow payload', () => {
    const r = validateWindowDraft(draft({ label: ' Hall A ' }))
    expect(r).toEqual({
      ok: true,
      window: {
        label: 'Hall A',
        startAt: new Date(2026, 11, 21, 18, 0).getTime(),
        endAt: new Date(2026, 11, 21, 19, 0).getTime(),
      },
    })
  })

  it('keeps the id when editing and omits an empty label', () => {
    const r = validateWindowDraft(draft({ id: 'w9', label: '  ' }))
    expect(r).toMatchObject({ ok: true, window: { id: 'w9' } })
    expect((r as { window: { label?: string } }).window.label).toBeUndefined()
  })

  it('reports end <= start as window_invalid on the window', () => {
    expect(validateWindowDraft(draft({ end: '2026-12-21T18:00' }))).toEqual({
      ok: false,
      errors: [{ field: 'window', code: 'window_invalid' }],
    })
    expect(validateWindowDraft(draft({ end: '2026-12-21T17:00' }))).toMatchObject({ ok: false })
  })

  it('reports empty times and a long label at their fields', () => {
    expect(validateWindowDraft(draft({ start: '', end: '' }))).toEqual({
      ok: false,
      errors: [
        { field: 'window.startAt', code: 'required' },
        { field: 'window.endAt', code: 'required' },
      ],
    })
    expect(validateWindowDraft(draft({ label: 'x'.repeat(101) }))).toEqual({
      ok: false,
      errors: [{ field: 'window.label', code: 'label_too_long' }],
    })
  })

  it('edits an existing window', () => {
    const row = {
      id: 'w1',
      label: 'Hall',
      startAt: new Date(2026, 11, 21, 9, 0).getTime(),
      endAt: new Date(2026, 11, 21, 11, 30).getTime(),
    }
    expect(draftFromRow(row)).toEqual({
      id: 'w1',
      label: 'Hall',
      start: '2026-12-21T09:00',
      end: '2026-12-21T11:30',
    })
  })
})

describe('parseCloseAfter', () => {
  it('empty means no automatic close', () => {
    expect(parseCloseAfter('')).toEqual({ ok: true, hours: null })
    expect(parseCloseAfter('  ')).toEqual({ ok: true, hours: null })
  })
  it('accepts hours above 0 up to 720, decimals included', () => {
    expect(parseCloseAfter('2')).toEqual({ ok: true, hours: 2 })
    expect(parseCloseAfter('0.5')).toEqual({ ok: true, hours: 0.5 })
    expect(parseCloseAfter('720')).toEqual({ ok: true, hours: 720 })
  })
  it('refuses everything else', () => {
    for (const bad of ['0', '-1', '721', 'abc', '1e9', 'Infinity', '2h']) {
      expect(parseCloseAfter(bad)).toEqual({ ok: false })
    }
  })
})

describe('describeOpen', () => {
  const win: QuizWindow = { id: 'w1', label: 'Hall A', startAt: 1000, endAt: 5000 }
  const none: ManualState = { state: null, until: null, setAt: null }
  const run = (manual: ManualState, windows: QuizWindow[], now: number) =>
    describeOpen(resolveOpenState(manual, windows, now), manual, windows, now)

  it('closed with nothing scheduled', () => {
    const r = run(none, [], 10)
    expect(r.open).toBe(false)
    expect(r.headline).toMatch(/closed/i)
    expect(r.detail).toBeNull()
  })
  it('closed, with the next window announced', () => {
    const r = run(none, [win], 10)
    expect(r.open).toBe(false)
    expect(r.detail).toMatch(/next window/i)
    expect(r.detail).toContain('Hall A')
  })
  it('open in a window', () => {
    const r = run(none, [win], 2000)
    expect(r.open).toBe(true)
    expect(r.headline).toMatch(/open/i)
    expect(r.headline).toContain('Hall A')
  })
  it('open by hand, with or without an automatic close', () => {
    const forever = run({ state: 'open', setAt: 10, until: null }, [], 20)
    expect(forever.open).toBe(true)
    expect(forever.headline).toMatch(/switched on by hand/i)
    const timed = run({ state: 'open', setAt: 10, until: 99 }, [], 20)
    expect(timed.detail).toMatch(/closes automatically/i)
  })
  it('closed by hand overrides a running window', () => {
    const r = run({ state: 'closed', setAt: 1500, until: null }, [win], 2000)
    expect(r.open).toBe(false)
    expect(r.headline).toMatch(/switched off by hand/i)
  })
})

describe('linkMessage', () => {
  it('has a readable message for every code the link panel can show', () => {
    for (const code of [
      'window_invalid',
      'label_too_long',
      'id_invalid',
      'close_after_invalid',
      'state_invalid',
      'window_not_found',
      'required',
      'type_invalid',
      'quiz_not_found',
      'not_owner',
      'unauthenticated',
      'internal',
      'unknown',
    ]) {
      expect(linkMessage(code), code).not.toMatch(/^Error:/)
    }
    expect(linkMessage('window_invalid')).toMatch(/end/i)
  })
})
