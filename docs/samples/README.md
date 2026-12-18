# How to write questions for the quiz

Use **questions-sample.xlsx** (Excel) or **questions-sample.csv** as your starting point. Keep the
first row (the column names) exactly as it is, delete the sample questions, and add yours below.
Excel (.xlsx) is the safer choice: Urdu text can get garbled when Excel saves a CSV.

## One row = one question, in every language

| Column | What to put in it |
|---|---|
| `question_id` | A short unique code, e.g. `GK-001`. If you send a corrected file later, rows with the same code update the old question instead of adding a copy. |
| `category` | The topic, written the same way every time, e.g. `General Knowledge`, `Islamic Studies`. |
| `question_en` / `question_ur` / `question_ro` | The question in English, Urdu and Roman Urdu. |
| `option_a_en` … `option_d_en` | The answer choices in English. Same for `_ur` (Urdu) and `_ro` (Roman Urdu). |
| `correct_option` | The letter of the right answer: `A`, `B`, `C` or `D`. |

## Rules

- **Same order in every language.** Option A in English must be option A in Urdu and Roman Urdu.
- **At least two options**, at most six. For five or six, add columns `option_e_en`, `option_f_en`
  (and the same for `_ur` and `_ro`). Leave unused options empty.
- **Use letters for every answer** in the file. Don't mix letters with numbers.
- **No two options the same** in one question, and every question needs text in every language.
- Only fill in the languages the quiz uses. If the quiz is English and Urdu only, you can delete the
  `_ro` columns.
- Type Urdu normally. Invisible joining marks (as in خوش‌قسمت) are kept as typed.

Send the finished file to the quiz organiser. The app checks every row on upload and lists any row
with a problem, so mistakes are caught before candidates see them.
