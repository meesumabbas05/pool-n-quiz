# Stage E and F acceptance test cases (hidden from the builder)

## E (mostly checked by the orchestrator in the browser; automated where noted)
- E1.1 (auto) After `pnpm --filter @quiz/web build`, parse `apps/web/dist/.vite/manifest.json` (or index.html + its imports): the candidate first-load set (entry HTML + entry JS/CSS + static imports of the `/q/:slug` route, excluding font files) is ≤ 300 KB raw and ≤ 120 KB gzip. Computed independently of the builder's script.
- E1.2 (auto) No candidate first-load chunk contains the strings `firebase/firestore`, `@firebase/firestore`, `@firebase/auth`, `papaparse`, `xlsx`, `qrcode`.
- E1.3 (auto) `pnpm --filter @quiz/web check:budget` exits 0.
- E6.1 (auto) `apps/web/src/candidate/i18n/{ur,en,ro}` files exist and expose identical key sets (import them via vite-node or parse).
- E-manual (browser, 375×812 and 320 width): closed page; language picker; identity errors; question flow with skip; no Back; countdown; reload mid-quiz resumes at same question; second device without token gets "ask admin"; offline toggle during save shows Reconnecting and recovers; tab switch → warning + logged; Urdu RTL + Nastaliq; submit → only "Submitted"; auto-submit at zero.

## F1 gradeQuiz (emulators)
Seed quiz (marks 1, negative off) with 4 questions q1..q4 correctIndex 0,1,2,3; attempts:
- A (submitted): answers q1→0, q2→0, q3→null, q4 missing.
- B (timed_out): q1→0..q4→3 all correct.
- C (in_progress, deadline in future) and D (in_progress, deadline 1 min ago).
- F1.1 gradeQuiz → graded 3 (A, B, D after expiry); A: results correct/wrong/unanswered/unanswered, counts 1/1/2, answers.q4 entry created with result unanswered; B 4/0/0; C untouched; D status timed_out and graded.
- F1.2 Change q2 correctIndex to 0, gradeQuiz again → A counts 2/0/2 (idempotent re-run, no duplicates).
- F1.3 Delete q3 from bank → missingQuestionIds ['q3'], q3 graded unanswered.
- F1.4 Non-owner → not_owner; audit quiz_graded.
- F1.5 No result/score keys ever written during Stage D calls (already covered) — here check gradedAt set.

## F2 control
- F2.1 decidePending approve → approved; then candidate startAttempt with token → started (cross-check with Stage D). Reject with note → void, voidReason = note. On a non-pending attempt → not_pending.
- F2.2 grantExtraAttempt → 1, again → 2; candidate who already finished can start again (startAttempt → started). Unknown → candidate_not_found.
- F2.3 voidAttempt on in_progress attempt → void; same identity can then start fresh without already_attempted; empty reason → reason_required.
- F2.4 setDisqualified attempt true w/o reason → reason_required; with reason → field {reason, by, at}; false → null; candidate-level likewise; unknown → attempt_not_found / candidate_not_found; audit actions.

## F3 shared
- F3.1 buildResultRows: 3 candidates, one with two finished attempts (latest has lower score) → latest used (FR-22); a candidate-disqualified one → rank null at end with candidate reason; attempt-level reason takes precedence over candidate-level.
- F3.2 Ranking consistent with rankAttempts (ties share rank; next skips).
- F3.3 filterResults: each filter alone on constructed rows (windowId null vs 'w1', language, flagged true/false, redo, disqualified exclude/include/only, minTabSwitches 2, minAwaySec 30 with tabAwayMs 29999 vs 30000), combinations AND; default excludes disqualified.
- F3.4 groupByPhone: 2 rows same phone + 1 single → one group; ordering rules.
- F3.5 RESULT_COLUMNS exact; resultsCsv starts with BOM, CRLF, header matches; Urdu name round-trips via parseCsv (after stripping BOM); window label substitution, empty for null; tab_away_sec rounding (1499 → 1, 1500 → 2); flags joined '; '; redo yes/no; null rank empty.
