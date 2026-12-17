# Stage E contract — candidate screens (PLAN M6; FR-5, FR-7, FR-13, FR-26 – FR-33, NFR Mobile first, NFR Patchy internet)

The candidate app lives at `/q/:slug`, uses only the Stage D callables, and never loads admin code.

## E1. Bundle budget
- `pnpm --filter @quiz/web build` produces the candidate entry such that everything the browser downloads on first load of `/q/:slug` (HTML, JS, CSS, excluding the Urdu web font) must total **≤ 300 KB raw** and **≤ 120 KB gzipped**.
- A script `pnpm --filter @quiz/web check:budget` builds (if needed), computes the first-load asset set for `/q/:slug` from the Vite manifest, prints the sizes and exits non-zero over budget. It runs as part of root `pnpm test`.
- The Urdu font (Noto Nastaliq Urdu) is self-hosted, subset to Urdu + Arabic + basic Latin, `font-display: swap`, and only requested when Urdu is the chosen language (or the language picker is shown).
- Firebase: only `firebase/app`, `firebase/functions` and (when enabled) `firebase/app-check` on the candidate page. No Firestore, no Auth.

## E2. Screens and flow
1. Loading → `getQuizPublic`. Unknown slug → "not found" screen. Closed → closed screen (title + "This quiz is not open right now" in all enabled languages).
2. Language picker when the quiz has more than one language (FR-5); otherwise skipped.
3. Identity form (FR-13): name, father's name, phone (required); backup phone, email (optional). Server `validation_failed` errors shown next to each field in the chosen language.
4. Pending screen for `status: 'pending'`, with a "check again" button that calls `startAttempt` with the stored token.
5. Question screen (FR-28): one question, its options as large tap targets, a Next button (enabled with or without a selection — a candidate may skip), no Back. Countdown from `deadlineAt` corrected by `serverNow − Date.now()` at the last response. Progress "n / total". On `last_answered` — or when `startAttempt`/`getCurrentQuestion` returns `question: null` with `questionIndex === questionCount` (every question answered, e.g. after a reload) — → a Submit screen with a Submit button; when the countdown hits zero the app calls `submitAttempt` itself.
6. Done screen: only "Submitted" (FR-33) — no score, no answers.
7. Error screens for `quiz_closed`, `already_attempted`, `attempt_in_progress_elsewhere` (tell the candidate to ask the quiz admin), `pending_approval`, `pending_rejected` (the quiz admin did not approve this attempt; ask the admin), `bank_too_small`, `rate_limited` (on `startAttempt`: show "Busy, retrying…" and retry automatically after a random 3–8 s delay, up to 5 times, then a Retry button — many candidates at one venue start together), `deadline_passed`/`attempt_finished` (go to done screen).

## E3. Resume (FR-18, FR-26, Decision 1)
- After `startAttempt` succeeds the app stores `{ attemptId, attemptToken }` in `localStorage` under the key `quiz-attempt:{slug}`, and the chosen language under `quiz-lang:{slug}`.
- On load, if a stored attempt exists the app calls `getCurrentQuestion`; `in_progress` → straight to the question screen at the server's index; finished → done screen; `pending`/`approved` → calls `startAttempt` with the token (identity fields can be empty strings in that case and the server resolves by token first). `bad_token` → clear storage, start normally.

## E4. Patchy internet (NFR)
- A failed `saveAnswer` (network error, `unavailable`, `deadline-exceeded`, `internal`) is retried automatically with backoff (0.5 s, 1 s, 2 s, then every 3 s) until it succeeds, the deadline passes, or a non-retryable error comes back. During retries a "Reconnecting…" banner shows in the chosen language and the Next button is disabled; the selection is kept. Retries send the same `questionIndex` and `selectedIndex`, relying on the server's idempotent retry rule.

## E5. Tab tracking (FR-31, FR-32)
- Leaving = `visibilitychange` to hidden or window `blur`; returning = visible again or `focus`. One leave/return pair = one event (no double counting when both fire).
- On return: show a warning in the chosen language (the quiz's `tabWarningText[lang]` if set, else a built-in default) and send `logTabEvent` with the leave/return epoch ms. If the send fails it is queued and retried; events are sent in order.
- `autoSubmitted: true` → done screen.

## E6. Languages and layout (FR-7)
- All candidate UI labels exist in `ur`, `en`, `ro` (one dictionary file per language under `apps/web/src/candidate/i18n/`, same keys in each; a unit test asserts identical key sets).
- Urdu: `dir="rtl"` on the root, Noto Nastaliq Urdu, line-height large enough for Nastaliq (≥ 2). English/Roman: `dir="ltr"`.
- Mobile first: usable at 320 px width, tap targets ≥ 44 px, no horizontal scroll.
