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

## G6. Exact names for G3 and G4 (binding; acceptance tests use them)

**Backup module.** `functions/src/backup.ts` exports:
```ts
export interface ExportClient {
  exportDocuments(req: { name: string; outputUriPrefix: string; collectionIds: string[] }): Promise<unknown>
}
export function runFirestoreExport(
  client: ExportClient, projectId: string, bucket: string | undefined, now: Date,
): Promise<{ status: 'skipped' } | { status: 'started'; outputUriPrefix: string }>
```
- `bucket` undefined, empty or only spaces → `{status:'skipped'}`, the client is never called.
- A bucket given as `gs://name` or `gs://name/` is used as `name`. Any other bucket that is not a valid Cloud Storage bucket name (lower-case letters, digits, `-`, `_`, `.`; 3–63 characters; starts and ends with a letter or digit) → throws, the client is never called.
- Otherwise exactly one call with `name: 'projects/<projectId>/databases/(default)'`, `collectionIds: []` (everything) and `outputUriPrefix: 'gs://<bucket>/firestore/<YYYY-MM-DD>'`, where the date is `now` in the **Asia/Karachi** time zone (UTC+5, no DST). Returns `{status:'started', outputUriPrefix}`. An error from the client propagates (the scheduled function logs it and fails, so Cloud Scheduler shows the failure).
- The scheduled function `dailyFirestoreExport` is exported from `functions/src/index.ts` and calls `runFirestoreExport` with the real `FirestoreAdminClient`.

**Load seed.** `node load/seed.mjs`, with `FIRESTORE_EMULATOR_HOST` and `FIREBASE_AUTH_EMULATOR_HOST` set (project `demo-quiz`), creates an admin, a quiz with at least 20 questions per candidate, imports the questions and opens the quiz, using the Admin SDK and the callables. Its **last line on stdout** is JSON `{"slug": "...", "quizId": "..."}`. Options by env: `QUESTIONS_PER_CANDIDATE` (default 20), `DURATION_MIN` (default 30).

**k6 script.** `k6 run load/k6/attempt.js` with env `BASE_URL`, `SLUG`, `VUS`, `RAMP_SEC`, `THINK_MS`. Each VU runs exactly one candidate (one iteration) from getQuizPublic to submitAttempt. Thresholds are declared in the script's `options.thresholds` and make k6 exit non-zero when missed: `http_req_failed` rate < 0.01, a `save_answer_duration` Trend p(95) < 1000, and a `attempts_submitted` Rate (1 per VU that reached `submitted`, 0 otherwise) > 0.99. Callables are called over HTTP as `POST ${BASE_URL}/<name>` with body `{"data": {...}}`.

## G7. Review amendments (binding)
1. **No warm-up.** `load/k6/attempt.js` runs exactly one candidate per VU and no others: no attempt-creating `setup()`. The G2 e2e test has no warm-up start either.
2. **startAttempt does no query and no quiz-doc access inside its transaction** (Stage D step 6–7 amended). The attempts for the candidate key are found by a query **before** the transaction; inside it, the transaction re-reads `candidates/{key}` and, if its existence or update time changed since the pre-read, retries the whole step (at most 5 rounds, then `failed-precondition`/`busy`, a code the candidate page treats like `rate_limited`: jittered retry). The attempts found are read inside the transaction with `getAll`. `lockedAt` is set **after** the transaction commits a started attempt, by a conditional update (only if still null, guarded by the read's update time); a failure there is logged and ignored, and the next start tries again. A gap of milliseconds in which an `updateQuiz` could still change locked fields is accepted.
3. **Cold-burst guarantee:** on a freshly started emulator, 30 distinct candidates calling `startAttempt` at the same moment all get `started` (no errors), and `lockedAt` is set afterwards.
4. **Backup bucket:** a trailing `/` is accepted only after a `gs://` prefix; `name/` is invalid and throws.
5. **k6 identities** are unique for at least 100,000 VUs (phone digits from the VU id and run nonce, not `vu % 1000`).
6. **Runbook:** backup IAM follows Google's scheduled-export guide (`roles/datastore.importExportAdmin` on the functions service account, `roles/storage.admin` on the bucket for the Firestore service agent as documented); hosting rollback uses `firebase hosting:clone <site-id>@<version-id> <site-id>:live` (and the console); a line says never to put secrets in `functions/.env*` (use Secret Manager); `.gitignore` keeps `functions/.env.example` trackable; the cold-start text no longer blames unlocked quizzes.
7. **Every attempt-creating start changes `candidates/{key}`** (review R-G3). Firestore keeps the old update time when a write changes nothing, so the stale check in 2 only works if both create paths (pending and started) write a value that always changes, e.g. `startSeq: FieldValue.increment(1)`. The update-time comparison uses `Timestamp.isEqual`, not milliseconds. Guarantee: when N identical `startAttempt` calls race for a candidate whose doc already exists (e.g. after a void), exactly one returns `started` and the rest `attempt_in_progress_elsewhere`; never two `in_progress` attempts for one key.
