import { messageFor } from './quiz-form.js'

/** Readable text for every error code the question and import callables can return. */
const MESSAGES: Record<string, string> = {
  type_invalid: 'This value is not valid. Check it and try again.',
  text_too_long: 'The question text is too long (2000 characters at most).',
  option_too_long: 'An option is too long (500 characters at most).',
  image_too_long: 'The image reference is too long (1000 characters at most).',
  file_name_too_long: 'The file name is too long (200 characters at most).',
  too_many_questions: 'Too many questions in one import (2000 at most).',
  unknown_category: 'This category does not exist in the quiz.',
  missing_category: 'The category is empty.',
  missing_question_text: 'The question text is empty for a language the quiz uses.',
  option_gap: 'An option is empty but a later option is filled.',
  option_empty: 'An option is empty.',
  too_few_options: 'A question needs at least 2 options.',
  too_many_options: 'A question can have at most 6 options.',
  option_count_mismatch: 'The languages have different numbers of options.',
  duplicate_option: 'Two options in one language are identical.',
  missing_correct: 'The correct answer is empty.',
  correct_invalid: 'The correct answer is not written in the chosen format.',
  correct_out_of_range: 'The correct answer points to an option that does not exist.',
  correct_text_not_found: 'The correct answer text matches none of the options.',
  invalid_id: 'The question id may only use letters, digits, _ . - (100 characters at most).',
  duplicate_id: 'This question id appears twice in the file.',
  invalid_active: 'Active must be yes/no, true/false or 1/0.',
  already_undone: 'This import was already undone.',
  batch_not_found: 'This import could not be found.',
  question_not_found: 'This question no longer exists.',
  quiz_not_found: 'Quiz not found, or it belongs to someone else.',
  not_owner: 'You are not the owner of this quiz.',
  unauthenticated: 'Please sign in again.',
  import_incomplete:
    'The import failed part way and could not be fully rolled back. Undo it from the import list.',
  locked_fields:
    'This quiz already has attempts, so categories and counts can no longer change. Pick an existing category.',
  duplicate_category: 'Category names must be different.',
  not_utf8: 'This file is not UTF-8 text. Save it as UTF-8 CSV, or use an .xlsx file.',
  empty_file: 'The file has no rows.',
  unsupported_file: 'Choose a .csv (UTF-8) or .xlsx file.',
  file_too_big: 'The file is too large (10 MB at most).',
  read_failed: 'The file could not be read.',
  internal: 'Something went wrong on the server. Try again.',
  unknown: 'Action failed. Try again.',
}

export function questionMessage(code: string): string {
  return MESSAGES[code] ?? messageFor(code)
}
