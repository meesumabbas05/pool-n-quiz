# Quiz app — development plan

Source: [docs/requirements.md](docs/requirements.md) (FR-1 … FR-46). Interface contracts per stage live in [docs/contracts/](docs/contracts/).
Each **commit** line below is one checkpoint: it builds, its tests pass, and it runs in the Firebase emulators. We commit locally as we go and push once at the end.

## Stack and repo layout

| Piece | Choice | Why |
|---|---|---|
| Repo | pnpm workspace, TypeScript everywhere | One repo, easy to clone (NFR "Clonable") |
| `packages/shared` | Pure TS: types, normalisation, scoring, CSV mapping/validation, window logic | Same code on server and client; heavily unit-tested (Vitest) |
| `functions/` | Cloud Functions 2nd gen, Node 22, callable functions | All candidate actions go through here (NFR Security) |
| `apps/web` | Vite + Preact (+ preact/compat), two lazy route groups: `/q/:slug` (candidate) and `/admin` | Candidate bundle must stay < 300 KB; Preact keeps it ~10× smaller than React |
| Admin UI libs | Loaded only in `/admin` chunk: `papaparse`, `xlsx` (SheetJS), `qrcode` | Never reach the candidate bundle |
| Local dev | Firebase Emulator Suite (Auth, Firestore, Functions, Hosting) | Rules + functions tested without a live project |
| Web build flavours | `pnpm build` = emulator bundle (`vite build --mode emulator`, demo config, for hosting emulator/E2E/k6/size checks); `pnpm build:prod` = production bundle (needs `VITE_FIREBASE_*`, no emulator code; hosting predeploy runs it) | A deploy can never ship an emulator bundle; see `.env.example` |
| Load test | k6 script against emulators / a staging project | 1,000-concurrent target |

## Phase 1 — before 12 Rajab

### M0. Scaffolding
- **commit** `chore: scaffold pnpm workspace (shared, functions, web)` — tsconfig, eslint/prettier, Vitest, `.env.example`, `firebase.json`, `.firebaserc` placeholder.
- **commit** `chore: emulator setup and deny-all firestore rules` — rules start closed; rules test harness (`@firebase/rules-unit-testing`).

### M1. Shared domain core (pure, unit-tested)
- **commit** `feat(shared): types for quiz, question, candidate, attempt` — mirror the data model exactly.
- **commit** `feat(shared): identity normalisation and candidate key` — FR-14/15: Pakistani phone folding (0300…, +92…, 92…, per-quiz default code), name normalisation, `candidateKey = sha256(phone|name|father)`.
- **commit** `feat(shared): scoring, tie-break and ranking` — FR-34–37, latest-finished-attempt rule (FR-22), disqualification exclusion.
- **commit** `feat(shared): open-state resolver for windows + manual override` — FR-8–11: returns `{open, windowId}` for a time; manual override wins until the next window starts.

### M2. Admin auth and quiz setup
- **commit** `feat(web): admin sign-up/sign-in and admins/{uid}` — Firebase Auth email/password (+ Google optional).
- **commit** `feat: quiz create/edit/duplicate/archive` — FR-1, FR-2, FR-5: categories with counts that must sum to `questionsPerAttempt` (blocks save), languages, rules, display settings; `lockedAt` freezes scoring/count fields except negative marking.
- **commit** `feat(rules): owner-only access to quizzes and subcollections` — creators read/write only their own; candidates read nothing.

### M3. Question bank and CSV import
- **commit** `feat(shared): CSV/XLSX column auto-mapping and validation` — default headers, synonym list (Question/Q/Sawal…), language detection, every validation rule, invisible-char cleanup. Unit tests with real Urdu fixtures.
- **commit** `feat(web): import wizard (upload → match columns → match values → preview → validate)` — problem rows downloadable as CSV; `importBatches` doc written; re-import by `question_id` updates/skips.
- **commit** `feat(web): manual question add/edit/deactivate + bank-size panel` — FR-4, FR-3 warning (bank < count × max attempts per phone).

### M4. Link, QR and windows
- **commit** `feat: fixed link /q/{slug}, QR code, windows and manual open/close` — FR-8–10, "close after N hours".
- **commit** `feat(functions): getQuizPublic` — returns only title, languages, open state, labels. No questions.

### M5. Candidate flow (server side)
- **commit** `feat(functions): startAttempt` — FR-13–18, FR-23–27 in one transaction: normalise identity, resolve open window, resume running attempt, apply names-per-phone rule (auto / pending), check extra attempts granted, pick questions per category excluding the phone's seen set (fallback least-seen + `bank_reused` flag), shuffle questions/options, set `deadlineAt`, set `lockedAt` on first attempt. Returns an attempt token + first question only.
- **commit** `feat(functions): saveAnswer, getQuestion, submitAttempt, logTabEvent` — FR-27–33: token-checked, deadline + 10 s grace, stores only `selectedIndex`, advances `currentIndex`, never returns correctness; auto-submit after N switches; scheduled `expireAttempts` marks `timed_out`.
- **commit** `feat(functions): App Check + per-IP rate limiting` — NFR Abuse.

### M6. Candidate UI (Preact, mobile-first)
- **commit** `feat(web): candidate entry, language pick, identity form` — FR-5, FR-7 (RTL + Noto Nastaliq Urdu, subset/self-hosted), all labels in ur/en/ro.
- **commit** `feat(web): one-question-per-screen flow with server timer` — no Back, retry-with-"reconnecting" on failed save, resume on refresh, "submitted" screen.
- **commit** `feat(web): tab-switch tracking and warnings` — visibility/focus events, batched to `logTabEvent`.
- **commit** `perf(web): candidate bundle budget check` — CI script fails if `/q` first load > 300 KB.

### M7. Results and admin control
- **commit** `feat(functions): gradeQuiz` — FR-34/36: admin-triggered grading fills `result` + counts; re-run when answers/penalty change. Score computed at read time.
- **commit** `feat(web): results view with filters, shortlist, same-phone grouping` — FR-38–40, FR-42 attempt detail.
- **commit** `feat: disqualify/undo, grant extra attempts, approve pending names` — FR-41, FR-17 pending queue, phase-1 replacement for redo form.
- **commit** `feat: export results and shortlist to CSV/XLSX` — FR-43.
- **commit** `feat(functions): write auditLog entries for admin actions` — FR-44 data only (screens are phase 2).

### M8. Hardening for go-live
- **commit** `test: rules tests + end-to-end attempt test on emulators`.
- **commit** `test: k6 load script for 1,000 concurrent attempts` — verify < 1 s answer save; tune function min instances / concurrency.
- **commit** `chore: scheduled daily Firestore export` — NFR Backups.
- **commit** `docs: deploy runbook for the 12 Rajab event`.
- **push** + deploy to a staging project, dry run with ~20 real phones, then production.

## Phase 2 — before the main online round
- Redo request form + approval queue (FR-19–21)
- Audit log screens, mapping presets, images in questions (uploaded image set + `image` column)
- Certificates: template upload, X/Y field placement with shrink-to-fit, PDF generation, email or ZIP (FR-45/46)

## Phase 3 — later
- Setup guide, env-var only configuration, seed script, clean-up for other organisations to clone.

## Decisions (confirmed by the owner, 2026-12-17)
These override the requirements doc where they differ.
1. **Resume is token-only (overrides FR-18).** `startAttempt` returns a secret attempt token that the candidate page keeps in `localStorage`. Only a request carrying that token can resume or continue the attempt. Re-entering the same phone + names without the token while an attempt is `in_progress` is refused with code `attempt_in_progress_elsewhere`; the candidate asks an admin, who can void the attempt and grant one more.
2. **No-repeat tracking uses counts.** `phones/{phoneNorm}.seenCounts: map questionId → times served` replaces `seenQuestionIds[]`, so "reuse the least-seen questions" (FR-24) is exact.
3. **Grading is an admin-triggered Cloud Function** (`gradeQuiz`), run when results are opened or recalculated. It fills each answer's `result` and the attempt's counts. Score is computed at read time.
4. **Marks per question are per quiz** (`marksPerQuestion`), not per question.
5. **A pending attempt (name past the per-phone limit, FR-17) gets no questions and no timer** until the creator approves it; then it starts fresh.
6. **Admin sign-in is email/password only** in phase 1.
7. **Answers are final.** Once the candidate presses Next, that answer can't change; a save for any question other than the current one is rejected.
8. **No git remote yet.** Commit locally; ask the owner before creating a GitHub repo or pushing.
9. **Names and details are typed in English only** (owner, 2026-12-18). No Urdu-script folding is added to name matching; R-A15 is closed.
10. **Co-admins per quiz** (owner, 2026-12-18; contract [stage-h-co-admins.md](docs/contracts/stage-h-co-admins.md)). The creator can add other admins to a quiz by email, as an addition and never instead of themselves, and can remove them. Only the creator manages co-admins. Co-admins can do everything except archive and managing admins. An invite creates the account and Firebase emails a set-your-password link; public sign-up is then turned off.
11. **Date of birth, age limits, submission ID** (owner, 2026-12-20; contract [stage-i-dob-age-submission-id.md](docs/contracts/stage-i-dob-age-submission-id.md)). Every candidate enters a DoB (required, recorded, not part of identity). A quiz can set a min and max age measured on a chosen date. Candidates outside the range still take the quiz; their results are flagged and filterable. Each attempt gets a short submission ID shown on the finish page and searchable by admins.

## Design notes and gaps found in the doc
1. **Timeline.** 12 Rajab 1448 falls around 21–22 Dec 2026, i.e. days away. If that's the real deadline, phase 1 must be cut further; suggested must-haves: M0–M6, gradeQuiz, a basic results table, export. Filters, same-phone view, audit log and load testing next.
2. **Resume / session security.** Resolved: token-only resume (Decision 1).
3. **`phones.seenQuestionIds` (FR-24).** Resolved: `seenCounts` map (Decision 2).
4. **Grading location (FR-34).** "On the creator's side" is implemented as an admin-triggered Cloud Function, so the browser doesn't have to download thousands of attempts.
5. **Hot documents at 1,000 users.** Avoid quiz-level counters written per answer; cache the quiz doc and question bank in function memory per instance.
6. **Rate limiting.** Firebase has no built-in per-IP limiter; plan is a small Firestore-backed token bucket keyed by IP hash plus App Check enforcement.
7. **Unspecified items** resolved in Decisions 4, 5 and 7.
