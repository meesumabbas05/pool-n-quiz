// What each admin-control action says and does, and the confirm-with-reason flow (Stage F, F2 / F4).
import type { NegativeMarking } from '@quiz/shared'
import { toApiError } from './api-error.js'
import type { DisqualifyTarget } from './api.js'
import { resultsErrorMessage, resultsMessage } from './results-messages.js'

export type Fallback = { attemptId: string; when: number | null } | null

export type ActionSpec =
  | { kind: 'void'; attemptId: string; name: string; fallback: Fallback }
  | { kind: 'voidActive'; attemptId: string; name: string }
  | {
      kind: 'voidAndGrant'
      attemptId: string
      candidateKey: string
      name: string
      fallback: Fallback
      /** A running or approved attempt: its status is re-read first and no previous result is mentioned. */
      active?: boolean
    }
  | { kind: 'grantExtra'; candidateKey: string; name: string }
  | { kind: 'disqualify'; target: DisqualifyTarget; name: string }
  | { kind: 'undoDisqualify'; target: DisqualifyTarget; name: string }
  | { kind: 'approve'; attemptId: string; name: string }
  | { kind: 'reject'; attemptId: string; name: string }
  | { kind: 'negativeMarking'; enabled: boolean; penalty: number }

/** The callables an action may use, injectable for tests. */
export type Calls = {
  decidePending(
    quizId: string,
    attemptId: string,
    decision: 'approve' | 'reject',
    note?: string,
  ): Promise<unknown>
  grantExtraAttempt(quizId: string, candidateKey: string): Promise<unknown>
  voidAttempt(quizId: string, attemptId: string, reason: string): Promise<unknown>
  setDisqualified(
    quizId: string,
    target: DisqualifyTarget,
    disqualified: boolean,
    reason?: string,
  ): Promise<unknown>
  setNegativeMarking(nm: NegativeMarking): Promise<unknown>
  /** The attempt's current status, read fresh from the database (null when it no longer exists). */
  attemptStatus(quizId: string, attemptId: string): Promise<string | null>
}

/** The attempt changed since the page loaded, so the action was refused; the page should reload. */
export class StaleAttemptError extends Error {
  constructor(name: string) {
    super(
      `${name}'s attempt is no longer running or waiting to start (it was submitted, timed out or changed), so it was not voided. The list has been refreshed.`,
    )
    this.name = 'StaleAttemptError'
  }
}

/**
 * The void went through but the extra attempt could not be granted. `retry` is the grant-only
 * action for the dialog: voiding again would be refused as stale for a running attempt, and is
 * not needed.
 */
export class GrantPendingError extends Error {
  readonly retry: ActionSpec
  constructor(name: string, candidateKey: string, reason: string, cause: unknown) {
    super(
      `${name}'s attempt was voided, but the extra attempt could not be granted: ${reason} Press the button again in this dialog to grant the extra attempt; the attempt is already voided and will not be voided again.`,
      { cause },
    )
    this.name = 'GrantPendingError'
    this.retry = { kind: 'grantExtra', candidateKey, name }
  }
}

export const MAX_REASON = 500

export type ActionView = {
  title: string
  body: string
  reason: 'required' | 'optional' | 'none'
  reasonLabel: string
  confirmLabel: string
}

const targetOf = (t: DisqualifyTarget) =>
  'attemptId' in t ? 'this attempt only' : "all of this candidate's attempts"

function afterVoid(fallback: Fallback): string {
  if (fallback === null) {
    return 'There is no other finished attempt for this candidate, so they will have no counting result until they finish a new one.'
  }
  const when =
    fallback.when === null ? '' : ` (finished ${new Date(fallback.when).toLocaleString()})`
  return `Their previous attempt${when} counts again as their result.`
}

export function describeAction(spec: ActionSpec): ActionView {
  switch (spec.kind) {
    case 'void':
      return {
        title: `Void the attempt of ${spec.name}?`,
        body:
          "Voiding removes this attempt from the results, ranks, the shortlist and exports. It still uses up the candidate's attempt: they cannot start again unless you grant an extra attempt. " +
          afterVoid(spec.fallback),
        reason: 'required',
        reasonLabel: 'Reason for voiding (kept in the audit log)',
        confirmLabel: 'Void attempt',
      }
    case 'voidActive':
      return {
        title: `Void the running attempt of ${spec.name}?`,
        body: "The candidate is locked out while an attempt is still open, for example on another device. Voiding closes it and discards its answers. It still uses up the candidate's attempt: Void alone does not let the candidate start again. To let them start once more, use Void + extra attempt, or grant an extra attempt afterwards.",
        reason: 'required',
        reasonLabel: 'Reason for voiding (kept in the audit log)',
        confirmLabel: 'Void attempt',
      }
    case 'voidAndGrant':
      return {
        title: `Void the attempt of ${spec.name} and grant an extra attempt?`,
        body:
          'The attempt is voided (it is left out of results, ranks, the shortlist and exports, and it uses up an attempt), and exactly one extra attempt is granted, so the candidate can start once more. ' +
          (spec.active ? '' : afterVoid(spec.fallback)),
        reason: 'required',
        reasonLabel: 'Reason (kept in the audit log)',
        confirmLabel: 'Void and grant',
      }
    case 'grantExtra':
      return {
        title: `Grant ${spec.name} an extra attempt?`,
        body: 'The candidate may start one more attempt than the quiz normally allows. Their result then follows the latest finished attempt.',
        reason: 'none',
        reasonLabel: '',
        confirmLabel: 'Grant extra attempt',
      }
    case 'disqualify':
      return {
        title: `Disqualify ${spec.name}?`,
        body: `This applies to ${targetOf(spec.target)}. They are taken out of the ranking and shown in the Disqualified list. You can undo it later.`,
        reason: 'required',
        reasonLabel: 'Reason for disqualifying (shown in the results and exports)',
        confirmLabel: 'Disqualify',
      }
    case 'undoDisqualify':
      return {
        title: `Undo the disqualification of ${spec.name}?`,
        body: `This applies to ${targetOf(spec.target)}. They return to the ranking.`,
        reason: 'none',
        reasonLabel: '',
        confirmLabel: 'Undo disqualification',
      }
    case 'approve':
      return {
        title: `Approve the new name ${spec.name}?`,
        body: 'The candidate may now start the quiz from the same phone. They start fresh when they come back to the link.',
        reason: 'optional',
        reasonLabel: 'Note (optional)',
        confirmLabel: 'Approve',
      }
    case 'reject':
      return {
        title: `Reject the new name ${spec.name}?`,
        body: 'The request is closed and counts as their attempt, so they cannot start again unless you grant an extra attempt.',
        reason: 'optional',
        reasonLabel: 'Note (optional)',
        confirmLabel: 'Reject',
      }
    case 'negativeMarking':
      return spec.enabled
        ? {
            title: `Turn negative marking on (penalty ${spec.penalty})?`,
            body: `Every wrong answer will subtract ${spec.penalty} from the score, for all candidates of this quiz. Results are re-graded and re-ranked right away.`,
            reason: 'none',
            reasonLabel: '',
            confirmLabel: 'Save and re-rank',
          }
        : {
            title: 'Turn negative marking off?',
            body: 'Wrong answers will no longer subtract marks, for all candidates of this quiz. Results are re-graded and re-ranked right away.',
            reason: 'none',
            reasonLabel: '',
            confirmLabel: 'Save and re-rank',
          }
  }
}

export type ConfirmState =
  | { phase: 'idle'; spec: null; reason: ''; error: null }
  | { phase: 'asking' | 'busy'; spec: ActionSpec; reason: string; error: string | null }

export const idleConfirm: ConfirmState = { phase: 'idle', spec: null, reason: '', error: null }

export type ConfirmEvent =
  | { type: 'open'; spec: ActionSpec }
  | { type: 'reason'; reason: string }
  | { type: 'submit' }
  | { type: 'failed'; message: string; spec?: ActionSpec }
  | { type: 'done' }
  | { type: 'cancel' }

/** The confirmation dialog: nothing is sent until `submit` passes the reason checks. */
export function confirmReducer(state: ConfirmState, event: ConfirmEvent): ConfirmState {
  switch (event.type) {
    case 'open':
      return { phase: 'asking', spec: event.spec, reason: '', error: null }
    case 'reason':
      return state.phase === 'asking' ? { ...state, reason: event.reason, error: null } : state
    case 'submit': {
      if (state.phase !== 'asking') return state
      const reason = state.reason.trim()
      const need = describeAction(state.spec).reason
      if (need === 'required' && reason === '') {
        return { ...state, error: resultsMessage('reason_required') }
      }
      if (reason.length > MAX_REASON) {
        return { ...state, error: resultsMessage('reason_too_long') }
      }
      return { ...state, phase: 'busy', error: null }
    }
    case 'failed':
      return state.phase === 'busy'
        ? { ...state, phase: 'asking', error: event.message, spec: event.spec ?? state.spec }
        : state
    case 'done':
      return idleConfirm
    case 'cancel':
      return state.phase === 'asking' ? idleConfirm : state
  }
}

/** Performs a confirmed action. Throws the callable's error (void + grant explains a half-done state). */
export async function runAction(
  quizId: string,
  spec: ActionSpec,
  rawReason: string,
  calls: Calls,
): Promise<void> {
  const reason = rawReason.trim()
  switch (spec.kind) {
    case 'voidActive': {
      // The list is stale data, and the server voids any status but pending: look again first.
      const status = await calls.attemptStatus(quizId, spec.attemptId)
      if (status !== 'in_progress' && status !== 'approved') throw new StaleAttemptError(spec.name)
      await calls.voidAttempt(quizId, spec.attemptId, reason)
      return
    }
    case 'void':
      await calls.voidAttempt(quizId, spec.attemptId, reason)
      return
    case 'voidAndGrant':
      if (spec.active) {
        const status = await calls.attemptStatus(quizId, spec.attemptId)
        if (status !== 'in_progress' && status !== 'approved')
          throw new StaleAttemptError(spec.name)
      }
      await calls.voidAttempt(quizId, spec.attemptId, reason)
      try {
        await calls.grantExtraAttempt(quizId, spec.candidateKey)
      } catch (err) {
        throw new GrantPendingError(
          spec.name,
          spec.candidateKey,
          resultsErrorMessage(toApiError(err)),
          err,
        )
      }
      return
    case 'grantExtra':
      await calls.grantExtraAttempt(quizId, spec.candidateKey)
      return
    case 'disqualify':
      await calls.setDisqualified(quizId, spec.target, true, reason)
      return
    case 'undoDisqualify':
      await calls.setDisqualified(quizId, spec.target, false)
      return
    case 'approve':
      await calls.decidePending(quizId, spec.attemptId, 'approve', reason || undefined)
      return
    case 'reject':
      await calls.decidePending(quizId, spec.attemptId, 'reject', reason || undefined)
      return
    case 'negativeMarking':
      await calls.setNegativeMarking({ enabled: spec.enabled, penalty: spec.penalty })
      return
  }
}
