# Stage C acceptance test cases (hidden from the builder)

## C1 parseCsv
- C1.1 Simple 2x3 → arrays. BOM stripped from first cell.
- C1.2 Quoted comma, quoted `""`, quoted CRLF inside a cell → single cell with the content.
- C1.3 CRLF and LF row ends both work; trailing newline doesn't create a row; fully empty rows (`,,,`) dropped.
- C1.4 Urdu example rows from requirements parse into 13 cells each with exact Urdu text.

## C1 mappableFields / autoMapColumns
- C1.5 mappableFields(['en','ur']) order exactly as contract (2 + 7 + 7 + 3 = 19 fields).
- C1.6 Requirements example headers with ['en','ur'] → every column mapped `exact` to its field.
- C1.7 Headers `['Q','A','B','C','D','Answer','Topic']`, languages ['ur'] → question_ur 0, option_a_ur..d 1–4, correct 5, category 6, all `synonym`.
- C1.8 Same headers with ['en','ur'] → question/options unmapped (ambiguous language), correct + category mapped.
- C1.9 `['Sawal (Urdu)','Question - English','Option 1 Urdu','Option 2 Urdu','Option 1 English','Option 2 English','Correct Answer']` with ['ur','en'] → correct language placement.
- C1.10 `QUESTION_EN`, ` question en `, `Question.En` → exact match (separator/case-insensitive).
- C1.11 A column is never used twice; exact beats synonym (headers `['question_en','Question English']` → question_en uses column 0, column 1 unused).
- C1.12 Fields of disabled languages never mapped (header `question_ro` with ['en'] → unmapped).

## C1 detectCorrectFormat
- C1.13 ['A','b','',' C'] → letter (trimmed). ['1','4','6'] → number. ['1','7'] → text. ['A','1'] → text. [] and ['',' '] → letter.

## C1 buildImport
Fixture: requirements example (en+ur), categoryMap {'general knowledge': 'gk'}, letter format.
- C1.14 Both rows → 2 questions; GK-001 correctIndex 0, GK-002 correctIndex 1; text/options per language; categoryId 'gk'; active true; image null; sourceRow 2 and 3.
- C1.15 Cleaning: cell `' Seychelles​ '` → 'Seychelles'; `'line1\r\n\r\nline2'` → 'line1 line2'.
- C1.16 Each error code produced on its own row with correct field: missing_category, unknown_category, missing_question_text (question_ur), option_gap (option_c_en when c empty and d filled), too_few_options, option_count_mismatch (en 4, ur 3), duplicate_option (option_b_en), missing_correct, correct_out_of_range ('E' with 4 options), correct_invalid ('G'; number '7' in number format), correct_text_not_found, invalid_id ('a/b'), duplicate_id (second row), invalid_active ('maybe').
- C1.17 A row with 3 faults reports all 3; it yields no question; problem `row` equals spreadsheet row number.
- C1.18 Trailing empty options ignored (e, f empty).
- C1.19 Number format: '2' → index 1. Text format with correctTextLang 'en': ' seychelles ' → index 0 (case-insensitive, cleaned).
- C1.20 Fixed source: `category: { fixed: 'General Knowledge' }` applies to every row.
- C1.21 active values yes/Y/1/TRUE → true; no/N/0/false → false.
- C1.22 Missing question_id → externalId null.

## C1 problemRowsCsv
- C1.23 Output first line = headers + `errors`; problem rows in order with original cells and codes joined by `; `; CRLF; cells with commas/quotes/newlines quoted correctly; parses back with parseCsv to the same cells.

## C2 functions (emulators)
Fixture: U1 owns quiz Q (en+ur, categories gk count 2, sci count 1), U2 other user.
- C2.1 importQuestions 3 valid questions (2 with externalId, 1 without) → created 3; docs at expected ids; generated id doc has externalId = its id; importBatchId set; batch doc fields incl createdIds; audit `questions_imported`.
- C2.2 Re-import one existing id with onExisting 'skip' → skipped 1, content unchanged. With 'update' → updated 1, content changed, previous stored.
- C2.3 Server re-validation: categoryId not in quiz → validation_failed field 'questions[0]', nothing written (even valid others). Option length mismatch across languages → validation_failed. Missing text for enabled language → validation_failed.
- C2.4 2001 questions → too_many_questions.
- C2.5 Non-owner → not_owner; no auth → unauthenticated.
- C2.6 undoImportBatch after update import → created deleted, updated restored to previous content exactly; undone true; second undo → already_undone; audit `import_undone`.
- C2.7 saveQuestion create (no ids) → generated id; edit existing → overwritten; invalid → validation_failed.
- C2.8 setQuestionActive false → active false, audit `question_deactivated`; unknown id → question_not_found.

## C3 UI smoke (orchestrator, browser)
- C3.1 Upload the example CSV and an .xlsx with Urdu; auto-mapping shown; preview RTL; import works; problem-rows download.
- C3.2 Bank panel warns when bank < count × autoNamesPerPhone.
