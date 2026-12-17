// Pure rules for attempts: tokens, ids, deadlines, time taken, tab-event bookkeeping.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { isValidQuestionId, type TabEvent } from '@quiz/shared'

/** FR-30: answers arriving up to this long after the deadline are still accepted. */
export const GRACE_MS = 10_000
/** D0b: only the first 200 tab events are stored on the attempt. */
export const MAX_STORED_TAB_EVENTS = 200

/** A fresh secret attempt token (256 bits, url-safe). Only its hash is ever stored. */
export function newAttemptToken(): string {
  return randomBytes(32).toString('base64url')
}

export function hashToken(token: string): string {
  return createHash('sha256').update(token, 'utf8').digest('hex')
}

/** Constant-time check of a presented token against the stored hash; never throws. */
export function tokenMatches(storedHash: unknown, token: string): boolean {
  if (typeof storedHash !== 'string' || !/^[0-9a-f]{64}$/.test(storedHash)) return false
  const a = Buffer.from(storedHash, 'hex')
  const b = Buffer.from(hashToken(token), 'hex')
  return a.length === b.length && timingSafeEqual(a, b)
}

/**
 * Attempt ids are `<quizId>.<autoId>`: the callables only receive an attemptId, and the
 * attempt lives under its quiz, so the quiz id is recovered from the id itself (no
 * collection-group lookup). The id is still the plain document id of the attempt.
 */
export function makeAttemptId(quizId: string, autoId: string): string {
  return `${quizId}.${autoId}`
}

export function parseAttemptId(id: string): { quizId: string } | null {
  if (id.includes('/')) return null
  const dot = id.lastIndexOf('.')
  if (dot <= 0 || dot === id.length - 1) return null
  const quizId = id.slice(0, dot)
  // Both parts must be usable as Firestore document ids, or the lookup would fail `internal`.
  if (!isValidQuestionId(quizId) || !isValidQuestionId(id.slice(dot + 1))) return null
  return { quizId }
}

/** True when `now` is strictly past deadline + grace. */
export function isOverdue(deadlineMs: number, now: number): boolean {
  return now > deadlineMs + GRACE_MS
}

/** D4 submitAttempt: min(durationSec, ceil((now - startedAt) / 1000)), never negative. */
export function timeTakenSec(startedAtMs: number, now: number, durationSec: number): number {
  return Math.max(0, Math.min(durationSec, Math.ceil((now - startedAtMs) / 1000)))
}

/**
 * Maps the candidate's display index to the canonical option index through the attempt's
 * option order. null (skipped) stays null; anything that is not a valid index -> 'invalid'.
 */
export function canonicalIndex(order: number[], display: unknown): number | null | 'invalid' {
  if (display === null) return null
  if (typeof display !== 'number' || !Number.isInteger(display)) return 'invalid'
  if (display < 0 || display >= order.length) return 'invalid'
  return order[display]!
}

export type TabState = { tabEvents: TabEvent[]; tabSwitchCount: number; tabAwayMs: number }

/** D4 logTabEvent bookkeeping: awayMs = max(0, returned - left), capped at the duration. */
export function applyTabEvent(
  state: TabState,
  ev: { leftAt: number; returnedAt: number },
  durationSec: number,
): TabState {
  const awayMs = Math.min(Math.max(0, ev.returnedAt - ev.leftAt), durationSec * 1000)
  const tabEvents =
    state.tabEvents.length < MAX_STORED_TAB_EVENTS
      ? [...state.tabEvents, { leftAt: ev.leftAt, returnedAt: ev.returnedAt, awayMs }]
      : state.tabEvents
  return {
    tabEvents,
    tabSwitchCount: state.tabSwitchCount + 1,
    tabAwayMs: state.tabAwayMs + awayMs,
  }
}
