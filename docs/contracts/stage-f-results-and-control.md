# Stage F contract — grading, results, admin control and export (PLAN M7; FR-17, FR-22, FR-34 – FR-44, Decisions 1, 3, 5)

Conventions from Stage B §B0 apply. All functions here are owner-only admin callables, and each writes an audit entry.

## F0. Input limits (all F callables)
- `quizId`, `attemptId`, `candidateKey`: strings ≤ 200 that are valid Firestore document ids; anything else → the matching not-found code (`quiz_not_found` / `attempt_not_found` / `candidate_not_found`), never `internal`. An `attemptId` must belong to the given `quizId` (prefix `<quizId>.`), else `attempt_not_found`.
- `note`, `reason`: strings ≤ 500 after trimming → else `validation_failed` (`note` / `reason`, `note_too_long` / `reason_too_long`). `decision` must be `'approve'` or `'reject'` → else `validation_failed` (`decision`, `decision_invalid`). `disqualified` must be a boolean; `target` must have exactly one of `attemptId` / `candidateKey`.
- Wrong JSON types anywhere → `validation_failed` with code `type_invalid` for that field.

## F1. Grading (Decision 3, FR-34, FR-36)
`gradeQuiz({ quizId }) → { graded: number, missingQuestionIds: string[] }`
- First expires overdue attempts of this quiz (Stage D `expireOverdueAttempts` semantics).
- For every `submitted` or `timed_out` attempt: `gradeAttempt` with the quiz's **current** `correctIndex` per question; writes `answers[qid].result` for every assigned question (an assigned question with no answer gets an `answers[qid]` entry `{ selectedIndex: null, answeredAt: null, result: 'unanswered' }`), and `correctCount`, `wrongCount`, `unansweredCount`, `gradedAt`.
- A question id that no longer exists in the bank is graded `unanswered` (not wrong) and its id is reported in `missingQuestionIds` (deduplicated).
- Writes in batches (≤ 500 per batch); safe to run repeatedly (idempotent).
- Audit `quiz_graded` (after = `{ graded }`).
The web results page calls `gradeQuiz` when it opens and after any scoring/answer-key change, then reads attempts directly (owner read rules).

## F2. Admin control
- `decidePending({ quizId, attemptId, decision: 'approve' | 'reject', note?: string }) → { status }` (FR-17, Decision 5). Only `pending` attempts → else `failed-precondition` / `not_pending`. Approve → `status: 'approved'`; reject → `status: 'void'`, `voidReason: note ?? 'rejected'`, `rejectedPending: true` (counts toward the candidate's attempt limit; see Stage D step 6 — `grantExtraAttempt` lets them try again). Stores `decidedBy`, `decidedAt`, `decisionNote`. Audit `pending_approved` / `pending_rejected`.
- `grantExtraAttempt({ quizId, candidateKey }) → { extraAttemptsGranted }` — increments `candidates/{key}.extraAttemptsGranted`; unknown key → `not-found` / `candidate_not_found`. Audit `extra_attempt_granted`. (Phase-1 replacement for the redo form.)
- `voidAttempt({ quizId, attemptId, reason }) → { ok: true }` — for an attempt stuck on another device (Decision 1) or any attempt the admin wants removed; sets `status: 'void'`, `voidReason`. Empty reason → `validation_failed` (`reason`, `reason_required`). Audit `attempt_voided`. A void attempt never counts and doesn't use up an attempt (Stage D rule: only `submitted`/`timed_out` count toward the limit).
- `setDisqualified({ quizId, target: { attemptId: string } | { candidateKey: string }, disqualified: boolean, reason?: string }) → { ok: true }` (FR-41). `true` needs a non-empty reason (`reason_required`); sets `disqualified: { reason, by, at }` on the attempt or the candidate. `false` sets it to null (undo). Unknown target → `attempt_not_found` / `candidate_not_found`. Audit `attempt_disqualified` / `candidate_disqualified` / `disqualification_undone`.

## F3. Shared result building (`@quiz/shared`, pure)
```ts
type ResultRow = {
  attemptId: string; candidateKey: string; name: string; fatherName: string; phoneNorm: string;
  language: Lang; windowId: string | null; status: 'submitted' | 'timed_out';
  correctCount: number; wrongCount: number; unansweredCount: number; timeTakenSec: number;
  tabSwitchCount: number; tabAwayMs: number; flags: string[]; isRedo: boolean;
  disqualifiedReason: string | null; // attempt-level reason, else candidate-level, else null
  score: number; rank: number | null; // rank null when disqualified
}
buildResultRows(input: {
  attempts: (AttemptSummary & { language: Lang; windowId: string | null; tabSwitchCount: number; tabAwayMs: number; flags: string[]; isRedo: boolean; attemptDisqualifiedReason: string | null })[];
  candidates: Record<string, { name: string; fatherName: string; phoneNorm: string; disqualifiedReason: string | null }>;
  settings: { marksPerQuestion: number; negativeMarking: NegativeMarking };
}): ResultRow[]
```
Uses `selectCountingAttempts` (latest finished attempt per candidate, FR-22) and `rankAttempts`. Output: ranked rows in rank order, followed by disqualified rows (rank null) ordered by score desc then candidateKey. Score is always computed.

```ts
type ResultFilters = {
  windowId?: string | null; // null = attempts started without a window (manual open)
  language?: Lang; flagged?: boolean; redo?: boolean;
  disqualified?: 'exclude' | 'include' | 'only'; // default 'exclude'
  minTabSwitches?: number; minAwaySec?: number;
}
filterResults(rows: ResultRow[], filters: ResultFilters): ResultRow[]
```
Each given filter must hold (`flagged: true` = `flags.length > 0`; `false` = none). Order preserved; ranks are not recomputed.

```ts
groupByPhone(rows: ResultRow[]): { phoneNorm: string; rows: ResultRow[] }[]
```
FR-40: only phones with 2 or more rows, groups ordered by phoneNorm, rows inside in input order.

```ts
RESULT_COLUMNS: readonly ['rank','name','father_name','phone','language','window','score','correct','wrong','unanswered','time_taken_sec','tab_switches','tab_away_sec','flags','redo','disqualified_reason']
resultsCsv(rows: ResultRow[], windowLabels: Record<string, string>): string
```
UTF-8 with BOM (so Excel opens Urdu correctly), CRLF, RFC 4180 quoting; header = `RESULT_COLUMNS`. `window` = label (or id if no label, empty when null); `tab_away_sec` = round(tabAwayMs / 1000); `flags` joined with `; `; `redo` = `yes`/`no`; empty for null rank/reason.

## F4. Results web (FR-38 – FR-43)
`/admin/quizzes/:quizId/results`: calls `gradeQuiz`, then shows `buildResultRows` with all `ResultFilters` as controls, a shortlist control (top N or cut-off score, via `shortlist`), a "same phone" view via `groupByPhone`, negative-marking switch + penalty editor (calls `updateQuiz`, then re-grades/re-ranks), attempt detail drawer (FR-42: questions in the attempt's language with chosen and correct option, time taken, tab-switch log), disqualify/undo, grant extra attempt, void attempt, and a "Pending names" queue with approve/reject. Export buttons: CSV (`resultsCsv`) and XLSX (SheetJS, same columns) for the current filtered view and for the shortlist.

## F5. Review amendments (binding)
1. `voidAttempt` on a `pending` attempt → `failed-precondition` / `not_voidable` (use `decidePending`). Voiding it would otherwise make the new name known to the phone and let it start without approval (FR-17, Decision 5).
2. Ungraded attempts: the `buildResultRows` attempt input carries `gradedAt` (null when not graded yet). A counting attempt with `gradedAt === null` gives a row with `rank: null`, flag `'not_graded'`, placed after the ranked rows (before disqualified ones), and it never displaces ranking of other candidates. The results page re-runs `gradeQuiz` before every CSV export and offers a "Re-grade" action; it shows a notice when any row is `not_graded`.
3. `groupByPhone` ignores rows with an empty `phoneNorm`.

## F6. Void semantics (binding; owner, 2026-12-18; supersedes the last sentence of `voidAttempt` in F2)
- A void attempt is left out of results, ranks, the shortlist and exports. It **uses up** the attempt (Stage D §D11): voiding alone never lets the candidate start again. "Void + grant extra attempt" gives exactly **one** more attempt.
- When a voided attempt was the candidate's counting attempt, their latest other finished, non-void attempt (if any) counts instead (FR-22, unchanged).
- The results page's help text and the void / void + extra attempt confirmations say exactly this. The "two retries" wording is removed.

### F6 amendment (review R-H1, 2026-12-18): reaching the extra attempt after a void
- Every row in "Running or waiting to start" offers **Void + extra attempt** (one confirmation, `voidAndGrant`) next to Void. Its note says that Void alone does not let the candidate start again.
- A new section **"Voided or rejected"** lists every candidate whose most recent used attempt is `void` (including a rejected pending attempt) and who has no extra attempt left. Each row shows the name, phone, when the attempt was voided or rejected, and the reason, with an **Extra attempt** button (`grantExtraAttempt`). After the grant, the row disappears.
- The `attempt_voided` and `pending_rejected` screens on the candidate page label their button "Check again" (en/ur/ro), not "Try again".
- (D11.5) "Voided or rejected" lists a candidate only when they have no finished non-void attempt (and, as before, no open attempt and no unused extra attempt). A candidate with a valid finished attempt shows in Results as usual and is never listed there.
