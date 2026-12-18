# Stage H contract: co-admins per quiz (owner decisions, 2026-12-18)

Conventions from earlier stages apply: callables in `asia-south1`; errors are `HttpsError` with `details.code`; validation errors are `invalid-argument` / `validation_failed` with `details.errors: [{field, code}]`; every change writes an `auditLog` entry in the same transaction. This stage changes rules from B3 and access checks from B2–F; where it conflicts with earlier contracts, this one wins.

## Owner decisions
1. The quiz's creator (`ownerUid`) can add other admins to that quiz by email. They are **co-admins**: an addition, never a replacement. Only the creator can add or remove co-admins. Co-admins cannot remove the creator or each other.
2. A co-admin can do everything the creator can on that quiz **except**: archive or unarchive it, and add or remove co-admins.
3. Adding an email that has no account creates the account on the server (no password). The person gets a Firebase "set your password" email, so only the owner of that inbox can get in. Public admin sign-up is then switched off in the Firebase console; the app keeps working with it off.

## H1. Data
- `quizzes/{quizId}` gains `adminUids: string[]` (co-admin uids; never contains `ownerUid`; at most **20** entries; no duplicates) and `coAdmins: { [uid]: { email: string, addedAt: Timestamp, addedBy: string } }`.
  - A quiz without these fields (all existing quizzes) means no co-admins.
  - New quizzes are created with `adminUids: []` and `coAdmins: {}`.
- `createQuiz`, `updateQuiz` and `duplicateQuiz` ignore any `adminUids`, `coAdmins` or `ownerUid` in the client's config: these fields are changed only by H2.
- `duplicateQuiz` gives the copy the caller as `ownerUid` and **no** co-admins, whoever the caller is on the original.
- `createQuiz` also stores `ownerEmail` (the caller's token email, `''` if none). This is display-only and never used for access.

## H2. Callables
**`addQuizAdmin({ quizId, email }) → { uid, email, created: boolean, verified: boolean }`**
- Signed-in only (`unauthenticated`). `quizId` invalid or missing → `not-found` / `quiz_not_found`.
- Only the quiz's owner may call it:
  - A co-admin gets `permission-denied` / `owner_only`.
  - Anyone else gets `permission-denied` / `not_owner`.
- `email` is trimmed and lower-cased. It must look like an email (one `@`, a non-empty local part, a domain with a dot, no spaces, at most 254 characters). Otherwise `validation_failed` with `{field:'email', code:'email_invalid'}`.
- The owner's own email or uid → `validation_failed` `{field:'email', code:'already_owner'}`.
- Already a co-admin → `validation_failed` `{field:'email', code:'already_admin'}`.
- 20 co-admins already → `failed-precondition` / `too_many_admins`.
- **Account lookup.** Look up the Auth user by email. If there is none, create one with that email, `emailVerified: false` and no password, then `created: true`. Otherwise `created: false`. `verified` is the account's `emailVerified` (always `false` when `created`).
  - Ensure `admins/{uid}` exists: if missing, create it with `{ name: <email>, email, role: 'creator', createdAt }`.
- Adds the uid to `adminUids` and `coAdmins[uid] = { email, addedAt, addedBy: callerUid }` in one transaction, with audit action `quiz_admin_added` and `after: { uid, email }`.
- Archived quizzes may still have co-admins added.

**`removeQuizAdmin({ quizId, uid }) → { ok: true }`**
- Same auth checks as add: owner only, with `owner_only` for a co-admin and `not_owner` for anyone else.
- `uid` that is not a current co-admin → `not-found` / `admin_not_found`.
- Removes the uid from `adminUids` and deletes `coAdmins[uid]`, with audit action `quiz_admin_removed` and `before: { uid, email }`.
- It never deletes the Auth account or `admins/{uid}`. Access ends at once: the next call or read by that user is refused.

**Every other quiz-scoped admin callable** (`updateQuiz`, `duplicateQuiz`, `gradeQuiz`, every questions, import, windows, control, results, attempt-admin and export callable: every callable that today refuses with `not_owner`):
- It accepts the owner **or** a co-admin.
- Anyone else still gets `permission-denied` / `not_owner`, exactly as before.
- `archiveQuiz` stays **owner only**: a co-admin gets `permission-denied` / `owner_only`.
- The audit `actorUid` is the actual caller (the co-admin when a co-admin acts).
- Candidate callables are unchanged.

## H3. Firestore rules
- A signed-in user may read `quizzes/{quizId}` and every document under it when `request.auth.uid == ownerUid` **or** `request.auth.uid in adminUids`. A quiz with no `adminUids` field works like an empty list, with no rules error.
- Everything else from B3 and G1 is unchanged. No client writes anything anywhere. A removed co-admin is refused on their next read.
- The G1 rules matrix gains the co-admin column: a co-admin can read everything a creator can under that quiz, and nothing of other quizzes. A removed co-admin can read nothing.
- Firestore indexes: add whatever the H4 list queries need.

## H4. Admin web
- **Quiz list (`/admin`).** It shows quizzes the user created **and** quizzes they are a co-admin of. These are two queries, `ownerUid == uid` and `adminUids array-contains uid`, merged without duplicates.
  - Co-admin quizzes carry a "Shared with you" badge (with the owner's email when `ownerEmail` is set).
  - Archive/Unarchive is not shown on them. Duplicate is shown.
- **Quiz admins card** on the quiz's settings or edit page, visible to the owner and co-admins:
  - It lists the creator ("Creator", with their email if known) and each co-admin's email.
  - **Owner only:** an email box with an "Add admin" button, and a "Remove" button per co-admin. Remove asks for confirmation: "<email> will lose access to this quiz at once."
  - A co-admin sees the list read-only, with the note "Only the creator can add or remove admins."
  - **After adding:**
    - When `created` is true, the client calls Firebase `sendPasswordResetEmail(auth, email)` and shows: "<email> was added. We emailed them a link to set their password; they then sign in at <site>/admin."
    - When `created` is false, it shows: "<email> was added. They can sign in at <site>/admin with their existing password."
    - If sending the email fails, it says so and offers "Send the link again".
  - Server error codes map to plain messages (email_invalid, already_owner, already_admin, too_many_admins, owner_only).
- **Sign-in page:**
  - It gains a "Forgot or never set your password?" link that calls `sendPasswordResetEmail` for the typed email. It always shows the same message, "If an account exists for that email, we sent a link", so it never reveals whether an account exists.
  - The sign-up form, when Firebase refuses because sign-up is disabled (`auth/admin-restricted-operation` or `auth/operation-not-allowed`), says: "New admin accounts are by invitation only. Ask a quiz creator to add your email."
  - If a signed-in user has no `admins/{uid}` doc and no name, the existing first-sign-in flow still works.
- **Hidden actions:** archive controls are not shown to co-admins. Everything else they can do looks the same as for the owner.

## H5. Docs
- `docs/runbook.md`:
  - how to add and remove co-admins;
  - that public sign-up should be turned off after the first admin exists (Firebase console → Authentication → Settings → User actions → untick "Enable create (sign-up)");
  - that the password-reset email template can be edited in the console (Authentication → Templates), and its sender name set to "Bahar-e-Danish".
- `docs/requirements.md` is left as it is; PLAN.md gains Decision 10 (co-admins) summarising the owner decisions above.

## H6. Verified email required for co-admin access (review H-1, 2026-12-18)
Firebase does not verify emails at sign-up, so an account that already exists for an email may belong to someone who registered it before the real inbox owner did. This section closes that gap.
- **The co-admin branch of every access check needs a verified email.** A uid in `adminUids` counts only when the caller's ID token has `email_verified == true`:
  - in the rules: `uid in quiz.get('adminUids', []) && request.auth.token.email_verified == true`;
  - in the callable access helpers, from `request.auth.token.email_verified`.

  An unverified co-admin is treated like a stranger (`not_owner`, reads denied), except that the H4 admins card may show them as "waiting for the person to set their password".
- **The owner branch does not need a verified email.**
- **Completing the Firebase set-password (password reset) link proves inbox ownership.** It marks the email verified and revokes the account's earlier sessions, so a squatter's old token still carries `email_verified: false`.
- **`addQuizAdmin` return value.** It returns `verified`. When `created` is true **or** `verified` is false, the client sends `sendPasswordResetEmail` and shows the "We emailed them a link to set their password…" message. The "existing password" message is used only when `verified` is true.
- **Racing adds of a new email.** When two adds race and `createUser` fails with `auth/email-already-exists`, the function looks the user up again instead of failing. If the add is then refused inside the transaction, an account this call created is deleted.
- **Admins card status.** Co-admins whose account is not yet verified are shown with "Waiting for them to set their password" and a "Send the link again" button (owner only). The client may learn this status from `coAdmins[uid].verified`. That field is written by `addQuizAdmin` and refreshed by `ensureAdmin`, which on each sign-in sets `verified: true` in every quiz where the caller is a co-admin and their token is verified. The field is display-only: access still comes only from the token.

## H7. The invited email, not just any verified email (re-review H-A, 2026-12-18)
Section H6 alone can be bypassed. A squatter who holds the unverified account can change its email to an inbox they own and verify that. H7 closes this.
- **Take the account back on invite.** When `addQuizAdmin` finds an **existing account with `emailVerified: false`**, it first sets a new random password (at least 32 random bytes) on it and revokes its refresh tokens (`revokeRefreshTokens`). Only then does it add the uid. The result is unchanged: `created: false, verified: false`, and the client sends the set-password link. The squatter is locked out, and only the inbox owner can get back in.
- **Effect on real admins.** This also forces a password reset on a real admin who self-registered and never verified. The link goes to their own inbox. The runbook says so.
- **Callable access.** The co-admin branch also requires the token's `email`, lower-cased, to equal `coAdmins[uid].email`. A different email gets `not_owner`.
- **Rules.**
  - Every read under a quiz (subcollections, and single-document gets of the quiz) also requires `request.auth.token.email == quiz.coAdmins[uid].email` for the co-admin branch.
  - The `adminUids array-contains` list query on `quizzes` keeps only the `adminUids` + `email_verified` check, because the rule for a list query cannot reference per-document map entries. The account takeover above is what protects it.
- **Cleanup of an account the call created.** It is deleted only if no quiz lists it in `adminUids` and `admins/{uid}` was not created by another call. Otherwise it is left alone, since it is harmless with no password and no verified email.
- **`ensureAdmin`.**
  - Its `coAdmins[uid].verified` refresh runs per quiz inside a transaction that re-checks the uid is still in `adminUids`.
  - The web app also calls `ensureAdmin` once when a session is restored, not only after the sign-in form.
- **Web.**
  - After sign-in, call `user.reload()` and `getIdToken(true)`.
  - `AdminApp` listens with `onIdTokenChanged`, so `emailVerified` is re-read.
  - When the account is not verified, the dashboard shows: "Added to someone's quiz? Set your password with the link we emailed you, then sign in again."
