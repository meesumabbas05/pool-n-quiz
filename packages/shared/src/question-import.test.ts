import { describe, expect, it } from 'vitest'
import {
  autoMapColumns,
  buildImport,
  detectCorrectFormat,
  isValidQuestionId,
  mappableFields,
  cleanTextCell,
  type ColumnMapping,
} from './question-import.js'
import type { Lang } from './types.js'

describe('mappableFields', () => {
  it('lists id, category, per-language fields in the given order, then correct/image/active', () => {
    const f = mappableFields(['ur', 'en'])
    expect(f.slice(0, 4)).toEqual(['question_id', 'category', 'question_ur', 'option_a_ur'])
    expect(f.slice(2, 9)).toEqual([
      'question_ur',
      'option_a_ur',
      'option_b_ur',
      'option_c_ur',
      'option_d_ur',
      'option_e_ur',
      'option_f_ur',
    ])
    expect(f[9]).toBe('question_en')
    expect(f.slice(-3)).toEqual(['correct_option', 'image', 'active'])
    expect(f).toHaveLength(2 + 7 * 2 + 3)
    expect(mappableFields(['ro'])[2]).toBe('question_ro')
  })
})

describe('autoMapColumns', () => {
  it('maps default headers exactly, ignoring case and spacing, and only enabled languages', () => {
    const headers = [
      'question_id',
      ' Category ',
      'QUESTION_EN',
      'question_ur',
      'option_a_en',
      'option_b_en',
      'option_a_ur',
      'option_b_ur',
      'correct_option',
      'image',
      'active',
    ]
    const { mapping, how } = autoMapColumns(headers, ['en'])
    expect(mapping).toEqual({
      question_id: { column: 0 },
      category: { column: 1 },
      question_en: { column: 2 },
      option_a_en: { column: 4 },
      option_b_en: { column: 5 },
      correct_option: { column: 8 },
      image: { column: 9 },
      active: { column: 10 },
    })
    expect(how.question_en).toBe('exact')
    expect(how.category).toBe('exact')
    expect(mapping.question_ur).toBeUndefined()
  })

  it('treats space, underscore, hyphen, dot, parentheses and colon alike', () => {
    const { mapping } = autoMapColumns(['Question-EN', 'option.a:en', 'Option (B) EN'], ['en'])
    expect(mapping.question_en).toEqual({ column: 0 })
    expect(mapping.option_a_en).toEqual({ column: 1 })
    expect(mapping.option_b_en).toEqual({ column: 2 })
  })

  it('maps synonyms with a language word anywhere in the header', () => {
    const headers = [
      'Question (Urdu)',
      'English Question',
      'Roman Urdu Q',
      'A urdu',
      'Option 2 English',
    ]
    const { mapping, how } = autoMapColumns(headers, ['ur', 'en', 'ro'])
    expect(mapping.question_ur).toEqual({ column: 0 })
    expect(mapping.question_en).toEqual({ column: 1 })
    expect(mapping.question_ro).toEqual({ column: 2 })
    expect(mapping.option_a_ur).toEqual({ column: 3 })
    expect(mapping.option_b_en).toEqual({ column: 4 })
    expect(how.question_ur).toBe('synonym')
  })

  it('recognises اردو and eng', () => {
    const { mapping } = autoMapColumns(['سوال اردو', 'Q eng'], ['ur', 'en'])
    expect(mapping).toEqual({ question_en: { column: 1 } })
    const r = autoMapColumns(['Question اردو', 'Question eng'], ['ur', 'en'])
    expect(r.mapping).toEqual({ question_ur: { column: 0 }, question_en: { column: 1 } })
  })

  it('uses the single enabled language when the header names none, but not with several', () => {
    const headers = ['Sawal', 'A', 'B', 'Option 3', 'opt d', 'Choice E', 'choice 6']
    const one = autoMapColumns(headers, ['ur']).mapping
    expect(one).toEqual({
      question_ur: { column: 0 },
      option_a_ur: { column: 1 },
      option_b_ur: { column: 2 },
      option_c_ur: { column: 3 },
      option_d_ur: { column: 4 },
      option_e_ur: { column: 5 },
      option_f_ur: { column: 6 },
    })
    expect(autoMapColumns(headers, ['ur', 'en']).mapping).toEqual({})
  })

  it('maps the language-free fields from their synonyms', () => {
    const headers = ['ID', 'Topic', 'Answer Key', 'Picture', 'Enabled', 'Q']
    const { mapping } = autoMapColumns(headers, ['en'])
    expect(mapping).toEqual({
      question_id: { column: 0 },
      category: { column: 1 },
      correct_option: { column: 2 },
      image: { column: 3 },
      active: { column: 4 },
      question_en: { column: 5 },
    })
    for (const [h, key] of [
      ['Subject', 'category'],
      ['QID', 'question_id'],
      ['Question ID', 'question_id'],
      ['Correct', 'correct_option'],
      ['Correct Answer', 'correct_option'],
      ['key', 'correct_option'],
      ['Answer', 'correct_option'],
      ['IMG', 'image'],
    ] as const) {
      expect(autoMapColumns([h], ['en']).mapping[key]).toEqual({ column: 0 })
    }
  })

  it('exact matches win and a column is never used twice', () => {
    const { mapping, how } = autoMapColumns(['question_en', 'Question', 'a', 'option_a_en'], ['en'])
    expect(mapping.question_en).toEqual({ column: 0 })
    expect(mapping.option_a_en).toEqual({ column: 3 })
    expect(how.option_a_en).toBe('exact')
    const cols = Object.values(mapping).map((s) => (s as { column: number }).column)
    expect(new Set(cols).size).toBe(cols.length)
  })

  it('leaves unknown columns and languages that are not enabled unmapped', () => {
    const { mapping } = autoMapColumns(['Notes', 'question_ro', 'Question (Roman)'], ['en'])
    expect(mapping).toEqual({})
  })
})

describe('detectCorrectFormat', () => {
  it('detects letters, numbers and text, ignoring blanks and spacing', () => {
    expect(detectCorrectFormat(['A', ' b ', 'c', ''])).toBe('letter')
    expect(detectCorrectFormat(['1', '2', ' 6'])).toBe('number')
    expect(detectCorrectFormat(['Seychelles', 'A'])).toBe('text')
    expect(detectCorrectFormat(['A', '2'])).toBe('text')
    expect(detectCorrectFormat(['7'])).toBe('text')
    expect(detectCorrectFormat(['G'])).toBe('text')
    expect(detectCorrectFormat(['AB'])).toBe('text')
  })
  it('defaults to letter with no values', () => {
    expect(detectCorrectFormat([])).toBe('letter')
    expect(detectCorrectFormat(['', '  '])).toBe('letter')
  })
})

describe('buildImport', () => {
  const languages: Lang[] = ['ur', 'en']
  const headers = [
    'id',
    'cat',
    'q_en',
    'q_ur',
    'a_en',
    'b_en',
    'c_en',
    'a_ur',
    'b_ur',
    'c_ur',
    'ans',
    'img',
    'act',
  ]
  const mapping: ColumnMapping = {
    question_id: { column: 0 },
    category: { column: 1 },
    question_en: { column: 2 },
    question_ur: { column: 3 },
    option_a_en: { column: 4 },
    option_b_en: { column: 5 },
    option_c_en: { column: 6 },
    option_a_ur: { column: 7 },
    option_b_ur: { column: 8 },
    option_c_ur: { column: 9 },
    correct_option: { column: 10 },
    image: { column: 11 },
    active: { column: 12 },
  }
  const good = [
    '',
    'General Knowledge',
    'Smallest?',
    'سب سے چھوٹا؟',
    'Seychelles',
    'Gambia',
    '',
    'سیشلز',
    'گیمبیا',
    '',
    'B',
    '',
    '',
  ]
  const categoryMap = { 'general knowledge': 'gk' }

  function run(
    rows: string[][],
    extra: Partial<Parameters<typeof buildImport>[0]> = {},
  ): ReturnType<typeof buildImport> {
    return buildImport({
      headers,
      rows,
      mapping,
      languages,
      correctFormat: 'letter',
      categoryMap,
      ...extra,
    })
  }
  const withCell = (i: number, v: string, base = good) => base.map((c, j) => (j === i ? v : c))
  const codes = (r: ReturnType<typeof buildImport>) =>
    r.problems.map((p) => p.errors.map((e) => `${e.code}${e.field ? `@${e.field}` : ''}`))

  it('builds a question per good row with sourceRow numbering from 2', () => {
    const r = run([withCell(0, 'GK-1'), good])
    expect(r.problems).toEqual([])
    expect(r.questions[0]).toEqual({
      externalId: 'GK-1',
      categoryId: 'gk',
      text: { en: 'Smallest?', ur: 'سب سے چھوٹا؟' },
      options: { en: ['Seychelles', 'Gambia'], ur: ['سیشلز', 'گیمبیا'] },
      correctIndex: 1,
      image: null,
      active: true,
      sourceRow: 2,
    })
    expect(r.questions[1]!.externalId).toBeNull()
    expect(r.questions[1]!.sourceRow).toBe(3)
  })

  it('cleans invisible characters and line breaks and trims', () => {
    const r = run([
      withCell(2, '  Smal\u200Blest\u200F?\r\n\n  really  '),
      withCell(1, ' GENERAL knowledge \uFEFF', withCell(0, '')),
    ])
    expect(r.problems).toEqual([])
    expect(r.questions[0]!.text.en).toBe('Smallest? really')
    expect(r.questions[1]!.categoryId).toBe('gk')
  })

  describe('keeps joiners inside question and option text (C4)', () => {
    const zwnj = 'خوش\u200Cقسمت'
    const zwj = 'ک\u200Dر'

    it('keeps U+200C and U+200D between characters in every language, question and options', () => {
      const r = run([
        withCell(
          2,
          'a\u200Cb\u200Dc',
          withCell(3, zwnj, withCell(5, 'x\u200Dy', withCell(7, zwj, withCell(8, zwnj)))),
        ),
      ])
      expect(r.problems).toEqual([])
      const q = r.questions[0]!
      expect(q.text).toEqual({ en: 'a\u200Cb\u200Dc', ur: zwnj })
      expect(q.options.en![1]).toBe('x\u200Dy')
      expect(q.options.ur).toEqual([zwj, zwnj])
    })

    it('still removes joiners at the start or end of a text cell, after trimming', () => {
      const r = run([
        withCell(
          2,
          ' \u200C\u200D Hello\u200D\u200C ',
          withCell(5, '\u200DGambia\u200C', withCell(3, ' \u200C' + zwnj + '\u200D ')),
        ),
      ])
      expect(r.problems).toEqual([])
      const q = r.questions[0]!
      expect(q.text).toEqual({ en: 'Hello', ur: zwnj })
      expect(q.options.en![1]).toBe('Gambia')
    })

    it('removes the other invisible characters from text cells too', () => {
      const r = run([withCell(2, 'a\u200Bb\uFEFFc\u2060d\u200Ee\u200Ff\u200Cg')])
      expect(r.questions[0]!.text.en).toBe('abcdef\u200Cg')
    })

    it('counts a text or option cell of only joiners and spaces as empty', () => {
      expect(codes(run([withCell(2, ' \u200C \u200D ')]))).toEqual([
        ['missing_question_text@question_en'],
      ])
      expect(codes(run([withCell(5, '\u200D \u200C')]))[0]).toContain('too_few_options@option_a_en')
    })

    it('still strips joiners everywhere in the other columns', () => {
      const r = run([
        withCell(
          0,
          'GK\u200C-\u200D1',
          withCell(1, 'General\u200D Knowledge', withCell(10, 'B\u200C')),
        ),
      ])
      expect(r.problems).toEqual([])
      expect(r.questions[0]!.externalId).toBe('GK-1')
      expect(r.questions[0]!.categoryId).toBe('gk')
      expect(r.questions[0]!.correctIndex).toBe(1)
    })
  })

  it('supports fixed values for any field', () => {
    const r = buildImport({
      headers,
      rows: [withCell(1, '')],
      mapping: { ...mapping, category: { fixed: 'General Knowledge' } },
      languages,
      correctFormat: 'letter',
      categoryMap,
    })
    expect(r.problems).toEqual([])
    expect(r.questions[0]!.categoryId).toBe('gk')
  })

  it('reports category errors', () => {
    expect(codes(run([withCell(1, ''), withCell(1, 'Nope')]))).toEqual([
      ['missing_category@category'],
      ['unknown_category@category'],
    ])
    expect(run([withCell(1, 'Nope')]).problems[0]!.row).toBe(2)
  })

  it('does not treat prototype names as categories', () => {
    expect(codes(run([withCell(1, 'constructor')]))).toEqual([['unknown_category@category']])
  })

  it('reports missing question text per language', () => {
    expect(codes(run([withCell(2, ''), withCell(3, ' ')]))).toEqual([
      ['missing_question_text@question_en'],
      ['missing_question_text@question_ur'],
    ])
  })

  it('reports option gaps and too few options', () => {
    // en: a, '', c -> gap at b; ur has two options -> count mismatch is also reported
    const gap = run([withCell(5, '', withCell(6, 'Rwanda'))])
    expect(codes(gap)).toEqual([['option_gap@option_b_en', 'option_count_mismatch']])
    const few = run([withCell(5, '', withCell(8, ''))])
    expect(codes(few)).toEqual([
      [
        'too_few_options@option_a_ur',
        'too_few_options@option_a_en',
        'correct_out_of_range@correct_option',
      ],
    ])
    const one = run([withCell(4, '', withCell(7, ''))])
    expect(codes(one)).toEqual([['option_gap@option_a_ur', 'option_gap@option_a_en']])
  })

  it('reports option_count_mismatch between languages', () => {
    const r = run([withCell(6, 'Rwanda')])
    expect(codes(r)).toEqual([['option_count_mismatch']])
    expect(r.problems[0]!.errors[0]).toEqual({ code: 'option_count_mismatch' })
  })

  it('reports duplicate options on the later option, case-sensitively', () => {
    expect(codes(run([withCell(5, 'Seychelles')]))).toEqual([['duplicate_option@option_b_en']])
    expect(run([withCell(5, 'seychelles')]).problems).toEqual([])
  })

  it('validates the correct answer in letter format', () => {
    expect(
      codes(run([withCell(10, ''), withCell(10, 'G'), withCell(10, '7'), withCell(10, 'x')])),
    ).toEqual([
      ['missing_correct@correct_option'],
      ['correct_invalid@correct_option'],
      ['correct_invalid@correct_option'],
      ['correct_invalid@correct_option'],
    ])
    expect(codes(run([withCell(10, 'D')]))).toEqual([['correct_out_of_range@correct_option']])
    expect(run([withCell(10, ' a ')]).questions[0]!.correctIndex).toBe(0)
    expect(run([withCell(10, 'c')]).problems[0]!.errors[0]!.code).toBe('correct_out_of_range')
  })

  it('validates the correct answer in number format', () => {
    const r = run([withCell(10, '2'), withCell(10, '3'), withCell(10, '7'), withCell(10, 'B')], {
      correctFormat: 'number',
    })
    expect(r.questions.map((q) => q.correctIndex)).toEqual([1])
    expect(codes(r)).toEqual([
      ['correct_out_of_range@correct_option'],
      ['correct_invalid@correct_option'],
      ['correct_invalid@correct_option'],
    ])
  })

  it('matches the correct answer by option text in the chosen language, case-insensitively', () => {
    const r = run([withCell(10, ' gambia '), withCell(10, 'Rwanda'), withCell(10, 'گیمبیا')], {
      correctFormat: 'text',
      correctTextLang: 'en',
    })
    expect(r.questions.map((q) => q.correctIndex)).toEqual([1])
    expect(codes(r)).toEqual([
      ['correct_text_not_found@correct_option'],
      ['correct_text_not_found@correct_option'],
    ])
    const ur = run([withCell(10, 'گیمبیا')], { correctFormat: 'text', correctTextLang: 'ur' })
    expect(ur.questions[0]!.correctIndex).toBe(1)
  })

  it('matches a text answer ignoring U+200C/U+200D on both sides; stored options keep them (C4)', () => {
    const opt = 'خوش\u200Cقسمت'
    for (const answer of [opt, 'خوشقسمت', 'خوش\u200Dقسمت']) {
      const r = run([withCell(7, 'ک', withCell(8, opt, withCell(10, answer)))], {
        correctFormat: 'text',
        correctTextLang: 'ur',
      })
      expect(r.problems).toEqual([])
      expect(r.questions[0]!.correctIndex).toBe(1)
      expect(r.questions[0]!.options.ur![1]).toBe(opt)
    }
    // an option typed without the joiner matches an answer that has it
    const r = run([withCell(7, 'ک', withCell(8, 'خوشقسمت', withCell(10, opt)))], {
      correctFormat: 'text',
      correctTextLang: 'ur',
    })
    expect(r.questions[0]!.correctIndex).toBe(1)
    expect(r.questions[0]!.options.ur![1]).toBe('خوشقسمت')
  })

  it('validates ids and detects duplicates on the later row', () => {
    const r = run([
      withCell(0, 'bad id!'),
      withCell(0, 'GK-1'),
      withCell(0, 'GK-1'),
      withCell(0, 'x'.repeat(101)),
    ])
    expect(codes(r)).toEqual([
      ['invalid_id@question_id'],
      ['duplicate_id@question_id'],
      ['invalid_id@question_id'],
    ])
    expect(r.questions).toHaveLength(1)
    expect(r.problems.map((p) => p.row)).toEqual([2, 4, 5])
  })

  it('reports over-long text, options and image against the server limits', () => {
    const tooLong = (col: number, n: number) => withCell(col, 'x'.repeat(n))
    const r = run([
      tooLong(2, 2001),
      tooLong(2, 2000),
      tooLong(5, 501),
      tooLong(5, 500),
      tooLong(11, 1001),
      tooLong(11, 1000),
    ])
    expect(codes(r)).toEqual([
      ['text_too_long@question_en'],
      ['option_too_long@option_b_en'],
      ['image_too_long@image'],
    ])
    expect(r.problems.map((p) => p.row)).toEqual([2, 4, 6])
    expect(r.questions).toHaveLength(3)
  })

  it('rejects ids Firestore reserves: ., .. and __x__', () => {
    const r = run([
      withCell(0, '.'),
      withCell(0, '..'),
      withCell(0, '__x__'),
      withCell(0, '_x_'),
      withCell(0, 'a.b'),
      withCell(0, '...'),
    ])
    expect(codes(r).slice(0, 3)).toEqual([
      ['invalid_id@question_id'],
      ['invalid_id@question_id'],
      ['invalid_id@question_id'],
    ])
    expect(r.questions.map((q) => q.externalId)).toEqual(['_x_', 'a.b', '...'])
    expect(isValidQuestionId('__x__')).toBe(false)
    expect(isValidQuestionId('a_b')).toBe(true)
  })

  it('parses active values', () => {
    const vals = ['', 'YES', 'true', '1', 'Y', 'no', 'False', '0', 'n', 'maybe']
    const r = run(vals.map((v, i) => withCell(12, v, withCell(0, `id${i}`))))
    expect(r.questions.map((q) => q.active)).toEqual([
      true,
      true,
      true,
      true,
      true,
      false,
      false,
      false,
      false,
    ])
    expect(codes(r)).toEqual([['invalid_active@active']])
  })

  it('keeps the image as given and null when empty', () => {
    const r = run([withCell(11, ' https://x.test/a.png '), good])
    expect(r.questions.map((q) => q.image)).toEqual(['https://x.test/a.png', null])
  })

  it('collects all errors of one row and yields no question for it', () => {
    const r = run([withCell(1, '', withCell(2, '', withCell(10, 'Z')))])
    expect(r.questions).toEqual([])
    expect(codes(r)).toEqual([
      [
        'missing_category@category',
        'missing_question_text@question_en',
        'correct_invalid@correct_option',
      ],
    ])
  })

  it('treats unmapped fields as empty, and short rows as empty cells', () => {
    const r = buildImport({
      headers: ['q'],
      rows: [['only a question']],
      mapping: { question_en: { column: 0 } },
      languages: ['en'],
      correctFormat: 'letter',
      categoryMap: {},
    })
    expect(r.questions).toEqual([])
    expect(r.problems[0]!.errors.map((e) => e.code)).toEqual([
      'missing_category',
      'too_few_options',
      'missing_correct',
    ])
  })

  it('imports a single-language file with up to six options', () => {
    const r = buildImport({
      headers: ['c', 'q', 'a', 'b', 'c', 'd', 'e', 'f', 'k'],
      rows: [['x', 'Q?', '1', '2', '3', '4', '5', '6', '6']],
      mapping: {
        category: { column: 0 },
        question_ro: { column: 1 },
        option_a_ro: { column: 2 },
        option_b_ro: { column: 3 },
        option_c_ro: { column: 4 },
        option_d_ro: { column: 5 },
        option_e_ro: { column: 6 },
        option_f_ro: { column: 7 },
        correct_option: { column: 8 },
      },
      languages: ['ro'],
      correctFormat: 'number',
      categoryMap: { x: 'cx' },
    })
    expect(r.problems).toEqual([])
    expect(r.questions[0]!.options.ro).toHaveLength(6)
    expect(r.questions[0]!.correctIndex).toBe(5)
  })
})

describe('cleanTextCell (C4)', () => {
  it('keeps inner joiners, drops edge joiners and other invisibles, empties joiner-only text', () => {
    expect(cleanTextCell(' \u200Cخوش\u200Cقسمت\u200D ')).toBe('خوش\u200Cقسمت')
    expect(cleanTextCell('a\u200Bb\u2060c\uFEFFd\u200Ee\u200F')).toBe('abcde')
    expect(cleanTextCell(' \u200C \u200D ')).toBe('')
    expect(cleanTextCell(null)).toBe('')
  })

  it('folds line breaks unless told not to', () => {
    expect(cleanTextCell('a \n b')).toBe('a b')
    expect(cleanTextCell(' a\nb ', false)).toBe('a\nb')
  })
})
