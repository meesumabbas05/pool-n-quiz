import { describe, expect, it } from 'vitest'
import { questionMessage } from './question-messages.js'

// Every code importQuestions, undoImportBatch, saveQuestion and setQuestionActive can
// return, plus the codes buildImport/problem rows can carry.
const SERVER_CODES = [
  'type_invalid',
  'text_too_long',
  'option_too_long',
  'image_too_long',
  'file_name_too_long',
  'too_many_questions',
  'unknown_category',
  'missing_question_text',
  'too_few_options',
  'too_many_options',
  'option_empty',
  'option_count_mismatch',
  'duplicate_option',
  'correct_out_of_range',
  'invalid_id',
  'duplicate_id',
  'already_undone',
  'batch_not_found',
  'question_not_found',
  'quiz_not_found',
  'not_owner',
  'unauthenticated',
  'import_incomplete',
  'locked_fields',
]
const ROW_CODES = [
  'missing_category',
  'option_gap',
  'missing_correct',
  'correct_invalid',
  'correct_text_not_found',
  'invalid_active',
]

describe('questionMessage', () => {
  it.each([...SERVER_CODES, ...ROW_CODES])('has a readable message for %s', (code) => {
    const m = questionMessage(code)
    expect(m).not.toMatch(/^Error:/)
    expect(m).toMatch(/[a-z]{3}/)
  })
  it('falls back to the quiz form messages and then a generic one', () => {
    expect(questionMessage('slug_taken')).toMatch(/link name/i)
    expect(questionMessage('weird_code')).toBe('Error: weird_code')
  })
})
