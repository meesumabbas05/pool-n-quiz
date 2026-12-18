# Stage C contract — question bank and CSV/XLSX import (PLAN M3; FR-3, FR-4, FR-6; requirements "CSV format and column mapping")

## C1. Shared parsing and mapping (`@quiz/shared`, pure)
```ts
parseCsv(text: string): string[][]
```
RFC 4180: comma separator, `"` quoting with `""` escapes, quoted fields may contain commas and line breaks, CRLF or LF row ends. A leading UTF-8 BOM is removed. Rows that are completely empty (every cell empty after trim) are dropped. Cells are returned unmodified otherwise (cleaning happens in `buildImport`).

```ts
type OptionLetter = 'a' | 'b' | 'c' | 'd' | 'e' | 'f'
type FieldKey = 'question_id' | 'category' | `question_${Lang}` | `option_${OptionLetter}_${Lang}` | 'correct_option' | 'image' | 'active'
type FieldSource = { column: number } | { fixed: string }
type ColumnMapping = Partial<Record<FieldKey, FieldSource>>

mappableFields(languages: Lang[]): FieldKey[]
```
Order: `question_id`, `category`, then per enabled language (in the given order) `question_{lang}`, `option_a_{lang}` … `option_f_{lang}`, then `correct_option`, `image`, `active`.

```ts
autoMapColumns(headers: string[], languages: Lang[]):
  { mapping: ColumnMapping; how: Partial<Record<FieldKey, 'exact' | 'synonym'>> }
```
Header comparison ignores case, surrounding spaces, and treats spaces, `_`, `-`, `.`, `(`, `)` and `:` as the same separator. Passes, each only filling fields still unmapped and never reusing a column:
1. **Exact**: header equals the default header (`question_en`, `option_c_ur`, `correct_option`, …).
2. **Synonym** (with an optional language word anywhere in the header — `urdu`/`ur`/`اردو` → ur, `english`/`eng`/`en` → en, `roman`/`roman urdu`/`ro` → ro; with no language word the field maps to the first enabled language only when exactly one language is enabled):
   - question text: `question`, `q`, `sawal`, `swal`, `question text`
   - option x: the bare letter (`a`…`f`), `option a`…`option f`, `option 1`…`option 6`, `opt a`, `choice a`, `choice 1`
   - correct_option: `answer`, `key`, `correct`, `correct answer`, `answer key`
   - category: `category`, `topic`, `subject`
   - question_id: `id`, `question id`, `qid`
   - image: `image`, `picture`, `img`
   - active: `active`, `enabled`
Columns that match nothing stay unmapped. Fields for languages not enabled are never mapped.

```ts
detectCorrectFormat(values: string[]): 'letter' | 'number' | 'text'
```
Values are trimmed and empty values ignored. No values left → `letter`. All are a single letter A–F (any case) → `letter`; else all are integers 1–6 → `number`; else `text`.

```ts
type ParsedQuestion = {
  externalId: string | null;          // null → server generates an id
  categoryId: string;
  text: Partial<Record<Lang, string>>;
  options: Partial<Record<Lang, string[]>>; // same length for every language, 2–6
  correctIndex: number;               // 0-based, canonical
  image: string | null;
  active: boolean;
  sourceRow: number;                  // spreadsheet row number: header is row 1, first data row is 2
}
type RowProblem = { row: number; errors: { code: string; field?: FieldKey }[] }

buildImport(input: {
  headers: string[];
  rows: string[][];                   // data rows only (no header)
  mapping: ColumnMapping;
  languages: Lang[];
  correctFormat: 'letter' | 'number' | 'text';
  correctTextLang?: Lang;             // required when correctFormat is 'text'
  categoryMap: Record<string, string>; // trimmed, case-insensitive category value → quiz categoryId
}): { questions: ParsedQuestion[]; problems: RowProblem[] }
```
Cleaning of every cell before use: remove zero-width / format characters (U+200B–U+200D, U+FEFF, U+2060, U+200E, U+200F), replace any run of line breaks and surrounding spaces with a single space, trim. A `{ fixed }` source supplies the same raw value for every row.

Per row, collect **all** errors (a row with any error yields no question). Errors on the correct answer carry field `correct_option`, id errors `question_id`, active errors `active`:
- `missing_category` (category) — empty; `unknown_category` (category) — not in `categoryMap`.
- `missing_question_text` (`question_{lang}`) — empty for an enabled language.
- Options per language are read a → f; trailing empty options are ignored. An empty option followed by a filled one → `option_gap` (that option's field). Fewer than 2 → `too_few_options` (`option_a_{lang}`).
- Different option counts between enabled languages → `option_count_mismatch` (no field).
- Two identical options (after cleaning, case-sensitive) in one language → `duplicate_option` (the later option's field).
- `correct_option` empty → `missing_correct`. Letter/number that points past the last option → `correct_out_of_range`. A value that doesn't fit the chosen format (e.g. `G`, `7`, `x` for letter) → `correct_invalid`. Text format: no option in `correctTextLang` equals the value (after cleaning, case-insensitive) → `correct_text_not_found`.
- `question_id` must match `^[A-Za-z0-9_.-]{1,100}$` and must not be `.`, `..` or of the form `__…__` (Firestore reserves these) if given → `invalid_id`. The servers apply the same rule. The same id on an earlier row in this file → `duplicate_id` on the later row.
- `active`: empty → true; `yes/true/1/y` → true; `no/false/0/n` → false (case-insensitive); anything else → `invalid_active`.
- `image`: empty → null; otherwise kept as given.
- Size limits (same as the server's, exported as `QUESTION_LIMITS`): question text over 2000 characters → `text_too_long` (`question_{lang}`), an option over 500 → `option_too_long` (that option's field), image over 1000 → `image_too_long` (image). These rows become problem rows, so a file never fails on the server for a reason the client could have reported.

```ts
problemRowsCsv(headers: string[], rows: string[][], problems: RowProblem[]): string
```
CSV text (no BOM, CRLF row ends, RFC 4180 quoting) of the header plus an extra last column `errors`, then each problem row's original cells plus its error codes joined with `; `, in row order. Each row is padded with empty cells to the header's length before the codes are added, so the codes are always in the `errors` column; if a row is longer than the header, the header is extended with empty names first.

## C2. Functions
Data: questions are stored at `quizzes/{quizId}/questions/{questionId}` with `{ externalId, categoryId, text, options, correctIndex, image, active, importBatchId: string | null, createdAt, updatedAt }`. `questionId` = `externalId` when given, else a generated id (and `externalId` is then set to that id).

- `importQuestions({ quizId, fileName, mapping, rowsTotal, problemCount, onExisting: 'update' | 'skip', questions: ParsedQuestion[] }) → { batchId, created, updated, skipped }`
  - Owner only. At most 2000 questions → else `invalid-argument` / `too_many_questions`.
  - Re-validates each question's shape on the server (category exists on the quiz, 2–6 options, equal lengths across the quiz's enabled languages, text for every enabled language, correctIndex in range). Any invalid → `validation_failed` with `errors: [{ field: 'questions[i]', code }]`, nothing written.
  - Existing id: `update` overwrites the question and records its previous content for undo; `skip` leaves it untouched and counts it in `skipped`.
  - Writes `quizzes/{quizId}/importBatches/{batchId}`: `{ fileName, mapping, rowsTotal, rowsImported: created + updated, problemCount, createdIds, updatedIds, createdBy, createdAt, undone: false }`; previous versions of updated questions at `quizzes/{quizId}/importBatches/{batchId}/previous/{questionId}`. Audit action `questions_imported`.
- Input limits (every callable input is untrusted; check JS types of every field, never trust the client): question text ≤ 2000 characters per language, each option ≤ 500, `image` ≤ 1000, `externalId`/`questionId` per the `invalid_id` pattern, `fileName` ≤ 200, `mapping` only known `FieldKey`s with `{column: integer ≥ 0}` or `{fixed: string ≤ 200}`, `rowsTotal`/`problemCount` integers 0–1 000 000, `onExisting` exactly `'update'`/`'skip'`, `active` boolean. Wrong type → `validation_failed` code `type_invalid`; too long → `text_too_long` / `option_too_long` / `image_too_long` / `file_name_too_long` (field `questions[i]` for question content, else the input field name). The same checks apply to `saveQuestion`.
- Firestore limits: a batch write holds at most 500 operations; split writes so an import of 2000 questions (plus `previous` docs) never exceeds that, and never lets the importBatch doc exceed 1 MiB (store `createdIds`/`updatedIds` as arrays of ids only).
- `undoImportBatch({ quizId, batchId }) → { deleted, restored }`
  - Owner only. Deletes questions in `createdIds` and restores those in `updatedIds` from `previous`. Sets `undone: true`. A second undo → `failed-precondition` / `already_undone`. Audit action `import_undone`.
- `saveQuestion({ quizId, question: Omit<ParsedQuestion, 'sourceRow'> & { questionId?: string } }) → { questionId }`
  - Owner only. Same server validation. Creates (generated id if neither questionId nor externalId) or overwrites. Audit `question_saved`.
- `setQuestionActive({ quizId, questionId, active }) → { ok: true }` — owner only; unknown id → `not-found` / `question_not_found`. Audit `question_activated` / `question_deactivated`.

## C3. Admin web
- Import wizard at `/admin/quizzes/:quizId/import` with the five steps from the requirements doc: upload (`.csv` UTF-8 or `.xlsx`; XLSX parsed in the browser with SheetJS, first sheet, all cells as text; use SheetJS 0.20.x from its official distribution `https://cdn.sheetjs.com/xlsx-0.20.3/xlsx-0.20.3.tgz` as a pnpm dependency — not the npm-registry `xlsx@0.18.5`, which has known prototype-pollution and ReDoS issues — and load it only inside the lazily loaded admin import route), header + first 20 rows shown; match columns (auto-filled via `autoMapColumns`, each marked automatic/manual, dropdown per field, or a fixed value); match values (each distinct category value → existing category, or "create new" which adds it to the quiz via `updateQuiz` after the admin gives it a count; correct-answer format confirmed, pre-selected with `detectCorrectFormat`); preview of the first 10 valid questions per enabled language with the correct option highlighted (Urdu right-to-left); validate and import (counts of good/problem rows, problem list with reasons, download problem rows via `problemRowsCsv`, Import button for the good rows, choice update/skip for existing ids).
- Imports above 2000 questions are sent in several `importQuestions` calls.
- Question bank page `/admin/quizzes/:quizId/questions`: list by category, add/edit a single question, deactivate/activate, list of import batches with Undo.
- Bank-size panel (FR-3): per category, active bank size vs `count × autoNamesPerPhone`, warning badge via `bankWarnings`.
- Mapping presets are phase 2: not in this stage.

## C4. Keep Urdu joiners in question text (binding; owner, 2026-12-18; amends the cleaning rule in C1)
- In **question text and option text** (every language), cleaning keeps U+200C (zero-width non-joiner) and U+200D (zero-width joiner) exactly as typed. They decide how Urdu letters join (e.g. خوش‌قسمت vs خوشقسمت). Joiners at the very start or end of a cell (after trimming) are still removed, since they join nothing.
- Every other column (id, category, answer, type, notes and any mapped non-text field) is still cleaned with the full rule, joiners included, so ids and answer letters stay plain.
- U+200B, U+FEFF, U+2060, U+200E and U+200F are still removed everywhere.
- A text cell that holds nothing but joiners and spaces counts as empty (`missing_question_text` / missing option as today).
- The same applies to questions added or edited by hand (`saveQuestion`), and nothing between import, storage and the candidate page strips the joiners.
- (Review R-M1) When the correct format is `text`, the answer is matched against the options ignoring U+200C/U+200D on both sides (as well as case); the stored options keep their joiners.
