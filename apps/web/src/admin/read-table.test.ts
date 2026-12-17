import { describe, expect, it } from 'vitest'
import { FileReadError, readTable, tableFromRows } from './read-table.js'

const file = (name: string, content: BlobPart) => new File([content], name)
const code = async (p: Promise<unknown>) => {
  try {
    await p
  } catch (e) {
    return (e as FileReadError).code
  }
  return null
}

describe('tableFromRows', () => {
  it('uses the first row as headers and drops empty rows', () => {
    expect(
      tableFromRows([
        ['a', 'b'],
        ['', ' '],
        ['1', '2'],
      ]),
    ).toEqual({
      headers: ['a', 'b'],
      rows: [['1', '2']],
    })
  })
  it('rejects a file with no rows', async () => {
    expect(() => tableFromRows([])).toThrow('empty_file')
    expect(() => tableFromRows([['', '']])).toThrow('empty_file')
  })
})

describe('readTable', () => {
  it('reads UTF-8 CSV with Urdu text, quotes and a BOM', async () => {
    const csv = '\uFEFFquestion_ur,option_a_ur\r\n"سوال، ایک",جواب\r\n'
    expect(await readTable(file('q.CSV', csv))).toEqual({
      headers: ['question_ur', 'option_a_ur'],
      rows: [['سوال، ایک', 'جواب']],
    })
  })

  it('rejects text that is not UTF-8', async () => {
    const latin1 = new Uint8Array([0x61, 0x2c, 0xe9, 0x0a, 0x31, 0x2c, 0xe9])
    expect(await code(readTable(file('q.csv', latin1)))).toBe('not_utf8')
  })

  it('rejects other file types and oversized files', async () => {
    expect(await code(readTable(file('q.txt', 'a')))).toBe('unsupported_file')
    expect(await code(readTable(file('q.xls', 'a')))).toBe('unsupported_file')
    const big = { name: 'q.csv', size: 11 * 1024 * 1024 } as File
    expect(await code(readTable(big))).toBe('file_too_big')
  })

  it('reads the first sheet of an .xlsx with every cell as text', async () => {
    const XLSX = await import('xlsx')
    const book = XLSX.utils.book_new()
    XLSX.utils.book_append_sheet(
      book,
      XLSX.utils.aoa_to_sheet([
        ['question_ur', 'correct_option', 'active'],
        ['افریقہ کا سب سے چھوٹا ملک؟', 2, true],
        ['', '', ''],
        ['دوسرا', '001', 'no'],
      ]),
      'First',
    )
    XLSX.utils.book_append_sheet(book, XLSX.utils.aoa_to_sheet([['ignored']]), 'Second')
    const bytes = XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer
    const table = await readTable(file('bank.xlsx', bytes))
    expect(table.headers).toEqual(['question_ur', 'correct_option', 'active'])
    expect(table.rows).toEqual([
      ['افریقہ کا سب سے چھوٹا ملک؟', '2', 'TRUE'],
      ['دوسرا', '001', 'no'],
    ])
  })
})
