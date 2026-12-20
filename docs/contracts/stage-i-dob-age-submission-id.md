# Stage I contract: date of birth, age limits, submission ID (owner decisions, 2026-12-20)

Conventions from earlier stages apply: callables in `asia-south1`; errors are `HttpsError` with `details.code`; validation errors are `invalid-argument` / `validation_failed` with `details.errors: [{field, code}]`. Where this contract conflicts with an earlier one, this one wins.

## Owner decisions
1. Every candidate enters their **date of birth (DoB)**. It is required on every quiz.
2. DoB is **recorded, not part of identity**. The identity key stays phone + name + father's name (FR-15). A different DoB on the same identity is not a different candidate.
3. Per quiz, the admin can set a **minimum age**, a **maximum age**, and the **date the age is measured on** ("as of"), for example 8 to 14 years as of 1 Jan 2027.
4. A candidate outside the range **can still take the quiz**. Their result is **flagged** (too young / too old), and the admin can filter by it. Candidates are not told about the limits or the flag.
5. Each attempt gets a short **submission ID**. The candidate sees it on the finish ("thank you") page, and admins can find the attempt by it.

## I1. Shared logic (`@quiz/shared`, exported from `index.ts`)
Dates are plain calendar dates, written as `'YYYY-MM-DD'` strings. They are never `Date` objects or timestamps, and there are no time zones inside these functions.

- **`type AgeLimit = { minAge: number | null; maxAge: number | null; asOf: string | null }`**
- **`type AgeCheck = 'ok' | 'too_young' | 'too_old' | 'no_dob'`**
- **`isCalendarDate(s: unknown): s is string`**: true only for a string of exactly `YYYY-MM-DD` (4-2-2 digits) that names a real date between `1900-01-01` and `2200-12-31`.
  - Leap years follow the Gregorian rules: `2024-02-29` is valid; `2023-02-29` and `1900-02-29` are not.
  - Month 00 or 13 and day 00 are invalid, and so is anything with extra characters or spaces.
- **`validateDob(input: unknown, today: string)`** returns `{ ok: true; dob: string } | { ok: false; code: 'type_invalid' | 'dob_required' | 'dob_invalid' | 'dob_in_future' }`.
  - `undefined`, `null` or a string that is empty after trimming → `dob_required`.
  - A non-string → `type_invalid`.
  - The input is trimmed first. A string that fails `isCalendarDate` → `dob_invalid`.
  - A date later than `today` → `dob_in_future`. A DoB equal to `today` is allowed.
  - `today` is trusted to be a valid date.
- **`ageOn(dob: string, asOf: string): number`**: age in full years on `asOf`.
  - A birthday counts as reached on the day itself.
  - Someone born on 29 Feb reaches their birthday on **1 Mar** in non-leap years.
  - If `asOf` is before `dob`, the result is a negative number or 0 (callers do not rely on it).
- **`ageCheck(dob: string | null, limit: AgeLimit | null | undefined): AgeCheck | null`**
  - `null` when there is no active limit: `limit` is missing, both ages are `null`, or `asOf` is `null`.
  - Otherwise:
    - `no_dob` when `dob` is `null`;
    - `too_young` when `ageOn(dob, asOf) < minAge`;
    - `too_old` when `ageOn(dob, asOf) > maxAge`;
    - else `ok`.
  - Bounds are inclusive. With min 8 and max 14, ages 8 and 14 are both `ok`. A `null` bound is not checked.
- **`normalizeSubmissionId(s: unknown): string | null`**: for search input.
  - Trims the input, upper-cases it, and removes spaces and `-`.
  - If what remains is exactly 8 characters from the submission alphabet (I4), it returns them as `XXXX-XXXX`. Otherwise it returns `null`.
- **`SUBMISSION_ID_ALPHABET = '23456789ABCDEFGHJKMNPQRSTUVWXYZ'`** (31 characters: no 0, 1, I, L or O).

## I2. Quiz config
- `QuizConfig` gains an optional **`ageLimit?: AgeLimit | null`**. A missing field or `null` means no limits. Existing quizzes have no such field.
- `validateQuizConfig` adds these errors:
  - `ageLimit` that is neither missing, `null` nor an object → `{field:'ageLimit', code:'type_invalid'}`.
  - `minAge` / `maxAge` each must be `null` or an integer from 1 to 100. Otherwise the error goes on field `ageLimit.minAge` / `ageLimit.maxAge`: `type_invalid` for a non-number, `age_invalid` for an out-of-range or non-integer number.
  - Both set and `minAge > maxAge` → `{field:'ageLimit', code:'age_range_invalid'}`.
  - `asOf` must be `null` or pass `isCalendarDate`. Otherwise `{field:'ageLimit.asOf', code:'age_as_of_invalid'}`.
  - `minAge` or `maxAge` set while `asOf` is `null` → `{field:'ageLimit.asOf', code:'age_as_of_required'}`.
  - `asOf` may be set with both ages `null`. Then the age is shown, but nothing is checked.
- `ageLimit` is **not** a locked field: it can change at any time, even after attempts start. Flags are worked out when results are read (I5), so changing the limits re-flags everyone.
- `createQuiz` and `updateQuiz` store `ageLimit`, as given or `null`. `duplicateQuiz` copies it.

## I3. Candidate start (`startAttempt`)
- New input field **`dob`**, a `'YYYY-MM-DD'` string. It is **required** whenever the call creates an attempt from typed identity, including a start that ends up `pending`.
  - It is checked with `validateDob(data.dob, today)`. `today` is the current date in **Asia/Karachi** (UTC+5, no daylight saving).
  - On failure, the error goes into the same `validation_failed` list as the other identity fields, with field `dob` and the code from `validateDob`.
  - It is **not** required, and is ignored, when the call resumes an attempt or starts an approved one from its token.
- The DoB is stored in two places:
  - on the attempt as **`dob`**, the snapshot used for results;
  - on `candidates/{key}` as **`dob`**, the latest one wins.
- An approved attempt that started as `pending` keeps the `dob` its pending attempt was created with.
- Changing the DoB never changes the candidate key, the phone rule (FR-17) or blocking (FR-15).

## I4. Submission ID
- **Creation.** Every attempt document gets **`submissionId`** when it is created, whether it starts `in_progress` or `pending`.
  - The format is `XXXX-XXXX`: 8 characters from `SUBMISSION_ID_ALPHABET`, made with `crypto.randomInt` or similar (never `Math.random`), with a dash after the 4th.
  - It never changes, including when a pending attempt is approved and started.
  - Uniqueness is not enforced: 31⁸ possible IDs make a clash at event scale negligible. A search that matches two attempts shows both.
- **Returned to the candidate:**
  - in `startAttempt` responses with status `started`, `resumed` and `pending`, as `submissionId`;
  - in `submitAttempt`'s response, as `{ status, submissionId }`. This includes the cases where the attempt was already submitted or timed out, and the timeout path.
  - in every other candidate response that reports the attempt finished (e.g. `getCurrentQuestion` returning `{status:'timed_out'}`), which gains `submissionId`.
- An attempt created before this stage has no `submissionId`. It is reported as `null` everywhere.

## I5. Results (`@quiz/shared` results)
- `ResultAttemptInput` gains `dob: string | null` and `submissionId: string | null`.
- `buildResultRows` input gains an optional `ageLimit?: AgeLimit | null`.
- `ResultRow` gains:
  - `submissionId: string | null`;
  - `dob: string | null`;
  - `age: number | null`: `ageOn(dob, ageLimit.asOf)` when both are known, else `null`;
  - `ageCheck: AgeCheck | null`: `ageCheck(dob, ageLimit)`.
- These new fields do **not** affect `flags`, ranks or order: an age flag never changes ranking.
- `ResultFilters` gains:
  - `ageCheck?: 'out_of_range' | 'ok' | 'no_dob'`. `out_of_range` matches `too_young` and `too_old`. Rows whose `ageCheck` is `null` match no value of this filter.
  - `submissionId?: string`. It is normalised with `normalizeSubmissionId` and matches rows whose `submissionId` is equal. Input that does not normalise matches nothing.
- `RESULT_COLUMNS` gains, **appended at the end** in this order: `'submission_id'`, `'dob'`, `'age'`, `'age_check'`.
  - In the CSV, null cells are empty.
  - `age_check` is `''` when null, otherwise the `AgeCheck` value.
  - `age` is written as a number.
  - `submission_id` and `dob` go through the existing formula-injection protection like other text.

## I6. Candidate web
- **Details form.** It gains a required **Date of birth** field with three selects: **Day** (1–31), **Month** (month names in the chosen language), and **Year** (the current year back 100 years, newest first).
  - Labels and error messages exist in all three languages (ur, en, ro).
  - A date that doesn't exist (e.g. 31 April) or is in the future is caught on the client with the same codes, before calling the server.
  - The value is sent as `dob: 'YYYY-MM-DD'`.
  - It keeps the script and direction rules from the theme (Urdu right-aligned, English left-aligned), and does not overflow on a 320 px wide screen.
- The candidate is **never** shown the age limits or the age check.
- **Finish page.** The "thank you" / finish page (submitted, timed out, or auto-submitted) shows the submission ID in large, easy-to-copy text, labelled in the chosen language, with a short line to keep it, e.g. "Your submission ID — please note it down". The ID comes from the start response saved in the client's local store, or from the submit response.
  - If no ID is known (an old attempt), the label and ID are not shown.
- The candidate first-load budget (120 KB gzip) still holds.

## I7. Admin web
- **Quiz form (create and settings).** It gains an **Age limits** section with three fields: Minimum age, Maximum age (each optional), and "Age measured on" (a date).
  - A hint reads: "Candidates outside these ages can still take the quiz. Their results are flagged."
  - Errors from I2 are shown next to the right field.
  - Saving with all three fields empty stores `ageLimit: null`.
- **Results page:**
  - New columns: Submission ID, DoB and Age. An age-check badge shows "Too young", "Too old" or "No DoB", and nothing for `ok` or `null`. Phone-width layout rules from the theme still apply; the new columns may sit in the More menu or the attempt drawer on narrow screens.
  - A filter "Age" offers All / Out of range / In range / No DoB. It is shown only when the quiz has an active limit.
  - A search box "Find by submission ID" uses `ResultFilters.submissionId`.
    - While the box holds an ID that `normalizeSubmissionId` accepts, the page ignores every other filter and lists **every loaded attempt** with that ID, in any state (submitted, timed out, void, pending, approved, in progress; disqualified is shown too), each opening in the attempt drawer. No match: "No attempt has this submission ID." Text that is not an ID leaves the normal view. The shared `filterResults` semantics are unchanged.
  - The attempt drawer shows the submission ID and the DoB.
- **CSV export** includes the new columns (I5).

## I8. Other
- `docs/requirements.md`: FR-13 lists DoB (required). Add an FR for age limits and one for the submission ID.
- `PLAN.md`: add Decision 11 for this stage.
- `load/` scripts and k6 send a valid `dob`.
- In-repo tests and fixtures that start attempts send `dob`.
- No Firestore rules change is expected (admins already read attempts and candidates; clients write nothing). If one is needed, it must keep the G1 matrix intact.
