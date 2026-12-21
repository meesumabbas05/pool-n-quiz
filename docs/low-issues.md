# Low-priority review issues (for the owner to triage)

Every IMPORTANT review finding was fixed and re-reviewed during the build. What is left here is low priority. Nothing below blocks phase 1.

## Decisions for you
1. **Urdu and Roman Urdu screen text (Stage E).** It was drafted by the builder and needs a native speaker's read.

## Worth doing before 12 Rajab (my recommendation)
- **Start limit (R-D-L5, R-D-L13).** It is 300 starts a minute per IP, with an effective cap of about 270. A 1,000-candidate burst over one venue Wi-Fi IP needs `START_RATE_LIMIT_PER_MIN` raised for the event (runbook §9).
- **Client IP (R-D-L1).** Confirm on staging that the client IP is read correctly. If it is not, every candidate shares one limit bucket.
- **Staging checks (Stage G owner note).** Run the 1,000-VU k6 test, the backup and restore, and a hosting rollback on a staging project. None of these can be done offline.
- **Quick fixes:**
  - R-C-L17: Urdu textarea font.
  - R-E-L4: English-only error screens before a language is chosen.
  - R-B-L16: penalty field blocks Save when negative marking is off.

Format: stage · file:line · issue · reviewer suggestion

## Stage A
- R-A6 · packages/shared/src/identity.ts:42 · `92 0300 1234567` (bare 92 then trunk 0) returns null, while `+92 0300…` works · also drop `cc+'0'` when the result is then 12 digits.
- R-A8 · packages/shared/src/quiz-config.ts:69 · marksPerQuestion / penalty accept Infinity · add Number.isFinite.
- R-A9 · packages/shared/src/grading.ts:24 · a question missing from the answer key is graded wrong (penalised) · flag it in gradeQuiz instead.
- R-A10 · packages/shared/src/grading.ts:90 · NaN timeTakenSec makes the rank sort inconsistent · coerce/validate upstream.
- R-A12 · packages/shared/package.json · no `"sideEffects": false`; functions tsconfig includes DOM lib · add for tree-shaking robustness.
- R-A13 · commit history · some commit summaries are noun phrases, not imperative.
- R-A14 · assignment.test.ts:197 · garbled test name; missing tests for duplicate category ids / bad country code / missing answer key.
- R-A15 · **closed: owner decided names are typed in English only (PLAN Decision 9)** · identity.ts FOLD table · still unmatched Urdu variants: فاطمہ (U+06C1) vs فاطمة/فاطمۃ (teh marbuta → U+06C3); بھائی vs بهائی (Arabic heh for do-chashmi U+06BE); Latin accents (josé ≠ jose) · **owner decision, cheaper before real data exists**: map U+0629/U+06C3 → U+06C1, maybe U+06BE → U+06C1, and NFKD to fold accents.
- R-A16 · quiz-config.ts · validation error order no longer matches contract list order (harmless).
- R-A17 · functions/test/bundle.test.ts · bundle test rebuilds functions/deploy in place; a running emulator briefly sees it deleted · build into a temp dir.
- R-A18 · functions · no watch rebuild for the emulator during development · add build:watch.
- R-A19 · functions/build.mjs · deploy/package.json uses caret ranges, no lockfile → deploy-day versions may differ · pin installed versions.
- R-A21 · vitest/vite configs · `conditions: ['source']` replaces default server conditions instead of extending them.
- R-A22 · firebase.json · hosting emulator port 5000 is taken by macOS AirPlay Receiver on this Mac · (being moved to 5002 in Stage B). Also firebase-tools warns Java 21 support ends in v16.
- R-A23 · git history · fix commits use Problem/Cause/Fix headings instead of What/Why (content is fine).

## Stage B
- R-B-L1 · apps/web/src/admin/Auth.tsx:38 · errors after account creation (updateProfile/ensureAdmin) are lost because the page redirects instantly; a failed name update can leave no admins/{uid} doc. Functions don't require an admins doc, so any signed-up user can create quizzes (by design: "anyone can create a quiz").
- R-B-L2 · apps/web/src/admin/routes.ts:20 · malformed URL escapes (%E0) crash the admin route; %2F in a quiz id leaves "Loading…" forever; ids like `..` return `internal` instead of quiz_not_found.
- R-B-L3 · updateQuiz · an invalid slug gets validation_failed before slug_immutable (documented order).
- R-B-L4 · duplicateQuiz · copied questions keep importBatchId pointing to the source quiz's batches (Stage C undo must tolerate this).
- R-B-L5 · firestore.rules · no rule for collection-group queries (fine unless results ever query attempts across quizzes).
- R-B-L6 · EditQuiz · loads the quiz once; if it becomes locked while open, only the server's locked_fields error tells the admin.
- R-B-L7 · QuizList · duplicate uses window.prompt; list errors show only the first validation code without field.
- R-B-L8 · updateQuiz · writes an audit entry even when nothing changed.
- R-B-L9 · .env.example has FIREBASE_PROJECT_ID that web never reads; trailing space in apps/web test script.
- R-B-L10 · tests · no test for duplicate copy failure path or client-sent lockedAt on update (integration); auth screens only manually tested.
- R-B-L11 · functions/src/lib/options.ts · FN_MIN_INSTANCES/FN_CONCURRENCY read from process.env at load; a root .env never reaches the deployed source dir (functions/deploy is wiped by build), and the setting is global (warm instances for admin functions too). Prefer firebase-functions params / per-function options (revisit in Stage D).
- R-B-L12 · lib/duplicate.ts · a failure inside cleanup replaces the original error and can leave the slug reserved; an instance dying mid-copy leaves an orphan quiz.
- R-B-L13 · duplicateQuiz · titles ≥194 chars always fail (" (copy)" pushes past 200) and the UI only asks for a slug.
- R-B-L14 · validateQuizConfig · still emits one error per category beyond 50 (huge payload → huge error list); stop after too_many_categories.
- R-B-L15 · lockedFieldChanges · throws on a stored doc without `rules` (not reachable today; legacy/imported docs would get `internal`).
- R-B-L16 · apps/web quiz form · emptyNumberErrors flags penalty even when negative marking is off (input disabled): clear penalty, turn marking off → Save blocked on an uneditable field. Workaround: turn it back on and refill. Fix: skip when disabled.
- R-B-L17 · apps/web tests · build.test.ts runs four real Vite builds inside `pnpm test` (slower suite).

## Stage C
- R-C-L1 · commit 84ccc09 · fails typecheck on its own (imports a type added in the next commit); later commits are fine. Affects bisecting only.
- R-C-L4 · undoImportBatch · overwrites later hand edits; undoing two overlapping batches can bring a deleted question back. Follows the contract; suggested: warn/skip questions whose importBatchId differs.
- R-C-L5b · ImportWizard · no "Import remaining" after a partial multi-call failure; rerunning the file duplicates id-less rows.
- R-C-L6 · ImportWizard · new categories (and raised questionsPerAttempt) are created on "Next", even if the import is then abandoned.
- R-C-L7 · buildImport · blank separator rows shift reported row numbers away from Excel's.
- R-C-L8 · problemRowsCsv · cells starting with = + - @ are written as-is (formula injection; admin's own data, low risk).
- R-C-L9 · saveQuestion · "Add question" with an existing id silently overwrites; server accepts questionId ≠ externalId from hand-crafted calls.
- R-C-L10 · **ZWNJ part decided: keep joiners in question text (Stage C §C4)** · autoMapColumns/buildImport · "Question Urdu Roman" maps to ur; text-format answer `yes` with options Yes/yes picks the first; cleaning strips ZWNJ (U+200C), which can matter in Urdu — contract decision for the owner.
- R-C-L11 · ImportWizard · Urdu shown right-to-left only in the preview step (add dir="auto" elsewhere).
- R-C-L12 · ImportWizard · download URL revoked immediately (may cancel in Safari/Firefox); hidden update/skip choice if loading existing ids fails; >2000-row files appear as several same-named batches each needing Undo.
- R-C-L13 · undoImportBatch · concurrent undos both run and both audit (idempotent writes, no data loss).
- R-C-L14 · import-batch · 500 max-size Urdu questions could exceed Firestore's 10 MiB commit limit (unrealistic; chunk by bytes if wanted).
- R-C-L15 · problemRowsCsv · Math.max(...spread) overflows the stack above ~120k problem rows (unrealistic; use a loop).
- R-C-L16 · import wizard / editor · the invalid_id message says "only letters, digits, _ . -" even for `..` or `__x__`, which use only those characters; mention reserved ids. (found in my browser check)
- R-C-L17 · question editor · Urdu question textarea renders in a monospace font, so Urdu letters look spaced out (inputs are fine); set font-family: inherit. (found in my browser check)

## Stage D
- R-D-L1 · rate-limit.ts · client IP = last X-Forwarded-For entry; right for direct cloudfunctions/run.app calls (per Cloud Run practice, not officially documented). If a load balancer or Hosting rewrite is ever added, every candidate shares one bucket. Suggest: confirm on staging; make trusted hop count an env setting.
- R-D-L4 · logTabEvent · reads the quiz doc inside its transaction (extra read + lock on the hot quiz doc).
- R-D-L5 · startAttempt default 300/min per IP (resumes count too) can't serve a 1000-candidate burst from one venue IP; document in .env.example and runbook / raise for big events.
- R-D-L6 · rate-limit.ts · IP hash is unsalted SHA-256 (reversible for IPv4 → still personal data); use HMAC with a secret or daily salt.
- R-D-L7 · startAttempt · anyone can learn whether a phone+name+father took part (in progress / pending / already attempted); inherent to the spec.
- R-D-L8 · bank cache / Stage C · question edits after lock: text up to 60 s stale; changing a question's option count while it's in use breaks optionOrder (Stage C should block that after lock).
- R-D-L9 · getQuizPublic · unlimited (2+ reads per call); fine with App Check on.
- R-D-L10 · QuizLink · QR uses location.origin (an admin on localhost/preview prints the wrong host); add VITE_PUBLIC_ORIGIN.
- R-D-L11 · commits 86c38ea, 3d77899, 9dae8bf, becdb71 · subject lines over 72 chars.
- Process note · the Stage D builder used ~336k tokens, above the 300k cap; later stages are split into smaller builder tasks.
- R-D-L12 · rate-limit.ts · a real Firestore failure on the start path is reported to candidates as rate_limited; log the original error before mapping it.
- R-D-L13 · rate-limit.ts · random shard choice refuses ~7% of requests at exactly the limit (effective cap ≈ 270/min at 300); try a second shard before refusing, or add headroom.
- R-D-L14 · start-attempt.ts · while the bank is genuinely too small, every start reloads the whole bank (bounded only by the start limit); throttle the invalidation to once every few seconds.
- R-D-L15 · **decided: not a redo (Stage D §D11)** · start-attempt.ts · (owner decision) a candidate rejected at pending approval and then granted an extra attempt is marked isRedo: true on what is really their first quiz. Also order timed-out attempts by deadlineAt rather than createdAt.

## Stage E
- R-E-L4 · QuizView · loading / not found / network error before a language is chosen show English only; use the stored language or show Urdu and English together.
- R-E-L6 · (now covered by E7.4) Submit screen countdown.
- R-E-L7 · (now covered by E7.4) "Submitting…" feedback.
- R-E-L8 · font.ts · the Urdu button on the language picker downloads the 156 KB Arabic font for every candidate (swap, not blocking); a custom pyftsubset could cut it.
- R-E-L9 · i18n · unused key language.title; the picker has no "Choose your language" heading.
- Owner check · Urdu and Roman Urdu UI strings were drafted by the builder; need a native speaker's review.

## Stage F
- R-F-L2 · **decided: void uses up the attempt (Stage F §F6)** · contract wording · voiding an attempt already frees the candidate, so "void + grant one more" (Decision 1) gives two retries; voiding a submitted attempt gives a free retry and brings back their previous attempt as the counting one. The admin UI explains this; owner may want to tighten the rule.
- R-F-L3 · grading.ts · two gradeQuiz runs at the same time: last writer wins (stale until the next run; the page re-grades on open).
- R-F-L6 · CSV export · the formula-guard apostrophe stays visible in Excel; Excel shows long phone numbers in scientific notation (cosmetic).
- R-F-L7 · results.ts filterResults · a row that is both ungraded and disqualified with no reason is placed in the disqualified block but the filter treats it as not disqualified; unreachable through the app (setDisqualified requires a reason).
- R-FW-L4 · ResultsPage · export uses the filters captured at click time, though the grade before it can take minutes; a reload failure after a good grade is reported as "could not be re-graded".
- R-FW-L5 · shortlist · with extra filters, "Top 10" keeps overall ranks ≤ 10 inside the filter, so it can return fewer than 10 (FR-39 says overall); warn when filters are active.
- R-FW-L6 · ResultsPage · every action re-reads all attempts and candidates (~6k reads per click at 3k candidates); same-phone view not paged; fallbackAfterVoid recomputed on every keystroke.
- R-FW-L7 · AttemptDrawer · question bank cached for the page's life; an answer-key change made in another tab shows the old correct option.
- R-FW-L8 · void confirmation · names a "counts again" attempt even when that attempt is disqualified.
- R-FW-L9 · filters / penalty inputs · unreadable numbers ignored silently; turning negative marking off needs a valid penalty; cut-off accepts "0x10".
- R-FW-L10 · tests · no test proves the export uses freshly graded data (the code does).
- R-FW-L11 · ResultsPage · going back/forward between two quizzes' results pages while one is loading can show the other quiz's rows (the component is reused; the queued grade uses the old quizId). Fix: key the route on quizId.

## Stage G
- R-G-L6 · runbook §12 · cost figures use US list prices for asia-south1 (order of magnitude right: a few cents per 1,000 candidates); being labelled as such.
- R-G-L7 · rules-matrix guard · nothing asserts every known rules path has at least one matrix row (the matrix is complete today).
- Owner note (Stage G): lockedAt is now set milliseconds after the first attempt commits; an updateQuiz in that gap could still change scoring fields. Accepted as harmless in practice.
- Owner note (Stage G): the 1,000-candidate load run, backup IAM, restore and rollback can only be verified on a real staging project.

## Stage H (co-admins)

- **R-H-L1 Stale-lock takeover race.** `withQuizLock` in `functions/src/co-admins.ts` deletes a lock older than 60 s without checking it is still the same lock. If two callers find the same stale lock at once, one can delete the other's fresh lock, and two co-admin changes on one quiz could then overlap. A stale lock only exists after a crashed call, and the transactions underneath still keep the data consistent. Fix: delete in a transaction that re-checks `at`.
- **R-H-L2 Invites to unverified accounts reset their password.** Adding an email whose account exists but is not verified sets a random password and signs that account out (H7 take-back). The invitee then sets a password from the email link. This is intended, but the owner should know.

## Stage I (DoB, age limits, submission ID)

- **R-I-L1 Negative age shown.** If "Age measured on" is earlier than a candidate's DoB, the age column shows 0 or a negative number (table, drawer, CSV). It only happens with a mis-set date; it could be shown blank.
- **R-I-L2 Stale admin tab clears the age limit.** A quiz settings tab opened before the Stage I deploy saves without `ageLimit`, which is stored as "no limit". Reload admin tabs after deploying.
- **R-I-L3 Extra validation message.** A non-number minimum age with no "measured on" date also shows "date required". Harmless.
- **R-I-L4 Wording check.** The Roman Urdu month names and the Urdu "Submission ID" label were written by the builder; a native speaker should read them with the other Urdu strings.

## Stage J (UI polish and long data)

- **R-J-L1 Results empty state.** "No results match these filters." also shows when the quiz has no attempts at all, and an empty table header still renders under it (`ResultsPage.tsx`). It could say "No attempts yet" and hide the header.
- **R-J-L2 Quiz title in the browser tab.** Admin pages now show the quiz title as a subtitle under the page name, so it is no longer a heading. Putting "Results · <quiz title>" in the browser tab title would help people with several tabs open and screen-reader users.
- **R-J-L3 Very wide results table.** With every column shown and extreme data, the results table at 1280 px still scrolls sideways inside its own box. Flags, Redo and the disqualify reason sit past the right edge, under the sticky Actions column, until you scroll. Everything is reachable; fitting it fully would mean hiding or merging columns.
- **R-J-L4 One-frame flash when switching quizzes.** On an in-app switch between two quizzes' pages, the previous quiz shows for one frame before the loading state. Harmless, since nothing can be clicked in that frame.
- **R-J-L5 Categories lock note.** The "Locked" note on the categories group isn't linked to each category input for screen readers (other locked fields are).
