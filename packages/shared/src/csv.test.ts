import { describe, expect, it } from 'vitest'
import { parseCsv, problemRowsCsv } from './csv.js'

describe('parseCsv', () => {
  it('parses simple rows with LF and CRLF endings', () => {
    expect(parseCsv('a,b\n1,2\r\n3,4')).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ])
  })

  it('handles quoted fields with commas, escaped quotes and line breaks', () => {
    expect(parseCsv('a,b\n"x, y","he said ""hi"""\n"line1\nline2",z\n')).toEqual([
      ['a', 'b'],
      ['x, y', 'he said "hi"'],
      ['line1\nline2', 'z'],
    ])
    expect(parseCsv('"a\r\nb",c')).toEqual([['a\r\nb', 'c']])
  })

  it('removes a leading UTF-8 BOM', () => {
    expect(parseCsv('\uFEFFquestion_en,x\n1,2')[0]).toEqual(['question_en', 'x'])
  })

  it('drops completely empty rows, keeps others unmodified', () => {
    expect(parseCsv('a,b\n\n , \n,\n 1 ,2\n\n')).toEqual([
      ['a', 'b'],
      [' 1 ', '2'],
    ])
  })

  it('keeps empty cells and handles a missing final newline', () => {
    expect(parseCsv('a,,c\n,,x')).toEqual([
      ['a', '', 'c'],
      ['', '', 'x'],
    ])
  })

  it('keeps Urdu text intact', () => {
    expect(parseCsv('سوال,جواب\n"افریقہ، ملک",A')).toEqual([
      ['سوال', 'جواب'],
      ['افریقہ، ملک', 'A'],
    ])
  })

  it('returns [] for empty input and tolerates an unterminated quote', () => {
    expect(parseCsv('')).toEqual([])
    expect(parseCsv('a,"b')).toEqual([['a', 'b']])
  })
})

describe('problemRowsCsv', () => {
  const headers = ['id', 'text']
  const rows = [
    ['1', 'ok'],
    ['2', 'bad, "quoted"'],
    ['3', 'line\nbreak'],
  ]

  it('writes header + errors column and the problem rows in row order with CRLF', () => {
    const out = problemRowsCsv(headers, rows, [
      { row: 4, errors: [{ code: 'missing_correct' }] },
      { row: 3, errors: [{ code: 'unknown_category', field: 'category' }, { code: 'option_gap' }] },
    ])
    expect(out).toBe(
      'id,text,errors\r\n2,"bad, ""quoted""",unknown_category; option_gap\r\n3,"line\nbreak",missing_correct',
    )
    expect(out.charCodeAt(0)).not.toBe(0xfeff)
  })

  it('round-trips through parseCsv', () => {
    const out = problemRowsCsv(headers, rows, [{ row: 3, errors: [{ code: 'x' }, { code: 'y' }] }])
    expect(parseCsv(out)).toEqual([
      ['id', 'text', 'errors'],
      ['2', 'bad, "quoted"', 'x; y'],
    ])
  })

  it('outputs only the header when there are no problems', () => {
    expect(problemRowsCsv(headers, rows, [])).toBe('id,text,errors')
  })
})
