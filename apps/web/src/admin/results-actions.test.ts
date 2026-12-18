import { describe, expect, it, vi } from 'vitest'
import { ApiError } from './api-error.js'
import {
  confirmReducer,
  describeAction,
  idleConfirm,
  runAction,
  type ActionSpec,
  type Calls,
  StaleAttemptError,
  GrantPendingError,
} from './results-actions.js'

const calls = (): Calls => ({
  decidePending: vi.fn(async () => ({ status: 'approved' as const })),
  grantExtraAttempt: vi.fn(async () => ({ extraAttemptsGranted: 1 })),
  voidAttempt: vi.fn(async () => ({ ok: true as const })),
  setDisqualified: vi.fn(async () => ({ ok: true as const })),
  setNegativeMarking: vi.fn(async () => undefined),
  attemptStatus: vi.fn(async () => 'in_progress' as string | null),
})

const voidSpec: ActionSpec = { kind: 'void', attemptId: 'q.a1', name: 'Ali', fallback: null }

describe('describeAction', () => {
  it('asks for a reason where the contract requires one', () => {
    const need = (s: ActionSpec) => describeAction(s).reason
    expect(need({ kind: 'voidActive', attemptId: 'a', name: 'Ali' })).toBe('required')
    expect(need(voidSpec)).toBe('required')
    expect(
      need({
        kind: 'voidAndGrant',
        attemptId: 'a',
        candidateKey: 'k',
        name: 'Ali',
        fallback: null,
      }),
    ).toBe('required')
    expect(need({ kind: 'disqualify', target: { attemptId: 'a' }, name: 'Ali' })).toBe('required')
    expect(need({ kind: 'disqualify', target: { candidateKey: 'k' }, name: 'Ali' })).toBe(
      'required',
    )
    expect(need({ kind: 'reject', attemptId: 'a', name: 'Ali' })).toBe('optional')
    expect(need({ kind: 'approve', attemptId: 'a', name: 'Ali' })).toBe('optional')
    expect(need({ kind: 'undoDisqualify', target: { attemptId: 'a' }, name: 'Ali' })).toBe('none')
    expect(need({ kind: 'grantExtra', candidateKey: 'k', name: 'Ali' })).toBe('none')
    expect(need({ kind: 'negativeMarking', enabled: true, penalty: 0.25 })).toBe('none')
  })

  it('explains that Void uses up the attempt and does not free the candidate (F6)', () => {
    const d = describeAction(voidSpec)
    expect(d.body).toMatch(/still uses up/i)
    expect(d.body).toMatch(/unless you grant an extra attempt/i)
    expect(d.body).not.toMatch(/free to start|does not use up/i)
    const active = describeAction({ kind: 'voidActive', attemptId: 'a', name: 'Ali' })
    expect(active.body).toMatch(/still uses up/i)
    expect(active.body).not.toMatch(/start again with the same link/i)
    // R-H1: Void alone does not let the candidate start again; the text points to the way that does
    expect(active.body).toMatch(/void alone does not let the candidate start again/i)
    expect(active.body).toMatch(/extra attempt/i)
  })

  it('says which earlier attempt counts again after a void, or that none will', () => {
    const withFallback = describeAction({
      ...voidSpec,
      fallback: { attemptId: 'q.a0', when: 1_700_000_000_000 },
    })
    expect(withFallback.body).toMatch(/previous attempt .* counts again/i)
    expect(describeAction(voidSpec).body).toMatch(/no other finished attempt/i)
  })

  it('explains that Void + grant gives exactly one more attempt, no "two retries" (F6)', () => {
    const d = describeAction({
      kind: 'voidAndGrant',
      attemptId: 'a',
      candidateKey: 'k',
      name: 'Ali',
      fallback: null,
    })
    expect(d.body).toMatch(/exactly one extra attempt/i)
    expect(d.body).not.toMatch(/two|retries/i)
  })

  it('mentions the penalty in the negative marking confirmation', () => {
    const on = describeAction({ kind: 'negativeMarking', enabled: true, penalty: 0.25 })
    expect(on.body).toMatch(/0\.25/)
    expect(on.body).toMatch(/re-rank/i)
    expect(
      describeAction({ kind: 'negativeMarking', enabled: false, penalty: 0.25 }).title,
    ).toMatch(/off/i)
  })
})

describe('confirmReducer', () => {
  it('opens, edits the reason and cancels', () => {
    let s = confirmReducer(idleConfirm, { type: 'open', spec: voidSpec })
    expect(s).toMatchObject({ phase: 'asking', reason: '', error: null })
    s = confirmReducer(s, { type: 'reason', reason: 'stuck' })
    expect(s).toMatchObject({ reason: 'stuck' })
    expect(confirmReducer(s, { type: 'cancel' })).toEqual(idleConfirm)
  })

  it('refuses to submit a required reason that is blank, without going busy', () => {
    let s = confirmReducer(idleConfirm, { type: 'open', spec: voidSpec })
    s = confirmReducer(s, { type: 'reason', reason: '   ' })
    s = confirmReducer(s, { type: 'submit' })
    expect(s.phase).toBe('asking')
    expect(s.error).toMatch(/reason/i)
  })

  it('refuses a reason longer than 500 characters', () => {
    let s = confirmReducer(idleConfirm, { type: 'open', spec: voidSpec })
    s = confirmReducer(s, { type: 'reason', reason: 'x'.repeat(501) })
    s = confirmReducer(s, { type: 'submit' })
    expect(s.phase).toBe('asking')
    expect(s.error).toMatch(/500/)
  })

  it('goes busy on a valid submit and ignores a second submit', () => {
    let s = confirmReducer(idleConfirm, { type: 'open', spec: voidSpec })
    s = confirmReducer(s, { type: 'reason', reason: 'stuck' })
    s = confirmReducer(s, { type: 'submit' })
    expect(s.phase).toBe('busy')
    expect(confirmReducer(s, { type: 'submit' })).toBe(s)
    expect(confirmReducer(s, { type: 'cancel' })).toBe(s)
  })

  it('returns to asking with the message on failure, and to idle on success', () => {
    let s = confirmReducer(idleConfirm, { type: 'open', spec: voidSpec })
    s = confirmReducer(s, { type: 'reason', reason: 'stuck' })
    s = confirmReducer(s, { type: 'submit' })
    const failed = confirmReducer(s, { type: 'failed', message: 'Nope' })
    expect(failed).toMatchObject({ phase: 'asking', error: 'Nope', reason: 'stuck' })
    expect(failed.spec).toBe(voidSpec)
    expect(confirmReducer(s, { type: 'done' })).toEqual(idleConfirm)
  })

  it('a failure may switch the dialog to another action, keeping the message', () => {
    let s = confirmReducer(idleConfirm, { type: 'open', spec: voidSpec })
    s = confirmReducer(s, { type: 'reason', reason: 'stuck' })
    s = confirmReducer(s, { type: 'submit' })
    const next: ActionSpec = { kind: 'grantExtra', candidateKey: 'k', name: 'Ali' }
    const failed = confirmReducer(s, { type: 'failed', message: 'Nope', spec: next })
    expect(failed).toMatchObject({ phase: 'asking', error: 'Nope', spec: next })
  })

  it('submits optional and no-reason actions straight away', () => {
    const s = confirmReducer(idleConfirm, {
      type: 'open',
      spec: { kind: 'grantExtra', candidateKey: 'k', name: 'Ali' },
    })
    expect(confirmReducer(s, { type: 'submit' }).phase).toBe('busy')
  })
})

describe('runAction', () => {
  it('voids with the trimmed reason', async () => {
    const c = calls()
    await runAction('q', voidSpec, '  stuck  ', c)
    expect(c.voidAttempt).toHaveBeenCalledWith('q', 'q.a1', 'stuck')
  })

  it('void + grant voids first, then grants', async () => {
    const c = calls()
    await runAction(
      'q',
      { kind: 'voidAndGrant', attemptId: 'q.a1', candidateKey: 'k', name: 'Ali', fallback: null },
      'redo',
      c,
    )
    expect(c.voidAttempt).toHaveBeenCalledWith('q', 'q.a1', 'redo')
    expect(c.grantExtraAttempt).toHaveBeenCalledWith('q', 'k')
    expect(vi.mocked(c.voidAttempt).mock.invocationCallOrder[0]!).toBeLessThan(
      vi.mocked(c.grantExtraAttempt).mock.invocationCallOrder[0]!,
    )
  })

  it('does not grant when the void fails', async () => {
    const c = calls()
    vi.mocked(c.voidAttempt).mockRejectedValue(new ApiError('not_voidable'))
    await expect(
      runAction(
        'q',
        { kind: 'voidAndGrant', attemptId: 'a', candidateKey: 'k', name: 'A', fallback: null },
        'r',
        c,
      ),
    ).rejects.toMatchObject({ code: 'not_voidable' })
    expect(c.grantExtraAttempt).not.toHaveBeenCalled()
  })

  it('tells the admin the void went through when only the grant fails', async () => {
    const c = calls()
    vi.mocked(c.grantExtraAttempt).mockRejectedValue(new ApiError('candidate_not_found'))
    await expect(
      runAction(
        'q',
        { kind: 'voidAndGrant', attemptId: 'a', candidateKey: 'k', name: 'A', fallback: null },
        'r',
        c,
      ),
    ).rejects.toMatchObject({ message: expect.stringMatching(/was voided/i) })
    await expect(
      runAction(
        'q',
        { kind: 'voidAndGrant', attemptId: 'a', candidateKey: 'k', name: 'A', fallback: null },
        'r',
        c,
      ),
    ).rejects.toMatchObject({
      message: expect.stringMatching(/press the button again in this dialog/i),
    })
  })

  it('disqualifies and undoes for attempts and candidates', async () => {
    const c = calls()
    await runAction('q', { kind: 'disqualify', target: { attemptId: 'a' }, name: 'A' }, 'cheat', c)
    await runAction(
      'q',
      { kind: 'undoDisqualify', target: { candidateKey: 'k' }, name: 'A' },
      '',
      c,
    )
    expect(c.setDisqualified).toHaveBeenNthCalledWith(1, 'q', { attemptId: 'a' }, true, 'cheat')
    expect(c.setDisqualified).toHaveBeenNthCalledWith(2, 'q', { candidateKey: 'k' }, false)
  })

  it('approves and rejects with an optional note', async () => {
    const c = calls()
    await runAction('q', { kind: 'approve', attemptId: 'a', name: 'A' }, '', c)
    await runAction('q', { kind: 'reject', attemptId: 'a', name: 'A' }, 'not them', c)
    expect(c.decidePending).toHaveBeenNthCalledWith(1, 'q', 'a', 'approve', undefined)
    expect(c.decidePending).toHaveBeenNthCalledWith(2, 'q', 'a', 'reject', 'not them')
  })

  it('grants an extra attempt and switches negative marking', async () => {
    const c = calls()
    await runAction('q', { kind: 'grantExtra', candidateKey: 'k', name: 'A' }, '', c)
    await runAction('q', { kind: 'negativeMarking', enabled: true, penalty: 0.5 }, '', c)
    expect(c.grantExtraAttempt).toHaveBeenCalledWith('q', 'k')
    expect(c.setNegativeMarking).toHaveBeenCalledWith({ enabled: true, penalty: 0.5 })
  })
})

describe('voiding a running attempt', () => {
  it('explains the lock-out and voids with the reason', async () => {
    const spec: ActionSpec = { kind: 'voidActive', attemptId: 'q.r1', name: 'Ali' }
    expect(describeAction(spec).body).toMatch(/locked out/i)
    const c = calls()
    await runAction('q', spec, 'lost phone', c)
    expect(c.voidAttempt).toHaveBeenCalledWith('q', 'q.r1', 'lost phone')
    expect(c.attemptStatus).toHaveBeenCalledWith('q', 'q.r1')
  })

  it('re-reads the attempt first and refuses when it is no longer running (R-FW-L2)', async () => {
    const spec: ActionSpec = { kind: 'voidActive', attemptId: 'q.r1', name: 'Ali' }
    for (const status of ['submitted', 'timed_out', 'void', null]) {
      const c = calls()
      vi.mocked(c.attemptStatus).mockResolvedValue(status)
      await expect(runAction('q', spec, 'x', c)).rejects.toBeInstanceOf(StaleAttemptError)
      expect(c.voidAttempt).not.toHaveBeenCalled()
    }
    const c = calls()
    vi.mocked(c.attemptStatus).mockResolvedValue('approved')
    await runAction('q', spec, 'x', c)
    expect(c.voidAttempt).toHaveBeenCalled()
  })
})

describe('void + extra attempt on a running attempt (R-H1)', () => {
  const spec: ActionSpec = {
    kind: 'voidAndGrant',
    attemptId: 'q.r1',
    candidateKey: 'k',
    name: 'Ali',
    fallback: null,
    active: true,
  }

  it('asks once, with a reason, and does not talk about a previous result', () => {
    const d = describeAction(spec)
    expect(d.reason).toBe('required')
    expect(d.body).toMatch(/exactly one extra attempt/i)
    expect(d.body).not.toMatch(/counting result|counts again/i)
  })

  it('re-reads the status first, then voids and grants', async () => {
    const c = calls()
    await runAction('q', spec, 'lost phone', c)
    expect(c.attemptStatus).toHaveBeenCalledWith('q', 'q.r1')
    expect(c.voidAttempt).toHaveBeenCalledWith('q', 'q.r1', 'lost phone')
    expect(c.grantExtraAttempt).toHaveBeenCalledWith('q', 'k')
  })

  it('grant fails after the void: the error carries a grant-only retry, and the retry grants once without voiding again', async () => {
    const c = calls()
    vi.mocked(c.grantExtraAttempt).mockRejectedValueOnce(new ApiError('candidate_not_found'))
    const err = await runAction('q', spec, 'lost phone', c).then(
      () => null,
      (e: unknown) => e,
    )
    expect(err).toBeInstanceOf(GrantPendingError)
    const pending = err as GrantPendingError
    expect(pending.message).toMatch(/was voided/i)
    expect(pending.message).not.toMatch(/was not voided/i)
    expect(pending.message).toMatch(/extra attempt/i)
    expect(pending.retry).toEqual({ kind: 'grantExtra', candidateKey: 'k', name: 'Ali' })
    // the status now reads void: a retry of the grant-only spec must not look at it
    vi.mocked(c.attemptStatus).mockResolvedValue('void')
    await runAction('q', pending.retry, '', c)
    expect(c.voidAttempt).toHaveBeenCalledTimes(1)
    expect(c.grantExtraAttempt).toHaveBeenCalledTimes(2)
    expect(c.attemptStatus).toHaveBeenCalledTimes(1)
  })

  it('a fresh run on a voided attempt is still stale, so two tabs cannot grant twice', async () => {
    const c = calls()
    vi.mocked(c.attemptStatus).mockResolvedValue('void')
    await expect(runAction('q', spec, 'x', c)).rejects.toBeInstanceOf(StaleAttemptError)
    expect(c.grantExtraAttempt).not.toHaveBeenCalled()
  })

  it('refuses when the attempt has finished since the page loaded', async () => {
    const c = calls()
    vi.mocked(c.attemptStatus).mockResolvedValue('submitted')
    await expect(runAction('q', spec, 'x', c)).rejects.toBeInstanceOf(StaleAttemptError)
    expect(c.voidAttempt).not.toHaveBeenCalled()
    expect(c.grantExtraAttempt).not.toHaveBeenCalled()
  })
})
