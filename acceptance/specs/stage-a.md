# Stage A acceptance test cases (hidden from the builder)

Target: `@quiz/shared` per `docs/contracts/stage-a-shared-core.md`, plus workspace checks.

## A0 Workspace
- A0.1 `pnpm install --frozen-lockfile` succeeds in the repo root.
- A0.2 `pnpm typecheck`, `pnpm lint`, `pnpm test`, `pnpm build` all exit 0.
- A0.3 `firebase.json` declares emulator ports auth 9099, firestore 8080, functions 5001, hosting 5002; hosting public is `apps/web/dist`; `.firebaserc` default is `demo-quiz`.
- A0.4 With the Firestore emulator running and the repo's `firestore.rules` loaded, an unauthenticated and an authenticated client are both denied read and write on `quizzes/x`, `admins/u` and `anything/else`.

## A2 normalizePhone
- A2.1 `0300 1234567`, `03001234567`, `+92 300 1234567`, `+923001234567`, `92300-1234567`, `0092 300 1234567`, `+92 (0)300 1234567`, `+92 0300 1234567`, `3001234567` → all `923001234567`.
- A2.2 Whitespace variants: tabs, non-breaking spaces, dots → same result.
- A2.3 `''`, `'   '`, `abc`, `0300-12345a7` → `null`.
- A2.4 Too short `0300123` → `null`; too long `+92 300 1234567 89` → `null`.
- A2.5 Other default code: `normalizePhone('07911 123456', '44')` → `447911123456`; `normalizePhone('+1 415 555 2671', '92')` → `14155552671` (explicit code kept).
- A2.6 Already-international without plus and default code: `923001234567` → `923001234567` (not double-prefixed).
- A2.7 Return contains digits only.

## A2 normalizeName
- A2.8 `'  Muhammad   Ali '`, `'muhammad ali'`, `'MUHAMMAD-ALI'`, `'Muhammad.Ali'`, `"Muhammad 'Ali"` → `'muhammadali'`.
- A2.9 Urdu: `'محمد علی'` and `'محمد​علی'` and `'محمد‌علی'` → `'محمدعلی'` (same output).
- A2.10 Fullwidth / compatibility forms fold: `'ＡＬＩ'` → `'ali'`.
- A2.11 Digits kept: `'Ali 2'` → `'ali2'`.
- A2.12 Only punctuation → `''`.

## A2 candidateKey
- A2.13 Returns a 64-char lowercase hex string.
- A2.14 Equals SHA-256 hex of `923001234567|muhammadali|ahmed` computed independently with Node `crypto`.
- A2.15 Different order of name/father gives a different key; same inputs give the same key.
- A2.16 Works with Urdu names (UTF-8 hashing): matches Node `crypto` hash of the UTF-8 string.

## A3 validateQuizConfig
Base: a valid config (title 'Test', slug 'test-quiz', durationSec 600, questionsPerAttempt 10, categories [{a,'Fiqh',6},{b,'Seerah',4}], languages ['en','ur'], marks 1, negative {true,0.25}, rules {auto,3,'92'}, display {true,0,{}}).
- A3.1 Base → `{ ok: true }`.
- A3.2 Each single fault produces its own code and field: empty title, slug `Bad Slug`, slug `ab`, slug `-x-y`, durationSec 0 and 1.5, questionsPerAttempt 0, categories [], count 0, count 2.5, empty category name, duplicate name `'fiqh '` vs `'Fiqh'`, languages [], languages ['fr'], languages ['en','en'], marks 0, penalty -1, autoNamesPerPhone 0, autoSubmitAfterSwitches -1.
- A3.3 Counts 6+3 with total 10 → `categories_sum_mismatch` on field `categories`.
- A3.4 Count 2.5 present → no `categories_sum_mismatch` reported (only the count error).
- A3.5 Multiple faults at once → all reported (e.g. empty title + no languages + penalty -1 → 3 errors).
- A3.6 Penalty 0 and negative marking disabled are valid.
- A3.7 `category_count_invalid` field is `categories[1].count` for the second category (index in field name).

## A3 lockedFieldChanges / bankWarnings
- A3.8 `LOCKED_FIELDS` equals exactly the four names in the contract.
- A3.9 Changing only negativeMarking (enabled or penalty) → `[]`.
- A3.10 Changing durationSec → `['durationSec']`; renaming a category → `['categories']`; reordering categories → `['categories']`; changing title/display/languages → `[]`.
- A3.11 Changing marks and questionsPerAttempt together → both listed.
- A3.12 bankWarnings: categories [{a,count 5},{b,count 3}], banks {a:20, b:8}, maxAttempts 3 → `[{categoryId:'b', bankSize:8, needed:9}]`. Bank exactly equal to needed → no warning. Missing bank → bankSize 0 warning. Order follows categories.

## A4 resolveOpenState
Windows W1 [1000, 2000), W2 [3000, 4000), W3 [3500, 5000).
- A4.1 No manual, now 500 → closed, source none. now 1000 → open W1 (start inclusive). now 2000 → closed (end exclusive).
- A4.2 Overlap now 3600 → W3 (latest start). Equal starts → lowest id.
- A4.3 Manual open setAt 2100, until null: now 2500 → open, manual, windowId null. now 3000 → open via window W2, source window (manual ended at next window start).
- A4.4 Manual closed setAt 1200 during W1: now 1500 → closed, manual. now 3100 → open W2 (schedule resumes).
- A4.5 Manual open setAt 2100 until 2600 → now 2599 open manual; now 2600 closed none.
- A4.6 Manual open setAt 1100 (inside W1) → open, manual, windowId W1.
- A4.7 Manual with state null → ignored.
- A4.8 Manual open with no future windows and no until → open indefinitely (now 1e12).
- A4.9 A window starting exactly at setAt does not end the override (strictly greater).

## A5 assignQuestions / shuffledOrder
Use a seeded RNG (e.g. mulberry32).
- A5.1 Categories a:3, b:2 with banks of 10 each → 5 distinct ids, 3 from a and 2 from b, none inactive, `reusedCategoryIds` [].
- A5.2 Same seed → identical output; different seeds → over 20 seeds, not all identical.
- A5.3 Order is mixed: across 50 seeds, at least once a b-question comes before an a-question.
- A5.4 seenCounts covers 8 of a's 10 → the 2 unseen are always included, plus 1 seen from the lowest seen count; `reusedCategoryIds` ['a'].
- A5.5 Least-seen preference: seen counts {a1:1,a2:3,a3:1,...} all seen → picks drawn only from the minimum-count group until exhausted.
- A5.6 Inactive questions never chosen even if unseen.
- A5.7 Category with fewer active questions than count → throws `bank_too_small`.
- A5.8 Questions of categories not in the quiz are never chosen.
- A5.9 shuffledOrder(5) is a permutation of 0..4; n=0 → []; n=1 → [0]; distribution roughly uniform (chi-square-ish sanity over 6000 runs of n=3, each of 6 perms between 800 and 1200).

## A6 grading / scoring / ranking
- A6.1 gradeAttempt: 4 questions, answers correct, wrong, null, missing → results correct/wrong/unanswered/unanswered; counts 1/1/2.
- A6.2 Answers for ids not in questionIds are ignored.
- A6.3 computeScore {7,3} marks 1, enabled 0.25 → 6.25; disabled → 7; marks 2 penalty 0.5 → 12.5; {0,5} enabled 0.25 → -1.25; penalty 1/3 with wrong 1 correct 1 → 0.67.
- A6.4 selectCountingAttempts: candidate with attempts submitted@100, timed_out@200, in_progress, void@300 → the timed_out one. Candidate with only pending/in_progress → omitted. Tie on finishedAt → greater attemptId.
- A6.5 Latest attempt counts even if its score is lower than an earlier attempt's (FR-22).
- A6.6 Disqualified latest attempt is still the selected one (and is then dropped by rankAttempts).
- A6.7 rankAttempts: scores 10,8,8(correct 9 vs 8),8 vs 8 same correct different time, fully equal pair → expected order and ranks 1,2,3,4,5,5,7 pattern per constructed data; disqualified entries absent.
- A6.8 Ties broken by correct count before time; then time asc.
- A6.9 Negative marking toggled changes ranking order for constructed data (recalculation from counts).
- A6.10 shortlist: topN 3 with ranks [1,2,3,3,5] → 4 entries; cutoff 5 keeps score ≥ 5; both together → intersection; neither → all.
