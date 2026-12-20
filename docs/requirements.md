# Quiz app: requirements, data model and CSV format
## Overview
A general-purpose MCQ quiz platform on Firebase. Candidates open it on their own phones through a QR code or link, and admins run every quiz from one dashboard. The first use is the audition round for the Ramzan programme, starting with the 12 Rajab activity. The app must not be tied to that event, so any organisation can clone it and run its own quizzes.
- **Scope:** multiple-choice questions only, with one correct option per question.
- **Devices:** candidates use their own (usually a parent’s) phone. No app install, no candidate login.
- **Stack:** Firebase Hosting (web app), Firestore (data), Cloud Functions (question assignment, scoring, exports), Firebase Auth (admins only).
- **Load target:** 1,000 candidates taking a quiz at the same time.
- **Not included:** OTP or any other phone verification.
## Roles and key flows
There are two roles. **Admins** (quiz creators) sign up and sign in with Firebase Auth. Anyone can create a quiz and share its link, as in any quiz-making app, and each creator manages only their own quizzes. **Candidates** never sign in; a phone number plus names identifies them.
### Admin: creating a quiz
Flow (diagram in source doc): 1. Basics (title, duration, questions per candidate) → 2. Languages (Urdu, English, Roman Urdu; at least one) → 3. Categories (whole-number count each; counts must equal total) → 4. Upload questions (CSV or Excel, map columns, preview, then import) → 5. Rules and scoring (attempt rules, penalty, tab-switch warning) → 6. Open the link (schedule windows or open by hand; download the QR).

Save is blocked at step 3 until the category counts add up to the questions per candidate.
### Candidate: taking a quiz
Flow (diagram in source doc): Scan QR or open link → Link open? (no → closed page) → Pick language (if more than one) → Enter details (names + parent's phone) → Identity check: done → Blocked (already has an attempt; can request a redo) · running → Resume (same questions and timer) · new → Assign questions (random by category, none this phone has seen) → Answer one question (saved before the next loads) → Questions and time left? (yes → next question) → Submit (by the candidate, or when the timer runs out).

A new name on a phone that already has an attempt goes through as “new” or waits for approval, depending on the quiz setting (FR-17). Leaving the tab at any point logs the time away and shows a warning.
### Candidate: asking for a redo
Flow (diagram in source doc): Request a redo (phone, names and a required reason) → Admin reviews (with the candidate's earlier attempts) → Approve? yes → One new attempt (no question this phone has seen) · no → Stays blocked (admin note saved with the request).

Candidates whose attempt broke (network, battery) or who are blocked use this path; each approval unlocks exactly one attempt.
## Functional requirements
### Quiz setup
- **FR-1** An admin can create, edit, duplicate and archive quizzes. Settings that change scoring or question counts lock once the first attempt starts, except negative marking.
- **FR-2** Each quiz has a questions-per-candidate count, at least one category, and an integer count per category. Save is blocked unless the counts add up to the total.
- **FR-3** A category bank can be any size. When the quiz opens, the dashboard warns about any category whose bank is smaller than its count × the most attempts one phone can have.
- **FR-4** Questions come from a CSV upload with column mapping (see the CSV section). Admins can also add, edit or deactivate single questions by hand.
### Languages
- **FR-5** The admin picks one or more of Urdu, English and Roman Urdu. With more than one, the candidate chooses at the start.
- **FR-6** A question has one ID and one correct option in every language. The language changes only the text, so scores compare across languages.
- **FR-7** Urdu uses a right-to-left layout and an Urdu font (e.g. Noto Nastaliq Urdu). The candidate screens’ own labels also come in all three languages.
### Link, QR and open windows
- **FR-8** Each quiz has one fixed link and QR code that never change. Whether the link works depends only on the quiz’s open state.
- **FR-9** Admins can add many open windows, each with a start and end time and an optional label (e.g. “Sheikh Ahmed Ali Hall”). The link opens and closes itself on that schedule.
- **FR-10** A manual switch opens or closes the link now, with an optional “close after N hours”. Manual actions override the schedule until the next window starts.
- **FR-11** An attempt that is in progress when a window closes may finish within its own timer. New attempts are refused.
- **FR-12** Each attempt records the window it started in, so results can be filtered by venue or activity.
### Attempt rules and identity
- **FR-13** Candidates enter name, father’s name, date of birth and phone number (required), plus backup number and email (optional). Candidates use a parent’s phone number. The date of birth is recorded with the attempt and the candidate; it is not part of the candidate’s identity (the key stays phone + name + father’s name).
- **FR-14** Identity is normalised before any check. Phone: digits only, Pakistani formats folded to one form (`0300…`, `+92 300…` and `92300…` all become `923001234567`), with the default country code set per quiz. Names: lowercase, with spaces and punctuation removed.
- **FR-15** The identity key is phone + name + father’s name. The same key cannot start a second attempt unless an admin approves a redo.
- **FR-16** There is no limit per device, because one phone may serve several candidates.
- **FR-17** A setting decides what happens when a phone that already has an attempt comes back with a different name: allow it automatically (default, to cover siblings), or hold it for admin approval. There is no hard cap. A second setting sets how many names per phone go through automatically (default 3). Any name past that limit can still apply: its attempt waits as “pending” until the creator grants or rejects it.
- **FR-18** Re-entering the same identity while its attempt is still running resumes that attempt, with the timer still counting. It does not start a new one.
### Redo requests
- **FR-19** A candidate can request a redo with phone, names and a required reason (free text).
- **FR-20** Admins see pending requests with the candidate’s earlier attempts, and approve or reject each one with an optional note.
- **FR-21** An approved redo allows exactly one new attempt for that identity.
- **FR-22** When a candidate has more than one attempt, only the latest finished attempt counts.
### Question assignment
- **FR-23** The server (a Cloud Function) picks the questions at random within each category’s count, never on the phone.
- **FR-24** A new attempt excludes every question already served to that phone in this quiz. Only if a bank runs out does it reuse the questions that phone has seen least, and it flags the attempt.
- **FR-25** The order of the questions is shuffled. Shuffling the options within each question is a per-quiz setting (default on).
- **FR-26** The assigned set is saved when the attempt starts. A refresh, crash or resume shows the same questions at the same position.
- **FR-27** The phone only ever receives the current question, never the correct answer, and never the rest of the bank.
### Taking the quiz, timer and tab tracking
- **FR-28** One question per screen, a Next button, no Back button. A candidate may leave a question unanswered.
- **FR-29** Each answer is saved to the server before the next question loads.
- **FR-30** The timer is set by the server (start time + duration). The screen shows a countdown, and answers that arrive after the deadline plus a 10-second grace period are rejected.
- **FR-31** The quiz records every time the candidate leaves the page: when they leave, when they return, and for how long. It uses the browser’s visibility and focus events.
- **FR-32** Each switch shows a warning in the candidate’s language. An optional setting submits the attempt automatically after N switches (default off).
- **FR-33** At the end the candidate sees only a “submitted” message. The phone never receives a score, a grade or a correct answer at any point.
### Scoring and negative marking
- **FR-34** During the quiz the server stores only the option each candidate chose, or none. Grading each question as correct, wrong or unanswered happens on the creator’s side, when results are opened or recalculated.
- **FR-35** Score = correct × marks per question − wrong × penalty. Unanswered questions score zero. The creator sets the penalty (default 0.25), and it applies only while negative marking is on.
- **FR-36** Admins can switch negative marking on or off and change the penalty at any time, even after results are in. All scores and rankings recalculate from the stored answers.
- **FR-37** Ties are broken by more correct answers first, then by less time taken.
### Results, shortlisting and disqualification
- **FR-38** A single results view brings together every window and every attempt that counts. Filters: window, language, flagged, redo, disqualified, tab-switch count or time away.
- **FR-39** The shortlist is the top N candidates across all results. Admins can set N or a cut-off score.
- **FR-40** A “same phone” filter groups every candidate and attempt that share a phone number, so admins can review them together.
- **FR-41** Admins can disqualify one attempt or a whole candidate, with a required reason. Disqualified entries leave the ranking but stay visible under a filter, and disqualifying can be undone.
- **FR-42** Each attempt’s detail shows its questions, answers, time taken and tab-switch log.
- **FR-43** Results and the shortlist export to CSV or Excel.
- **FR-44** An audit log records every admin action (quiz edits, opening and closing, approvals, disqualifications, scoring changes) with who did it and when.
- **FR-47** A quiz can set a minimum age, a maximum age and the date the age is measured on (e.g. 8 to 14 years as of 1 Jan 2027). Candidates outside the range can still take the quiz; their result is flagged too young or too old (or “no DoB” for an attempt without one), and admins can filter by it. The flag never changes the ranking, and candidates are not told about the limits or the flag. The limits can change at any time; flags are worked out when results are read. Results and exports show the date of birth, the age on that date and the check.
- **FR-48** Each attempt gets a short submission ID (`XXXX-XXXX`, no look-alike characters such as 0, 1, I, L, O) when it is created. The candidate sees it on the finish page, and admins can find the attempt by it on the results page and in the export.
### Certificates (phase 2)
- **FR-45** An admin uploads a certificate template image and places the name, score and date fields by X/Y position. Each field has a maximum width and the font shrinks to fit long names.
- **FR-46** Certificates are generated for a chosen group (all finishers, the shortlist) as PDFs. They are emailed to candidates who gave an email, or downloaded as a ZIP.
## Non-functional requirements
- **Load:** 1,000 candidates at once, with each answer saved in under 1 second. A 20-question attempt costs about 30 Firestore reads and 30 writes, so 1,000 attempts a day stays close to the free tier.
- **Security:** Firestore rules block the browser from reading questions, answers or other candidates’ data. Every candidate action goes through Cloud Functions, and a signed-in creator can read only their own quizzes.
- **Abuse:** limit how fast one IP address can start attempts and save answers, with Firebase App Check turned on to keep out scripted traffic.
- **Patchy internet:** a failed answer save retries by itself, and the candidate sees a “reconnecting” notice instead of losing the answer. The timer keeps running on the server.
- **Privacy:** candidates are mostly minors and the numbers belong to parents. Collect only the listed fields, keep exports to admins, and keep data until the creator deletes the quiz.
- **Mobile first:** works on low-end Android phones over 3G/4G, with the candidate page under 300 KB on first load.
- **Clonable:** one repository, all settings in environment variables and a `firebase.json`, and a setup guide so another organisation can deploy it into its own Firebase project.
- **Backups:** a scheduled daily Firestore export during live periods.
## Data model (Firestore)
Everything for one quiz lives under `quizzes/{quizId}`, so a quiz can be copied, exported or deleted as one unit. During the quiz an attempt stores only the chosen options. Grading on the creator’s side fills in each attempt’s correct, wrong and unanswered counts, and the score is worked out from those counts, so turning negative marking on or off recalculates every score instantly.
### quizzes/{quizId}

| Field | Type | Notes |
|---|---|---|
| title, slug | string | slug forms the fixed link /q/{slug} |
| ownerUid | string | The creator; only they can manage the quiz |
| durationSec | number | Time per attempt |
| questionsPerAttempt | number | Must equal the sum of category counts |
| categories | array of {id, name, count} | At least one; integer counts |
| languages | string[] | Any of ur, en, ro |
| marksPerQuestion | number | Default 1 |
| negativeMarking | {enabled, penalty} | Penalty defaults to 0.25; both can change at any time |
| rules | map | newNameOnSamePhone (auto / approval), autoNamesPerPhone, countingAttempt (always latest), defaultCountryCode |
| display | map | shuffleOptions, autoSubmitAfterSwitches (0 = off), tabWarningText per language |
| ageLimit | {minAge, maxAge, asOf}? | Optional (FR-47); ages are whole numbers 1 to 100 or null, asOf is a YYYY-MM-DD date; can change at any time |
| manualState | {state, until} | open / closed / null, and when the override ends |
| lockedAt | timestamp | Set when the first attempt starts |
| createdAt, updatedAt | timestamp |  |

### Subcollections of a quiz

| Collection | Key fields | Notes |
|---|---|---|
| windows/{windowId} | label, startAt, endAt | Scheduled open periods; the link is open when any window is current or the manual state says open |
| questions/{questionId} | externalId, categoryId, text {ur, en, ro}, options {ur[], en[], ro[]}, correctIndex, imageUrl?, active, importBatchId | 2 to 6 options; correctIndex points to the same option in every language |
| candidates/{candidateKey} | phoneNorm, nameNorm, fatherNorm, name, fatherName, dob?, backupPhone?, email?, extraAttemptsGranted, countingAttemptId?, disqualified {reason, by, at}? | candidateKey = hash of phone + name + father’s name |
| phones/{phoneNorm} | candidateKeys[], seenQuestionIds[] | Drives the same-phone filter, the names-per-phone cap and the no-repeat rule |
| attempts/{attemptId} | see below | One per attempt |
| redoRequests/{requestId} | candidateKey, phoneNorm, name, fatherName, reason, status (pending / approved / rejected), adminNote, decidedBy, decidedAt, createdAt | Reason is required |
| importBatches/{batchId} | fileName, mapping, rowsTotal, rowsImported, errors[], createdBy, createdAt | Lets an admin undo a bad import |

### attempts/{attemptId}

| Field | Type | Notes |
|---|---|---|
| candidateKey, phoneNorm | string | Links to the candidate and phone |
| dob | string? | Date of birth as typed at the start (YYYY-MM-DD); absent on attempts from before Stage I |
| submissionId | string? | XXXX-XXXX (FR-48); never changes; absent on attempts from before Stage I |
| windowId | string | Venue or activity it started in |
| language | string | ur, en or ro |
| status | string | in_progress, submitted, timed_out, void |
| startedAt, deadlineAt, submittedAt | timestamp | deadlineAt is set by the server |
| questionIds | string[] | Assigned order, fixed at start |
| optionOrder | map questionId → number[] | Shuffle applied for this attempt |
| currentIndex | number | Where a refresh or resume continues |
| answers | map questionId → {selectedIndex or null, result, answeredAt} | result is set by grading on the creator's side, never during the quiz |
| correctCount, wrongCount, unansweredCount | number | Filled in by grading |
| timeTakenSec | number | For tie-breaks |
| tabEvents | array of {leftAt, returnedAt, awayMs} | Tab-switch log |
| tabSwitchCount, tabAwayMs | number | Totals for filters |
| isRedo, redoRequestId | boolean, string | Set on approved redos |
| flags | string[] | e.g. bank_reused, auto_submitted_switches |
| disqualified | {reason, by, at}? | Attempt-level disqualification |

Score at read time = correctCount × marksPerQuestion − (negativeMarking.enabled ? wrongCount × penalty : 0).
### Outside quizzes

| Collection | Key fields | Notes |
|---|---|---|
| admins/{uid} | name, email, role | Every signed-up quiz creator |
| admins/{uid}/mappingPresets/{presetId} | name, mapping | Saved CSV column mappings |
| auditLog/{entryId} | quizId, actorUid, action, before, after, at | Every admin action |

## CSV format and column mapping
One row is one question, in every language the quiz uses. Files with the default headers map themselves. Any other file goes through a mapping screen where each app field is matched to a column, and the mapping can be saved as a preset for next time. Both `.csv` (UTF-8) and `.xlsx` are accepted; `.xlsx` avoids Urdu text breaking when Excel saves a CSV in the wrong encoding.
### Default headers
`{lang}` is `en`, `ur` or `ro`; `{x}` is `a` to `f`. Only the languages the quiz has turned on are required.

| App field | Default header | Required | Accepted values |
|---|---|---|---|
| Question ID | question_id | No | Any unique text; generated if missing. Re-importing the same ID updates that question |
| Category | category | Yes, unless one category is set for the whole file | Category name; mapped to the quiz’s categories in step 3 |
| Question text | question_{lang} | Yes, per enabled language | Text |
| Option text | option_{x}_{lang} | At least a and b per enabled language | Text; empty trailing options are ignored |
| Correct answer | correct_option | Yes | A letter (A–F), a number (1–6) or the exact option text in one chosen language |
| Image | image | No | A file name from an uploaded image set, or an https link |
| Active | active | No | yes / no, true / false, 1 / 0; default yes |

### Example
The first two rows of a file with English and Urdu turned on:

```csv
question_id,category,question_en,question_ur,option_a_en,option_b_en,option_c_en,option_d_en,option_a_ur,option_b_ur,option_c_ur,option_d_ur,correct_option
GK-001,General Knowledge,Which is the smallest country in Africa?,افریقہ کا سب سے چھوٹا ملک کون سا ہے؟,Seychelles,Gambia,Rwanda,Malawi,سیشلز,گیمبیا,روانڈا,ملاوی,A
GK-002,General Knowledge,How many days are in a leap year?,لیپ سال میں کتنے دن ہوتے ہیں؟,365,366,364,360,365,366,364,360,B
```

### Mapping steps
- **Upload.** The file is read in the browser, and the headers and first 20 rows are shown.
- **Match columns.** Each app field has a dropdown of the file’s columns, filled in automatically: first by exact default header, then by a list of common names (e.g. `Question`, `Q`, `Sawal` → question text; `A`, `Option 1` → option a; `Answer`, `Key`, `Correct` → correct answer), then by the language named in the header (`Urdu`, `English`, `Roman`). Each match is marked as automatic or manual, and the admin can change any of them or set a fixed value instead (e.g. every row is “Fiqh”).
- **Match values.** Every category value in the file is matched to a quiz category, or used to create a new one. The admin confirms how the correct answer is written (letter, number or option text); the app suggests one from the data.
- **Preview.** The first 10 questions render as the candidate will see them, in each language, with the correct option highlighted.
- **Validate and import.** A report lists rows that will import, rows with problems and why. The admin imports the good rows, downloads the problem rows as a CSV to fix, and can save the mapping as a preset.
### Validation rules
- Required fields are present for every enabled language.
- Each language has the same number of options for a question.
- The correct answer points to an option that exists.
- No two options in one language are identical.
- `question_id` is unique within the file. An ID that already exists updates or skips that question, as the admin chooses.
- Text is trimmed, and invisible characters (zero-width spaces, extra line breaks) are removed.
- After import, the dashboard shows the bank size per category against the count each attempt needs (FR-3).
## Scope, phasing and open questions
**Out of scope:** OTP or phone verification, question types other than MCQ, an offline or native app, live leaderboards, payments.
### Phasing

| Phase | Target | Includes |
|---|---|---|
| 1 | Before 12 Rajab | Quiz setup, CSV import with mapping, languages, link + QR + windows + timer, attempt rules, server-side assignment, one-question flow, tab tracking, scoring with the negative-marking switch, results, shortlist, same-phone filter, disqualification, extra attempts and names past the per-phone limit granted from the dashboard, export |
| 2 | Before the main online round | Redo request form and approvals (optional), certificates, images in questions, audit log screens, mapping presets |
| 3 | Later | Setup guide and clean-up for other organisations to clone |

### Decisions
- After an approved redo, the latest attempt counts (FR-22).
- Candidates see only “submitted”; grading happens on the creator’s side (FR-33, FR-34).
- Each creator sets the penalty; the default is 0.25 (FR-35).
- Data stays until the creator deletes the quiz.
- Anyone can sign up, create quizzes and share their links; each creator manages only their own.
- Phase 1 has no redo form; admins grant extra attempts directly.
