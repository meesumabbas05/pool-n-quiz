# Stage G contract — hardening for go-live (PLAN M8; NFR Load, Backups, Privacy)

Conventions from earlier stages apply. Nothing here deploys anything; everything runs on the emulators or is a script/document for the owner to run.

## G1. Rules coverage (packages/rules-tests)
- A matrix test over every collection and subcollection in the data model (quizzes, questions, windows, attempts, candidates, phones, imports, rateLimits, auditLog, admins and any other path the app writes): for each, (a) signed-out, (b) a signed-in non-owner, (c) the owner — read and write expectations stated explicitly. Candidates never read or write Firestore directly; all writes the app makes from the browser are listed and allowed only for the owner with the shapes the rules check.
- A test that fails if `firestore.rules` gains a path not in the matrix (parse the `match` paths).

## G2. End-to-end on emulators (`functions/test/e2e/`, run by `pnpm test:e2e`, included in root `pnpm test`)
One test drives a full quiz through the callables only: sign up an admin, create a quiz (2 languages, 2 categories), import questions with `importQuestions`, open it with `setManualState`, run **20 candidates in parallel** (each: getQuizPublic → startAttempt → getCurrentQuestion → saveAnswer for every question → submitAttempt; two of them on the same phone with different names; one times out), then `gradeQuiz`, read the attempts as the owner, `buildResultRows`, `resultsCsv`, and assert ranks, counts and that no candidate response ever contained `correctIndex`/scores.

## G3. Load test (`load/`)
- `load/k6/attempt.js`: k6 script. Each VU = one candidate: getQuizPublic, startAttempt (unique identity per VU), then answers each question in turn using the question returned by startAttempt and each saveAnswer (no extra getCurrentQuestion calls), with a think time (env `THINK_MS`, default 3000 ± 50 %), then submitAttempt. Env: `BASE_URL` (functions base, e.g. `http://127.0.0.1:5001/demo-quiz/asia-south1`), `SLUG`, `VUS` (default 1000), `RAMP_SEC` (default 60).
- Thresholds: `saveAnswer` p95 < 1000 ms; failed requests < 1 %; every attempt ends `submitted`.
- `load/seed.mjs`: seeds a load-test quiz on the emulators (or a staging project when given `--project` and credentials via ADC) and prints the slug. Uses only the Admin SDK and the existing callables.
- Venue realism: all VUs share one IP by default; document how to raise `START_RATE_LIMIT_PER_MIN` for the test and why (R-D-L5).
- `load/README.md`: how to run a smoke (50 VUs) on the emulators and the full run against staging, what the thresholds mean, how to read results, and the expected Firestore cost of a 1000-candidate run.
- Functions tuning knobs: candidate callables read `CANDIDATE_MIN_INSTANCES` (default 0), `CANDIDATE_MAX_INSTANCES` (default 100) and `CANDIDATE_CONCURRENCY` (default 80) from env via `setGlobalOptions`/per-function options; documented in `.env.example`.

## G4. Daily backup (NFR Backups)
- Scheduled function `dailyFirestoreExport` (region asia-south1, schedule `every day 02:00`, time zone `Asia/Karachi`) that calls the Firestore Admin API `exportDocuments` for the whole database to `gs://${BACKUP_BUCKET}/firestore/${YYYY-MM-DD}`. If `BACKUP_BUCKET` is unset it logs a warning and does nothing. The export logic is a plain exported function `runFirestoreExport(client, projectId, bucket, now)` with unit tests against a fake client.
- The runbook says which IAM roles the function's service account needs and how to restore.

## G5. Runbook (`docs/runbook.md`)
For the owner, step by step: create the Firebase project (Blaze plan, asia-south1), enable Auth email/password, set env vars (web `VITE_FIREBASE_*`, functions rate limits, shards, tuning knobs, backup bucket), deploy (`pnpm build:prod`, rules, indexes incl. TTL, functions, hosting), create the first admin, App Check (optional), staging dry run with ~20 real phones (checklist), event-day checklist (before / during / after: open the link, watch the pending queue, void stuck attempts, grade, export), venue Wi-Fi notes (one IP: raise the start limit), restore from backup, rollback to the previous hosting release, and the known low issues the owner accepted.
