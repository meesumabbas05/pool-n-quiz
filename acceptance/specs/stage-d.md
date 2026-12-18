# Stage D acceptance test cases (hidden from the builder)

Emulators: auth, firestore, functions. Seed via Admin SDK where convenient (quiz doc + questions); start with a quiz Q (slug `q-test`, en+ur, categories gk:3, sci:2, durationSec 60, shuffleOptions true, rules auto/3/'92'), bank gk 10, sci 6 active questions with 4 options each, known correctIndex. Open it via `setManualState` open (owner U1).

## D1 windows / manual
- D1.1 saveWindow valid → doc with Timestamps; endAt ≤ startAt → window_invalid; non-owner → not_owner.
- D1.2 setManualState open closeAfterHours 2 → until = setAt + 7,200,000 (±2 s of now); closed → until null; null → all null; closeAfterHours 0 / 'x' → close_after_invalid. Audit actions quiz_opened / quiz_closed / manual_cleared.
- D1.3 deleteWindow removes doc.

## D2 getQuizPublic
- D2.1 Returns the listed fields only (no categories with bank info, no questions, no ownerUid); open true when manual open.
- D2.2 Archived or unknown slug → quiz_not_found. Window-open quiz (current window labelled 'Hall A') → windowLabel 'Hall A'.

## D3 startAttempt
- D3.1 Valid identity (phone '0300 1234567') → started; questionCount 5; question has text in requested language and 4 options; response has no correctIndex/answers/results anywhere (deep scan of JSON for keys correctIndex, correct, result, score).
- D3.2 Attempt doc: questionIds length 5 (3 gk + 2 sci), status in_progress, deadlineAt = startedAt + 60 s, attemptTokenHash present and ≠ raw token, raw token not stored anywhere in the doc; candidate doc exists at key = sha256('923001234567|<nameNorm>|<fatherNorm>'); phone doc candidateKeys contains key and seenCounts has those 5 ids at 1; quiz lockedAt now set.
- D3.3 Displayed options match canonical options permuted by optionOrder (check by reading doc).
- D3.4 Same identity again **with** token → resumed, same attemptId, same question/index; deadline unchanged.
- D3.5 Same identity (formatted differently: '+92 300-1234567', name in caps) **without** token → attempt_in_progress_elsewhere.
- D3.6 Quiz closed (setManualState closed) → new identity gets quiz_closed; the in-progress attempt with token still resumes (FR-11).
- D3.7 language 'ro' (not enabled) → language_not_enabled.
- D3.8 Validation: empty name → name_required; '...' father → father_name_required; phone 'abc' → phone_invalid; bad email → email_invalid; bad backup → backup_phone_invalid; all present together → all reported.
- D3.9 After submit, same identity → already_attempted. After setting extraAttemptsGranted 1 (Admin SDK) → started again, isRedo true, and its 5 questions don't overlap the first attempt's (bank large enough).
- D3.10 Names per phone (auto, limit 3): 3 different names on one phone → started each; 4th name → pending (no questionIds/deadline in doc), with token. Re-calling 4th with token → pending. Without token → pending_approval. Admin sets status 'approved' (Admin SDK) → call with token → started.
- D3.11 approval mode: second name on a phone → pending immediately.
- D3.12 No-repeat: exhaust: bank gk 4 (count 3) → second attempt on same phone (other name) gets the 1 unseen gk + 2 least-seen; flags contain bank_reused; seenCounts incremented.
- D3.13 Bank smaller than count → bank_too_small, no attempt doc created.
- D3.14 Concurrency: 5 parallel startAttempt same identity no token → exactly 1 started, others attempt_in_progress_elsewhere; exactly 1 attempt doc.
- D3.15 Inactive questions never assigned.
- D3.16 shuffleOptions false → options in canonical order.
- D3.17 Window-opened quiz (no manual, current window W) → attempt.windowId = W; manual open → windowId null.

## D4 taking
- D4.1 saveAnswer index 0 with display choice → returns question index 1; stored answers[q0].selectedIndex equals canonical index of that display option.
- D4.2 Retry same call (index 0, same choice) → same response, currentIndex still 1. Index 0 with different choice → not_current_question. Index 3 → not_current_question.
- D4.3 null answer stored as null; selectedIndex 4 or -1 → selected_invalid.
- D4.4 Last question → last_answered; submitAttempt → submitted; submittedAt set; timeTakenSec ≤ 60 and ≥ 0; second submit → submitted (idempotent).
- D4.5 Wrong token → bad_token on every D4 function.
- D4.6 Deadline: set deadlineAt to now − 11 s via Admin SDK → saveAnswer → deadline_passed, status timed_out, answer not stored. deadlineAt now − 5 s (within grace) → saveAnswer accepted.
- D4.7 After finish: saveAnswer → attempt_finished; getCurrentQuestion → {status:'submitted'} only.
- D4.8 logTabEvent leftAt 1000 returnedAt 4000 → count 1, tabAwayMs 3000, event stored; returnedAt < leftAt → awayMs 0. autoSubmitAfterSwitches 2: second event → autoSubmitted true, status submitted, flag auto_submitted_switches.
- D4.9 No response of any D4 function contains correctIndex/result/score keys.

## D5 / D6
- D5.1 Rate limit: with env override (e.g. START_LIMIT_PER_MIN=3 in functions/.env.demo-quiz or as documented by the builder), 4th startAttempt within a minute from same IP → rate_limited. If the builder's mechanism can't be configured in emulator, mark as orchestrator review item.
- D6.1 expireOverdueAttempts(now) marks only overdue in_progress attempts timed_out with submittedAt = deadlineAt and timeTakenSec = durationSec; leaves pending/submitted alone.
- D6.2 getCurrentQuestion on an overdue attempt → {status:'timed_out'} (lazy expiry).
