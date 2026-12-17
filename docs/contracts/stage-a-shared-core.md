# Stage A contract — scaffolding and shared domain core (PLAN M0 + M1)

Everything below is exported from `@quiz/shared` (`packages/shared/src/index.ts`). All functions are pure (no I/O, no Firebase, no `Date.now()` — time is always passed in as epoch milliseconds).

## A0. Workspace scaffolding
- Root `package.json` (private) with scripts: `test` (all workspace tests), `typecheck`, `lint`, `build`, `emulators` (`firebase emulators:start --project demo-quiz`).
- `pnpm-workspace.yaml` listing `packages/*`, `functions`, `apps/*`.
- `packages/shared` builds with `tsc`; its `package.json` has `"name": "@quiz/shared"`, `"type": "module"`, and `exports` pointing at the built entry with a `types` field.
- `functions/` and `apps/web` exist as minimal packages that build (a `health` HTTPS function returning `{ ok: true }`; a Preact page that renders "Quiz").
- `firebase.json` with hosting (`apps/web/dist`, SPA rewrite to `/index.html`), functions (`functions`), firestore rules (`firestore.rules`) and indexes, emulator ports as in CLAUDE.md. `.firebaserc` default project `demo-quiz`.
- `firestore.rules`: deny all reads and writes for now, plus a rules test proving it.
- `@quiz/shared` must be importable from `functions` and `apps/web` on a fresh clone without a prior build, in typecheck, tests and Vite dev (e.g. a `source` export condition or aliases to `src`). Deployed functions must not depend on the unpublished workspace package at install time: bundle `functions` (esbuild/tsup) so `@quiz/shared` is inlined, and give `firebase.json` a functions `predeploy` that builds it. The emulator must run the bundled output.
- `.env.example` documenting every environment variable used (none required yet beyond the Firebase project id).

## A1. Types (`types.ts`)
TypeScript types mirroring docs/requirements.md "Data model", with the PLAN decisions applied. At least:
`Lang = 'ur' | 'en' | 'ro'`, `Category { id: string; name: string; count: number }`, `NegativeMarking { enabled: boolean; penalty: number }`, `ManualState { state: 'open' | 'closed' | null; until: number | null; setAt: number | null }`, `QuizWindow { id: string; label?: string; startAt: number; endAt: number }`, `QuizConfig` (title, slug, durationSec, questionsPerAttempt, categories, languages, marksPerQuestion, negativeMarking, rules { newNameOnSamePhone: 'auto' | 'approval'; autoNamesPerPhone: number; defaultCountryCode: string }, display { shuffleOptions: boolean; autoSubmitAfterSwitches: number; tabWarningText: Partial<Record<Lang, string>> }), `Question`, `Candidate`, `Phone` (with `seenCounts: Record<string, number>`), `Attempt` (status `'pending' | 'in_progress' | 'submitted' | 'timed_out' | 'void'`), `AnswerResult = 'correct' | 'wrong' | 'unanswered'`.

## A2. Identity normalisation (FR-14, FR-15)
```ts
normalizePhone(input: string, defaultCountryCode?: string /* default '92' */): string | null
```
- Strip spaces, dashes, dots, brackets. A leading `+` or `00` means the number already carries a country code.
- With a country code: if it is followed by a trunk `0` (e.g. `+92 0300…`), drop that `0`.
- Without one: a leading trunk `0` is replaced by `defaultCountryCode`; a number with no leading `0` gets `defaultCountryCode` prepended **unless** it already starts with `defaultCountryCode` and is long enough to be a full international number (for `92`: 12 digits).
- Output: digits only, no `+`.
- `defaultCountryCode` must be 1–4 digits not starting with 0 (`^[1-9]\d{0,3}$`); a leading `+` or `00` on it is tolerated and stripped first. Anything else → return `null`.
- Returns `null` when the input has letters, is empty, or the result is not a plausible number: for country code `92` the result must be exactly 12 digits; for other codes 8–15 digits.

```ts
normalizeName(input: string): string
```
Unicode NFKC, lowercase, NFKC again, then remove every whitespace character, punctuation, symbol, invisible/format character (zero-width space, ZWNJ, ZWJ, BOM, RTL/LTR marks) and combining mark (`\p{M}`, which covers Arabic harakat and U+0670). Then fold Arabic-script variants so the same name typed on an Arabic or an Urdu keyboard matches: remove tatweel U+0640; map U+064A (Arabic yeh) and U+0649 (alef maksura) → U+06CC (Farsi yeh); U+0643 (Arabic kaf) → U+06A9 (keheh); U+0647 (Arabic heh) → U+06C1 (heh goal); U+0629 (teh marbuta) → U+06C3; U+06C0 → U+06C1; U+0623, U+0625, U+0622 (alef with hamza/madda) → U+0627. Letters and digits of any script are kept. May return `''`.

```ts
candidateKey(phoneNorm: string, nameNorm: string, fatherNorm: string): Promise<string>
```
Lowercase hex SHA-256 of `${phoneNorm}|${nameNorm}|${fatherNorm}` (UTF-8), using Web Crypto (`globalThis.crypto.subtle`) so it runs in browsers and Node.

## A3. Quiz configuration
```ts
validateQuizConfig(config: QuizConfig): { ok: true } | { ok: false; errors: { field: string; code: string }[] }
```
Reports every problem, not just the first. Codes (field in brackets):
- `title_required` (title) — empty after trim.
- `slug_invalid` (slug) — must match `^[a-z0-9]+(-[a-z0-9]+)*$`, 3–64 chars.
- `duration_invalid` (durationSec) — must be an integer ≥ 1.
- `questions_per_attempt_invalid` (questionsPerAttempt) — integer ≥ 1.
- `no_categories` (categories) — empty list.
- `category_count_invalid` (`categories[i].count`) — not an integer ≥ 1.
- `category_name_required` (`categories[i].name`) — empty after trim.
- `duplicate_category` (`categories[i].name`) — same name as an earlier category, compared case-insensitively after trim.
- `categories_sum_mismatch` (categories) — counts don't add up to questionsPerAttempt (only reported when every count is valid).
- `no_languages` (languages) — empty; `invalid_language` (languages) — anything outside ur/en/ro; duplicates are `invalid_language` too.
- `marks_invalid` (marksPerQuestion) — must be > 0.
- `penalty_invalid` (negativeMarking.penalty) — must be ≥ 0.
- `auto_names_invalid` (rules.autoNamesPerPhone) — integer ≥ 1.
- `country_code_invalid` (rules.defaultCountryCode) — must match `^[1-9]\d{0,3}$` (digits only, no `+`).
- `category_id_invalid` (`categories[i].id`) — must match `^[A-Za-z0-9_-]{1,64}$`.
- `duplicate_category_id` (`categories[i].id`) — same id as an earlier category.
- Types and limits (input may come straight from a browser, so every field is checked, never trusted):
  - `type_invalid` (the field's path) — any field of the wrong JS type: strings must be strings, numbers finite numbers, `negativeMarking.enabled` and `display.shuffleOptions` booleans, `categories` an array of objects, `languages` an array, `display.tabWarningText` an object whose keys are only `ur`/`en`/`ro` with string values.
  - `new_name_rule_invalid` (rules.newNameOnSamePhone) — not exactly `'auto'` or `'approval'`.
  - `title_too_long` (title) — over 200 characters. `category_name_too_long` (`categories[i].name`) — over 100. `too_many_categories` (categories) — more than 50. `tab_warning_too_long` (`display.tabWarningText.<lang>`) — over 1000.
  - Upper bounds reuse the existing codes: durationSec ≤ 86 400, questionsPerAttempt ≤ 500, category count ≤ 500, marksPerQuestion ≤ 1000, penalty ≤ 1000, autoNamesPerPhone ≤ 50, autoSubmitAfterSwitches ≤ 100.
- `auto_submit_invalid` (display.autoSubmitAfterSwitches) — integer ≥ 0.

```ts
LOCKED_FIELDS: readonly ['durationSec', 'questionsPerAttempt', 'categories', 'marksPerQuestion', 'rules.defaultCountryCode']
lockedFieldChanges(before: QuizConfig, after: QuizConfig): string[]
```
Returns the names from `LOCKED_FIELDS` whose values differ (deep compare; for `categories` compare id, name and count in order; `rules.defaultCountryCode` is the nested field). The country code is locked because changing it after attempts start would give the same phone a different `phoneNorm`, splitting identities (FR-14, FR-15, FR-24). `negativeMarking` is never locked (FR-1, FR-36).

```ts
bankWarnings(categories: Category[], bankSizes: Record<string, number>, maxAttemptsPerPhone: number):
  { categoryId: string; bankSize: number; needed: number }[]
```
FR-3: one entry per category where `bankSize < count × maxAttemptsPerPhone` (a missing bank size counts as 0), in category order.

## A4. Open state (FR-8 – FR-11)
```ts
resolveOpenState(manual: ManualState, windows: QuizWindow[], now: number):
  { open: boolean; windowId: string | null; source: 'manual' | 'window' | 'none' }
```
- A window is current when `startAt <= now < endAt`. If several are current, the one with the latest `startAt` wins (ties: lowest id by string compare).
- A manual state (`state` not null) is in force from `setAt` until the earlier of `until` (if set) and the first window `startAt` that is strictly greater than `setAt`. At or after that moment the manual state no longer applies.
- In force manual `open` → `{ open: true, source: 'manual', windowId: <current window id or null> }`. In force manual `closed` → `{ open: false, source: 'manual', windowId: null }`.
- Otherwise a current window → `{ open: true, source: 'window', windowId }`; none → `{ open: false, source: 'none', windowId: null }`.

## A5. Question assignment (FR-23 – FR-25)
```ts
type Rng = () => number // [0, 1)
assignQuestions(input: {
  categories: Category[];
  bank: { id: string; categoryId: string; active: boolean }[];
  seenCounts: Record<string, number>;
  rng: Rng;
}): { questionIds: string[]; reusedCategoryIds: string[] }
```
- For each category pick exactly `count` distinct active questions of that category.
- Prefer questions with seen count 0. If a category has too few unseen, fill the rest from seen questions in ascending seen count, breaking ties randomly; list that category in `reusedCategoryIds`.
- Throws `Error` with `message === 'bank_too_small'` when a category has fewer active questions than its count.
- The final `questionIds` order is a random shuffle across all categories (not grouped by category).
- Deterministic for a given `rng` sequence; uses only `rng` for randomness.

```ts
shuffledOrder(n: number, rng: Rng): number[]
```
A uniformly random permutation of `0..n-1` (Fisher–Yates).

## A6. Grading, scoring and ranking (FR-22, FR-34 – FR-37, FR-39, FR-41)
Answers always store `selectedIndex` in the question's **canonical** option order (not the shuffled display order).
```ts
gradeAttempt(
  questionIds: string[],
  answers: Record<string, { selectedIndex: number | null } | undefined>,
  correctIndexById: Record<string, number>,
): { results: Record<string, AnswerResult>; correctCount: number; wrongCount: number; unansweredCount: number }
```
A missing answer or `selectedIndex === null` is `unanswered`. Only ids in `questionIds` are graded.

```ts
computeScore(
  counts: { correctCount: number; wrongCount: number },
  settings: { marksPerQuestion: number; negativeMarking: NegativeMarking },
): number
```
`correct × marks − (enabled ? wrong × penalty : 0)`, rounded to 2 decimal places. Can be negative.

```ts
type AttemptSummary = {
  attemptId: string; candidateKey: string;
  status: 'pending' | 'in_progress' | 'submitted' | 'timed_out' | 'void';
  finishedAt: number | null; // submit or time-out moment
  correctCount: number; wrongCount: number; unansweredCount: number; timeTakenSec: number;
  attemptDisqualified: boolean; candidateDisqualified: boolean;
}
selectCountingAttempts(attempts: AttemptSummary[]): AttemptSummary[]
```
One per candidate: the finished attempt (`submitted` or `timed_out`) with the latest `finishedAt` (ties: greater `attemptId`). `void`, `pending` and `in_progress` attempts never count. Candidates with no finished attempt are omitted. Disqualification does not change which attempt is chosen.

```ts
rankAttempts(counting: AttemptSummary[], settings: { marksPerQuestion: number; negativeMarking: NegativeMarking }):
  (AttemptSummary & { score: number; rank: number })[]
```
Drops entries where `attemptDisqualified || candidateDisqualified`. Sorts by score desc, then correctCount desc, then timeTakenSec asc. Fully equal entries share a rank, and the next rank skips (1, 2, 2, 4). Output is in rank order; entries with the same rank are ordered by `candidateKey` ascending.

```ts
shortlist<T extends { score: number; rank: number }>(ranked: T[], opts: { topN?: number; cutoffScore?: number }): T[]
```
Keeps entries with `rank <= topN` (when given) and `score >= cutoffScore` (when given); both conditions apply when both are given; neither given returns everything.
