# Stage D contract — link, QR, windows and the attempt engine (PLAN M4 + M5)

Conventions from Stage B §B0 apply. Candidate functions need **no** auth. They never return a correct answer, a result, a score or any question other than the current one (FR-27, FR-33).

## D0. Type changes and paths
All candidate data lives under the quiz: `quizzes/{quizId}/attempts/{attemptId}`, `…/candidates/{candidateKey}`, `…/phones/{phoneNorm}`, `…/windows/{windowId}`, `…/questions/{questionId}`. Stored instants (`startedAt`, `deadlineAt`, `submittedAt`, `answeredAt`, `manualState.setAt/until` as written by functions) are Firestore Timestamps; tab event `leftAt`/`returnedAt` are stored as given (epoch ms). Values returned by callables are epoch ms.
`Attempt.status` becomes `'pending' | 'approved' | 'in_progress' | 'submitted' | 'timed_out' | 'void'`. `ManualState` unchanged.

## D0b. Input limits (all callables; candidate ones are public and unauthenticated)
Check the JS type of every field before using it; never let odd JSON throw (that would surface as `internal`).
- Candidate identity (startAttempt): `name`, `fatherName` strings ≤ 100 characters after trimming (`name_too_long`, `father_name_too_long`); `phone`, `backupPhone` strings ≤ 30 (`phone_invalid` / `backup_phone_invalid`); `email` string ≤ 254 (`email_invalid`); `language` string; `slug` string ≤ 100 (otherwise `quiz_not_found`). A field of the wrong type → `validation_failed` with code `type_invalid` at that field.
- `attemptId` / `attemptToken`: strings ≤ 200; anything else is treated as an invalid token (startAttempt ignores it; D4 functions return `bad_token`). An `attemptId` whose parts are not valid Firestore document ids (e.g. `..a`, `__x__.y`) is also `bad_token`, never `internal`.
- `questionIndex` must be an integer (else `not_current_question`); `selectedIndex` an integer or `null` (else `selected_invalid`).
- `leftAt` / `returnedAt` (client clock, epoch ms): finite numbers ≥ 0 and ≤ 10¹³ (else `validation_failed` / `type_invalid`). `awayMs` per event is capped at `durationSec × 1000`. Only the first 200 tab events are stored in `tabEvents`; `tabSwitchCount` and `tabAwayMs` keep counting past that (keeps the attempt doc far below 1 MiB).
- Admin: window `label` string ≤ 100 or absent; `startAt`/`endAt` finite numbers; `closeAfterHours` ≤ 720 (else `close_after_invalid`).

## D1. Windows and manual state (admin, owner only)
- `saveWindow({ quizId, window: { id?: string; label?: string; startAt: number; endAt: number } }) → { windowId }` — `endAt <= startAt` → `validation_failed` with `{ field: 'window', code: 'window_invalid' }`. Creates (generated id) or overwrites `windows/{id}` `{ label: string | null, startAt: Timestamp, endAt: Timestamp }`. Audit `window_saved`.
- `deleteWindow({ quizId, windowId }) → { ok: true }` — audit `window_deleted`.
- `setManualState({ quizId, state: 'open' | 'closed' | null, closeAfterHours?: number }) → { manualState }` — sets `setAt` = server now; `until` = now + hours × 3,600,000 when `state === 'open'` and `closeAfterHours > 0`, else null; `state: null` clears all three. `closeAfterHours` ≤ 0 or non-number → `validation_failed` (`closeAfterHours`, `close_after_invalid`). Audit `quiz_opened` / `quiz_closed` / `manual_cleared`.
- Admin quiz page shows the fixed link `https://<host>/q/{slug}`, a QR code of it (download as PNG), the current open state (via `resolveOpenState`), windows list editor, and the manual switch with optional "close after N hours".

## D2. Public quiz info
`getQuizPublic({ slug }) → { quizId, title, languages, open: boolean, windowLabel: string | null, durationSec, questionsPerAttempt, tabWarningText }`
Unknown or archived slug → `not-found` / `quiz_not_found`. Uses `resolveOpenState` with server time.

## D3. Starting, resuming and identity (FR-11, FR-13–FR-18, FR-23–FR-26, Decisions 1, 2, 5)
`startAttempt({ slug, language, name, fatherName, phone, backupPhone?, email?, attemptId?, attemptToken? })`

Returns one of:
- `{ status: 'started' | 'resumed', attemptId, attemptToken, deadlineAt, serverNow, questionCount, questionIndex, question: QuestionView }`
- `{ status: 'pending', attemptId, attemptToken }`

`QuestionView = { id: string, text: string, options: string[], image: string | null }` — text and options in the attempt's language, options in this attempt's display order.

Order of checks:
1. Slug unknown/archived → `quiz_not_found`.
2. `attemptId` + `attemptToken` given and valid for an attempt of this quiz (token compared against a stored SHA-256 hash; the raw token is never stored):
   - `in_progress` and server now ≤ `deadlineAt` + 10 s → `resumed`, same questions, same position, timer still counting. Works even if the quiz is now closed (FR-11).
   - `pending` → `{ status: 'pending' }` again.
   - `approved` → starts it now (step 7) and returns `started`, even if the identity fields differ in formatting.
   - finished/void/expired → ignore the token and continue with step 3.
   An invalid token is ignored (no error).
3. Quiz not open now → `failed-precondition` / `quiz_closed`.
4. `language` not enabled → `invalid-argument` / `language_not_enabled`.
5. Validate identity: name and fatherName must be non-empty after `normalizeName` (`name_required`, `father_name_required`); `normalizePhone(phone, quiz.rules.defaultCountryCode)` must succeed (`phone_invalid`); `backupPhone` if given must normalise (`backup_phone_invalid`); `email` if given must look like `x@y.z` (`email_invalid`). Errors → `validation_failed`.
6. With the candidate key (`candidateKey(phoneNorm, nameNorm, fatherNorm)`):
   - An `in_progress` attempt for the key exists and is not expired → `failed-precondition` / `attempt_in_progress_elsewhere` (Decision 1: no resume without the token). An expired one is first marked `timed_out` (see D6).
   - A `pending` attempt for the key exists → `failed-precondition` / `pending_approval`.
   - An `approved` attempt for the key exists → start it (step 7) and return `started` with a new token.
   - Used attempts — `submitted`, `timed_out`, and `void` attempts with `rejectedPending: true` (a pending attempt the admin rejected, Stage F) — ≥ 1 + `candidates/{key}.extraAttemptsGranted` → `failed-precondition` / `pending_rejected` when the most recent used attempt is a rejected pending one, else `already_attempted`. (Without this, a rejected candidate could simply start again, because their key is already known to the phone.) Other `void` attempts never count.
   - Phone rule (FR-16, FR-17): let `known = phones/{phoneNorm}.candidateKeys`. If the key is new to this phone and `known` is non-empty, and either `rules.newNameOnSamePhone === 'approval'` or `known.length >= rules.autoNamesPerPhone`, create a `pending` attempt (no questions, no timer; Decision 5) and return `{ status: 'pending' }`. The key is added to `candidateKeys` either way.
7. Start: pick questions with `assignQuestions` using `phones/{phoneNorm}.seenCounts` and the quiz's active bank; bank too small → `failed-precondition` / `bank_too_small`. Option order per question: `shuffledOrder(n)` when `display.shuffleOptions`, else identity. Increment `seenCounts` for every assigned id. Set `startedAt` = now, `deadlineAt` = now + durationSec × 1000, `currentIndex` 0, `windowId` from `resolveOpenState` (null when opened manually outside windows), `flags` includes `'bank_reused'` when any category reused, `isRedo` true when this is not the candidate's first counted attempt. Set the quiz's `lockedAt` if it is null. Upsert `candidates/{key}` with the normalised and display fields (`extraAttemptsGranted` 0 on create).
   Steps 6–7 run in a Firestore transaction keyed on the candidate and phone docs, so two simultaneous starts for the same identity produce exactly one attempt and the other gets `attempt_in_progress_elsewhere`.

Attempt doc (in addition to requirements data model): `attemptTokenHash`, `optionOrder` (questionId → canonical index per display position), `questionIds`, `answers` (questionId → `{ selectedIndex: number | null, answeredAt }`, canonical index), counts initialised to 0, `tabEvents: []`, `tabSwitchCount: 0`, `tabAwayMs: 0`, `flags: []`, `submittedAt: null`, `timeTakenSec: null`, `disqualified: null`.

## D4. Taking the quiz (FR-26 – FR-30, FR-33, Decision 7)
All take `{ attemptId, attemptToken }`; wrong token or unknown attempt → `permission-denied` / `bad_token`.
- `getCurrentQuestion(...) → { status: 'in_progress', deadlineAt, serverNow, questionCount, questionIndex, question } | { status: 'submitted' | 'timed_out' | 'pending' | 'approved' | 'void' }`
- `saveAnswer({ attemptId, attemptToken, questionIndex, selectedIndex: number | null }) → { status: 'in_progress', questionIndex, question, deadlineAt, serverNow, questionCount } | { status: 'last_answered' }`
  - `selectedIndex` is the **display** index; it is stored as the canonical index via `optionOrder`. `null` = skipped. Out of range → `invalid-argument` / `selected_invalid`.
  - Server now > `deadlineAt` + 10 s → attempt becomes `timed_out` (D6) and the call fails `failed-precondition` / `deadline_passed`; the answer is not stored.
  - `questionIndex === currentIndex` → store, advance `currentIndex`, return the next question, or `last_answered` after the last one.
  - Idempotent retry: `questionIndex === currentIndex − 1` with the same stored answer → return the same response as the original call. Any other index (or a different answer to the previous one) → `failed-precondition` / `not_current_question`.
  - Attempt not `in_progress` → `failed-precondition` / `attempt_finished`.
- `submitAttempt({ attemptId, attemptToken }) → { status: 'submitted' | 'timed_out' }` — sets `status: 'submitted'`, `submittedAt` = now, `timeTakenSec` = min(durationSec, ceil((submittedAt − startedAt) / 1000)). Past deadline + 10 s → becomes `timed_out` instead. Already finished → returns its status unchanged (idempotent).
- `logTabEvent({ attemptId, attemptToken, leftAt, returnedAt }) → { tabSwitchCount, autoSubmitted: boolean }` (FR-31, FR-32) — `awayMs = max(0, returnedAt − leftAt)`; appends `{ leftAt, returnedAt, awayMs }`, increments `tabSwitchCount`, adds to `tabAwayMs`. When `display.autoSubmitAfterSwitches > 0` and the count reaches it, submits the attempt with flag `auto_submitted_switches` and returns `autoSubmitted: true`. Allowed while `in_progress` (and within deadline + 10 s); otherwise `attempt_finished`.

## D5. Abuse protection (NFR Abuse)
- App Check: enforced on candidate functions when env `ENFORCE_APP_CHECK=true` (default false; emulators run without it).
- Rate limits per client IP (hashed), configurable by env vars `START_RATE_LIMIT_PER_MIN` (per IP) and `ANSWER_RATE_LIMIT_PER_MIN` (per attempt, covers saveAnswer and logTabEvent), with these defaults: `startAttempt` 300 per minute per IP (venues share one IP behind Wi-Fi), `saveAnswer`/`logTabEvent` 120 per minute per attempt. Over the limit → `resource-exhausted` / `rate_limited`. The `startAttempt` counter lives in Firestore under `rateLimits/{bucketId}` with expiry and is **sharded**: N shard docs per IP per minute (env `RATE_LIMIT_SHARDS`, default 10), a request picks one shard at random and is limited at `ceil(limit / N)` per shard, so a venue burst never concentrates on one document. If the limiter itself fails (e.g. transaction contention, `ABORTED`), the call fails `resource-exhausted` / `rate_limited` — never `internal`. The per-attempt counter for `saveAnswer` / `logTabEvent` is kept on the attempt doc itself (`rateMinute`, `rateCount`), inside the same read and write, so D7's cost holds.

## D6. Time-outs
- Scheduled function `expireAttempts` every 1 minute: every `in_progress` attempt with `deadlineAt + 10 s < now` → `status: 'timed_out'`, `submittedAt = deadlineAt`, `timeTakenSec = durationSec`. Implemented as a helper `expireOverdueAttempts(now: number): Promise<number>` (returns how many it expired), exported by name from `functions/src/index.ts` (so it is present in the bundle) but not registered as an endpoint, (also called lazily by D3/D4 for the attempt in hand) so it can be tested directly.

## D7. Performance (NFR Load)
- `startAttempt` assigns questions from the same per-instance bank cache (≤ 60 s old; one bank load per instance per minute, not one per start). A question deactivated less than 60 s earlier may still be assigned — accepted.
- `saveAnswer` does at most 1 attempt read + 1 attempt write and reads the question text from an in-memory per-instance cache of the quiz's bank (refreshed when older than 60 s). No write to the quiz doc or phone doc per answer.
- Functions set `minInstances` and `concurrency` from env (`FN_MIN_INSTANCES`, default 0; `FN_CONCURRENCY`, default 80).

## D9. Amendment (Stage E review)
- `getCurrentQuestion` for a `void` attempt also returns `rejectedPending: boolean` (true when the attempt was a pending one the admin rejected). It is the candidate's own attempt status, so nothing is leaked. Other statuses are unchanged.

## D10. English-only names (binding; PLAN Decision 9)
- `@quiz/shared` exports `isEnglishName(input: string): boolean`: true when the trimmed input contains at least one ASCII letter and only the characters `A–Z a–z`, space, `.`, `'` and `-`. Anything else (Urdu or Arabic script, digits, accented letters, emoji, other punctuation) → false.
- `startAttempt`: after the existing checks, a non-empty `name` that fails `isEnglishName` → `validation_failed` with `{ field: 'name', code: 'name_not_english' }`; the same for `fatherName` with `father_name_not_english`. `name_required` / `father_name_required` still win for empty input. Nothing is written when this fails.
- The candidate page checks the same rule before calling `startAttempt` and shows a message in the chosen language that says to type the name in English letters (both fields). The name inputs are `dir="ltr"` and `lang="en"`. A `name_not_english` / `father_name_not_english` from the server shows the same message.

## D11. Void uses up the attempt; redo means a previous started attempt (binding; owner, 2026-12-18)
1. **Every `void` attempt counts as used**, whatever the reason (replaces "Other `void` attempts never count" in step 6). Voiding means "not counted in results", not "the candidate may start again". To let a voided candidate start again, the admin grants an extra attempt (Stage F `grantExtraAttempt`).
2. When the limit is reached, the code depends on the most recent used attempt: a rejected pending one → `pending_rejected`; any other `void` → **`attempt_voided`** (new); otherwise `already_attempted`. All are `failed-precondition`.
3. **`isRedo`** is true only when the candidate already has an attempt that was actually **started** (it has `startedAt`: `in_progress`, `submitted`, `timed_out`, or `void` after starting). A rejected pending attempt never started, so a candidate rejected at approval and later granted an attempt starts with `isRedo: false`.
4. The candidate page shows `attempt_voided` (from startAttempt, or a `void` status with `rejectedPending: false` from getCurrentQuestion) as: the attempt was cancelled by the organiser and does not count; ask the organiser if you may take the quiz again. In en, ur and ro. It no longer offers to start again by itself.

### D11.5 (owner, 2026-12-18): a valid finished attempt wins over a void
When the limit is reached and the candidate has **any** finished (`submitted` / `timed_out`), non-void attempt, startAttempt returns `already_attempted`, whichever attempt was voided and in whatever order. `attempt_voided` / `pending_rejected` (chosen by the most recent used attempt as in D11.2) apply only when the candidate has no such attempt. The candidate page shows the cancelled message only in that case.
