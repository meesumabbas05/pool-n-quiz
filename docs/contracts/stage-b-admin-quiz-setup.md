# Stage B contract — admin accounts and quiz setup (PLAN M2)

## B0. Conventions for every callable function (all stages)
- Firebase Functions v2 `onCall`, region `asia-south1`, exported from `functions/src/index.ts` under the exact names below.
- Errors are `HttpsError(code, message, details)` where `details.code` is always a stable snake_case string (listed per function). Validation failures use code `invalid-argument` with `details: { code: 'validation_failed', errors: [{ field, code }] }` — the same `errors` shape as `validateQuizConfig`.
- Admin functions require a signed-in user: otherwise `unauthenticated` / `details.code: 'unauthenticated'`. Acting on a quiz the caller doesn't own: `permission-denied` / `'not_owner'`. Unknown id: `not-found` / `'quiz_not_found'`.
- Timestamps written to Firestore are Firestore `Timestamp`s; numbers passed into/out of callables are epoch milliseconds.
- Every mutating admin function writes one `auditLog/{autoId}` doc: `{ quizId: string | null, actorUid, action, before: object | null, after: object | null, at: Timestamp }` (FR-44). `action` values are given per function.

## B1. Admin accounts
- Web: `/admin/signup` (name, email, password) and `/admin/signin` (email, password) using Firebase Auth email/password (Decision 6). Signed-out visits to any other `/admin/*` route redirect to `/admin/signin`.
- `ensureAdmin({ name: string }) → { uid }`: creates `admins/{uid}` `{ name, email, role: 'creator', createdAt }` if missing; if present, leaves `createdAt` and updates `name` when a non-empty name is given. Idempotent. Empty name on first call → `validation_failed` with field `name`, code `name_required`. Action `admin_registered` (first call only).

## B2. Quiz documents
`quizzes/{quizId}` holds the `QuizConfig` fields plus: `ownerUid`, `archived: boolean`, `manualState: { state: null, until: null, setAt: null }` on create, `lockedAt: Timestamp | null` (null on create), `createdAt`, `updatedAt`.
`slugs/{slug}` = `{ quizId }` reserves each slug globally.

- `createQuiz({ config: QuizConfig }) → { quizId }`
  - Validates with `validateQuizConfig` (shared). Fails → `validation_failed`.
  - Slug already reserved → `already-exists` / `'slug_taken'`. The slug reservation and quiz creation happen in one transaction.
  - Action `quiz_created` (after = stored config).
- `updateQuiz({ quizId, config: QuizConfig }) → { ok: true }`
  - Owner only. Validates the full new config.
  - `config.slug` differing from the stored slug → `failed-precondition` / `'slug_immutable'` (FR-8: the link never changes).
  - If `lockedAt` is set and `lockedFieldChanges(stored, new)` is non-empty → `failed-precondition` with `details: { code: 'locked_fields', fields: [...] }`; nothing is written. Negative marking can always change (FR-1, FR-36).
  - Updates `updatedAt`. Action `quiz_updated` (before/after = the changed config fields only).
- `duplicateQuiz({ quizId, slug, title? }) → { quizId }`
  - Owner only. New quiz: same config except new `slug` (validated + reserved like create), `title` (given or `"<old title> (copy)"`), `archived: false`, `lockedAt: null`, fresh manual state and timestamps, same owner.
  - Copies all `questions` docs (same ids and contents). Does not copy windows, candidates, phones, attempts, redo requests or import batches.
  - Action `quiz_duplicated` (after = `{ fromQuizId }`).
- `archiveQuiz({ quizId, archived: boolean }) → { ok: true }`
  - Owner only. Sets `archived`. Action `quiz_archived` or `quiz_unarchived`.

## B3. Firestore rules (FR-1, NFR Security)
- No client may write any document. All writes go through functions (Admin SDK).
- A signed-in user may read `quizzes/{quizId}` and every document in its subcollections only when they are that quiz's `ownerUid`.
- A signed-in user may read their own `admins/{uid}` doc (and its subcollections) only.
- `slugs`, `auditLog` and everything else: no client reads.
- Unauthenticated clients can read nothing.

## B4. Admin web screens
- `/admin` — list of the caller's quizzes (title, slug, archived badge, locked badge), with Create, Edit, Duplicate, Archive/Unarchive.
- `/admin/quizzes/new` and `/admin/quizzes/:quizId/edit` — the setup flow from requirements "Admin: creating a quiz" steps 1, 2, 3 and 5 (step 4 upload is Stage C, step 6 open/link is Stage D): basics, languages, categories with a live "sum vs total" indicator that blocks Save while they differ, rules and scoring (newNameOnSamePhone, autoNamesPerPhone, defaultCountryCode, marks, negative marking switch + penalty, shuffleOptions, autoSubmitAfterSwitches, tab warning text per enabled language).
- Field errors from the server's `validation_failed` are shown next to the matching fields. Locked fields are shown read-only once `lockedAt` is set, with a note why.
- Defaults for a new quiz: durationSec 1200, marks 1, negative marking off with penalty 0.25, newNameOnSamePhone `auto`, autoNamesPerPhone 3, defaultCountryCode `92`, shuffleOptions true, autoSubmitAfterSwitches 0, languages `['ur']`.
