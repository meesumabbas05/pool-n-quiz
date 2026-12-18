# Stage B acceptance test cases (hidden from the builder)

Run against the emulators (auth, firestore, functions) with the app repo's built functions. Call callables over HTTP: `POST http://127.0.0.1:5001/demo-quiz/asia-south1/<name>` body `{ "data": {...} }`, header `Authorization: Bearer <idToken>` from the Auth emulator REST signUp. Error responses: `{ error: { status, message, details } }`.

Fixtures: users U1 and U2 (signed up via Auth emulator), a valid config C (as Stage A base, slug unique per test).

## B1 ensureAdmin
- B1.1 No token → status UNAUTHENTICATED, details.code `unauthenticated`.
- B1.2 U1 first call with name 'Ali' → `{ uid }`; `admins/{U1}` has name, email, role 'creator', createdAt; one auditLog with action `admin_registered`.
- B1.3 Second call with name 'Ali K' → name updated, createdAt unchanged, no second `admin_registered` entry.
- B1.4 First call with name '' → INVALID_ARGUMENT, details.code `validation_failed`, errors contain {field 'name', code 'name_required'}.

## B2 createQuiz
- B2.1 U1 creates C → quizId; doc has config fields, ownerUid U1, archived false, lockedAt null, manualState all null, createdAt/updatedAt timestamps; `slugs/{slug}.quizId` = quizId; auditLog `quiz_created` with actorUid U1 and quizId.
- B2.2 Invalid config (counts don't sum; empty title) → INVALID_ARGUMENT, `validation_failed`, errors include both `categories_sum_mismatch` and `title_required`; no quiz or slug doc created.
- B2.3 Same slug again (by U1 or U2) → ALREADY_EXISTS, `slug_taken`.
- B2.4 Concurrency: 5 parallel createQuiz with the same new slug → exactly one succeeds, others `slug_taken`; exactly one quiz doc with that slug.
- B2.5 No token → `unauthenticated`.

## B2 updateQuiz
- B2.6 Owner changes title and durationSec → ok; stored; updatedAt advanced; auditLog `quiz_updated` whose before/after include changed fields.
- B2.7 U2 updates U1's quiz → PERMISSION_DENIED `not_owner`. Unknown quizId → NOT_FOUND `quiz_not_found`.
- B2.8 Changing slug → FAILED_PRECONDITION `slug_immutable`.
- B2.9 Lock: set `lockedAt` directly via Admin SDK/emulator; changing durationSec → FAILED_PRECONDITION `locked_fields` with fields ['durationSec'], doc unchanged. Changing categories + marks → fields contain both.
- B2.10 Locked quiz: changing negativeMarking enabled and penalty → ok and stored. Changing title → ok.
- B2.11 Invalid config on update → `validation_failed`.

## B2 duplicateQuiz
- B2.12 Seed 3 questions + 1 window + 1 attempt under U1's quiz (Admin SDK). Duplicate with new slug → new quizId; same config except slug, title "<title> (copy)", archived false, lockedAt null; 3 questions with same ids/content; 0 windows, 0 attempts.
- B2.13 With explicit title → that title.
- B2.14 Duplicate of a locked quiz → new quiz unlocked.
- B2.15 Duplicate with a taken slug → `slug_taken`. By non-owner → `not_owner`.
- B2.16 auditLog `quiz_duplicated` with after.fromQuizId.

## B2 archiveQuiz
- B2.17 archive true → archived true, action `quiz_archived`; false → `quiz_unarchived`. Non-owner → `not_owner`.

## B3 rules (via rules-unit-testing or emulator client SDK with real tokens)
- B3.1 U1 can read own quiz doc and its `questions/q1`, `attempts/a1`, `windows/w1`.
- B3.2 U2 cannot read U1's quiz or any of its subcollection docs.
- B3.3 Unauthenticated cannot read any quiz or subcollection.
- B3.4 U1 cannot write (create/update/delete) own quiz doc or any subcollection doc.
- B3.5 U1 can read `admins/U1`, not `admins/U2`; cannot write `admins/U1`.
- B3.6 Nobody can read `slugs/x` or `auditLog/x`.
- B3.7 List query `quizzes where ownerUid == U1` as U1 succeeds; unfiltered list of `quizzes` as U1 is denied.

## B4 UI smoke (run by the orchestrator in the browser, not automated)
- B4.1 Sign up, land on /admin, empty list.
- B4.2 Create quiz: Save disabled while category sum ≠ total; server field errors shown inline.
- B4.3 Quiz appears in list; edit, duplicate, archive work.
- B4.4 Signed-out /admin → /admin/signin.
