import { describe, expect, it, vi } from 'vitest'
import {
  activeAttempts,
  dqLevels,
  fallbackAfterVoid,
  loadAllPages,
  pendingQueue,
  voidedCandidates,
  toAttemptRecord,
  toCandidateRecord,
  toResultInputs,
} from './results-data.js'

const ts = (ms: number) => ({ toMillis: () => ms })

const attemptDoc = (over: Record<string, unknown> = {}) => ({
  candidateKey: 'k1',
  phoneNorm: '+923001111111',
  status: 'submitted',
  language: 'en',
  windowId: null,
  isRedo: false,
  flags: [],
  submittedAt: ts(5000),
  startedAt: ts(1000),
  createdAt: ts(900),
  gradedAt: ts(6000),
  timeTakenSec: 4,
  correctCount: 3,
  wrongCount: 1,
  unansweredCount: 0,
  tabSwitchCount: 2,
  tabAwayMs: 1500,
  disqualified: null,
  ...over,
})

describe('toAttemptRecord', () => {
  it('maps timestamps to epoch ms and keeps counters', () => {
    const r = toAttemptRecord('quiz.a1', attemptDoc())
    expect(r).toMatchObject({
      attemptId: 'quiz.a1',
      candidateKey: 'k1',
      status: 'submitted',
      finishedAt: 5000,
      gradedAt: 6000,
      createdAt: 900,
      timeTakenSec: 4,
      correctCount: 3,
      attemptDisqualifiedReason: null,
      rejectedPending: false,
      voidedAt: null,
      decidedAt: null,
    })
  })

  it('reads an attempt-level disqualification reason', () => {
    const r = toAttemptRecord(
      'a',
      attemptDoc({ disqualified: { reason: 'cheating', by: 'u', at: ts(1) } }),
    )
    expect(r.attemptDisqualifiedReason).toBe('cheating')
  })

  it('is tolerant of missing and odd fields', () => {
    const r = toAttemptRecord('a', { status: 'pending' })
    expect(r).toMatchObject({
      candidateKey: '',
      language: 'en',
      finishedAt: null,
      gradedAt: null,
      timeTakenSec: 0,
      flags: [],
      isRedo: false,
    })
    const odd = toAttemptRecord('a', attemptDoc({ flags: 'x', timeTakenSec: 'y', status: 7 }))
    expect(odd.flags).toEqual([])
    expect(odd.timeTakenSec).toBe(0)
    expect(odd.status).toBe('void')
  })

  it('records void reasons and rejected pending attempts', () => {
    const r = toAttemptRecord(
      'a',
      attemptDoc({ status: 'void', voidReason: 'rejected', rejectedPending: true }),
    )
    expect(r).toMatchObject({ status: 'void', voidReason: 'rejected', rejectedPending: true })
  })
})

describe('toCandidateRecord', () => {
  it('maps names, phone, extra attempts and disqualification', () => {
    const c = toCandidateRecord('k1', {
      name: 'Ali',
      fatherName: 'Bilal',
      phoneNorm: '+92300',
      extraAttemptsGranted: 2,
      disqualified: { reason: 'impersonation', by: 'u', at: ts(1) },
    })
    expect(c).toEqual({
      candidateKey: 'k1',
      name: 'Ali',
      fatherName: 'Bilal',
      phoneNorm: '+92300',
      extraAttemptsGranted: 2,
      disqualifiedReason: 'impersonation',
    })
  })
  it('defaults missing values', () => {
    expect(toCandidateRecord('k', {})).toEqual({
      candidateKey: 'k',
      name: '',
      fatherName: '',
      phoneNorm: '',
      extraAttemptsGranted: 0,
      disqualifiedReason: null,
    })
  })
})

describe('dob and submissionId (Stage I)', () => {
  it('are read from the attempt, else null', () => {
    const r = toAttemptRecord('a', attemptDoc({ dob: '2012-05-06', submissionId: 'ABCD-2345' }))
    expect(r).toMatchObject({ dob: '2012-05-06', submissionId: 'ABCD-2345' })
    expect(toAttemptRecord('a', attemptDoc())).toMatchObject({ dob: null, submissionId: null })
    expect(toAttemptRecord('a', attemptDoc({ dob: 5, submissionId: '' }))).toMatchObject({
      dob: null,
      submissionId: null,
    })
  })

  it('reach the result inputs', () => {
    const [i] = toResultInputs([
      toAttemptRecord('a', attemptDoc({ dob: '2012-05-06', submissionId: 'ABCD-2345' })),
    ])
    expect(i).toMatchObject({ dob: '2012-05-06', submissionId: 'ABCD-2345' })
  })
})

describe('toResultInputs', () => {
  it('keeps only finished attempts, with gradedAt null when ungraded', () => {
    const records = [
      toAttemptRecord('a1', attemptDoc()),
      toAttemptRecord('a2', attemptDoc({ status: 'in_progress' })),
      toAttemptRecord('a3', attemptDoc({ status: 'void' })),
      toAttemptRecord('a4', attemptDoc({ status: 'timed_out', gradedAt: null })),
      toAttemptRecord('a5', attemptDoc({ status: 'pending' })),
    ]
    const inputs = toResultInputs(records)
    expect(inputs.map((i) => i.attemptId)).toEqual(['a1', 'a4'])
    expect(inputs[1]).toMatchObject({ gradedAt: null, finishedAt: 5000, status: 'timed_out' })
    expect(inputs[0]).toMatchObject({
      attemptDisqualified: false,
      candidateDisqualified: false,
      tabAwayMs: 1500,
    })
  })
})

describe('pendingQueue', () => {
  const candidates = {
    k1: toCandidateRecord('k1', { name: 'Ali', fatherName: 'B', phoneNorm: '+92300' }),
    k2: toCandidateRecord('k2', { name: 'Sara', fatherName: 'C', phoneNorm: '+92300' }),
    k3: toCandidateRecord('k3', { name: 'Omar', fatherName: 'D', phoneNorm: '+92301' }),
  }
  it('lists pending attempts oldest first with the other names on the same phone', () => {
    const records = [
      toAttemptRecord(
        'p2',
        attemptDoc({ status: 'pending', candidateKey: 'k3', createdAt: ts(50) }),
      ),
      toAttemptRecord(
        'p1',
        attemptDoc({ status: 'pending', candidateKey: 'k2', createdAt: ts(10) }),
      ),
      toAttemptRecord('s1', attemptDoc({ candidateKey: 'k1' })),
    ]
    const q = pendingQueue(records, candidates)
    expect(q.map((p) => p.attemptId)).toEqual(['p1', 'p2'])
    expect(q[0]).toMatchObject({ name: 'Sara', fatherName: 'C', phoneNorm: '+92300' })
    expect(q[0]!.othersOnPhone).toEqual(['Ali (B)'])
    expect(q[1]!.othersOnPhone).toEqual([])
  })
  it('shows a placeholder when the candidate document is missing', () => {
    const q = pendingQueue([toAttemptRecord('p', attemptDoc({ status: 'pending' }))], {})
    expect(q[0]!.name).toBe('(unknown)')
  })
})

describe('fallbackAfterVoid', () => {
  it('returns the candidate previous finished attempt that would count again', () => {
    const records = [
      toAttemptRecord('a1', attemptDoc({ submittedAt: ts(100) })),
      toAttemptRecord('a2', attemptDoc({ submittedAt: ts(200) })),
      toAttemptRecord('a0', attemptDoc({ status: 'void', submittedAt: ts(50) })),
    ]
    expect(fallbackAfterVoid(records, 'a2')?.attemptId).toBe('a1')
  })
  it('is null when there is no other finished attempt, or the voided one does not count', () => {
    const records = [toAttemptRecord('a1', attemptDoc({ submittedAt: ts(100) }))]
    expect(fallbackAfterVoid(records, 'a1')).toBeNull()
    const two = [
      toAttemptRecord('a1', attemptDoc({ submittedAt: ts(100) })),
      toAttemptRecord('a2', attemptDoc({ submittedAt: ts(200) })),
    ]
    // a1 is not the counting one: voiding it changes nothing, so no fallback is announced
    expect(fallbackAfterVoid(two, 'a1')).toBeNull()
  })
})

describe('loadAllPages', () => {
  it('pages by the last document id until a short page', async () => {
    const all = Array.from({ length: 5 }, (_, i) => ({ id: `d${i}`, data: { n: i } }))
    const fetchPage = vi.fn(async (after: string | null, limit: number) => {
      const start = after === null ? 0 : all.findIndex((d) => d.id === after) + 1
      return all.slice(start, start + limit)
    })
    const progress: number[] = []
    const out = await loadAllPages(fetchPage, 2, (n) => progress.push(n))
    expect(out.map((d) => d.id)).toEqual(['d0', 'd1', 'd2', 'd3', 'd4'])
    expect(fetchPage.mock.calls.map((c) => c[0])).toEqual([null, 'd1', 'd3'])
    expect(progress).toEqual([2, 4, 5])
  })
  it('stops after an exactly full last page followed by an empty one', async () => {
    const pages = [[{ id: 'a', data: {} }], []]
    const fetchPage = vi.fn(async () => pages.shift()!)
    expect(await loadAllPages(fetchPage, 1)).toHaveLength(1)
    expect(fetchPage).toHaveBeenCalledTimes(2)
  })
})

describe('disqualification levels', () => {
  it('reports the attempt-level and candidate-level reasons separately', () => {
    const a = toAttemptRecord('a', attemptDoc({ disqualified: { reason: 'cheat' } }))
    const c = toCandidateRecord('k1', { disqualified: { reason: 'fake' } })
    expect(dqLevels(a, c)).toEqual({ attempt: 'cheat', candidate: 'fake' })
    expect(dqLevels(undefined, undefined)).toEqual({ attempt: null, candidate: null })
  })
})

describe('activeAttempts', () => {
  it('lists running and approved attempts, oldest first, with candidate names', () => {
    const cands = {
      k1: toCandidateRecord('k1', { name: 'Ali', fatherName: 'B', phoneNorm: '+92' }),
    }
    const records = [
      toAttemptRecord('r2', attemptDoc({ status: 'in_progress', startedAt: ts(300) })),
      toAttemptRecord(
        'r1',
        attemptDoc({ status: 'approved', startedAt: null, createdAt: ts(100) }),
      ),
      toAttemptRecord('s', attemptDoc()),
      toAttemptRecord('p', attemptDoc({ status: 'pending' })),
    ]
    const out = activeAttempts(records, cands)
    expect(out.map((o) => [o.attemptId, o.status, o.since, o.name])).toEqual([
      ['r1', 'approved', 100, 'Ali'],
      ['r2', 'in_progress', 300, 'Ali'],
    ])
  })
})

describe('voidedCandidates', () => {
  const cands = (extra = 0) => ({
    k1: toCandidateRecord('k1', {
      name: 'Ali',
      fatherName: 'B',
      phoneNorm: '+92',
      extraAttemptsGranted: extra,
    }),
  })
  const voided = (id: string, over: Record<string, unknown> = {}) =>
    toAttemptRecord(
      id,
      attemptDoc({
        status: 'void',
        voidReason: 'lost phone',
        voidedAt: ts(7000),
        submittedAt: null,
        ...over,
      }),
    )

  it('lists a candidate whose latest used attempt is void and has no extra attempt left', () => {
    const out = voidedCandidates([voided('a')], cands())
    expect(out).toEqual([
      {
        candidateKey: 'k1',
        attemptId: 'a',
        name: 'Ali',
        fatherName: 'B',
        phoneNorm: '+92',
        at: 7000,
        reason: 'lost phone',
        rejected: false,
      },
    ])
  })

  it('drops the row once an extra attempt is granted (void + 1 extra)', () => {
    expect(voidedCandidates([voided('a')], cands(1))).toEqual([])
  })

  it('lists again when the extra attempt is used up by another void', () => {
    const out = voidedCandidates([voided('a'), voided('b', { voidedAt: ts(9000) })], cands(1))
    expect(out.map((o) => [o.attemptId, o.at])).toEqual([['b', 9000]])
  })

  it('uses decidedAt and the reject note for a rejected pending attempt', () => {
    const r = voided('r', {
      rejectedPending: true,
      voidedAt: null,
      decidedAt: ts(8000),
      voidReason: 'rejected',
      startedAt: null,
    })
    const out = voidedCandidates([r], cands())
    expect(out[0]).toMatchObject({ at: 8000, reason: 'rejected', rejected: true })
  })

  it('skips candidates whose latest used attempt was submitted, or who have an open attempt', () => {
    const sub = toAttemptRecord('s', attemptDoc({ submittedAt: ts(9000) }))
    expect(voidedCandidates([voided('a'), sub], cands(1))).toEqual([])
    const open = toAttemptRecord('o', attemptDoc({ status: 'approved', startedAt: null }))
    expect(voidedCandidates([voided('a'), open], cands())).toEqual([])
  })

  it('does not list a candidate when an older submitted attempt is voided after a later submit', () => {
    const older = voided('a', { submittedAt: ts(1000), voidedAt: ts(4000) })
    const later = toAttemptRecord('b', attemptDoc({ submittedAt: ts(3000) }))
    expect(voidedCandidates([older, later], cands(1))).toEqual([])
  })

  it('does not list a candidate when the later submitted attempt is the voided one (A valid)', () => {
    const a = toAttemptRecord('a', attemptDoc({ submittedAt: ts(1000) }))
    const b = voided('b', { submittedAt: ts(3000), voidedAt: ts(4000) })
    expect(voidedCandidates([a, b], cands(1))).toEqual([])
  })

  it('lists a candidate whose only submitted attempt was voided, no extra', () => {
    const out = voidedCandidates([voided('a', { submittedAt: ts(1000) })], cands())
    expect(out.map((o) => o.attemptId)).toEqual(['a'])
  })

  it('lists a candidate whose only attempt was voided while running', () => {
    const out = voidedCandidates([voided('a', { startedAt: ts(1000) })], cands())
    expect(out.map((o) => o.attemptId)).toEqual(['a'])
  })

  it('shows the most recently voided or rejected first', () => {
    const c = {
      ...cands(),
      k2: toCandidateRecord('k2', { name: 'Zed', fatherName: 'Q', phoneNorm: '+93' }),
    }
    const out = voidedCandidates(
      [voided('a'), voided('b', { candidateKey: 'k2', voidedAt: ts(9000) })],
      c,
    )
    expect(out.map((o) => o.candidateKey)).toEqual(['k2', 'k1'])
  })
})
