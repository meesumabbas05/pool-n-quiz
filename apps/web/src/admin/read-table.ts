// Reads an uploaded .csv (UTF-8) or .xlsx file into headers + rows of text (Stage C, C3).
// SheetJS is imported dynamically so it lands in its own lazily loaded chunk, never in the
// candidate bundle and not even in the rest of the admin chunk.
import { cleanCell, parseCsv } from '@quiz/shared'

export type Table = { headers: string[]; rows: string[][] }

export const MAX_FILE_BYTES = 10 * 1024 * 1024

export class FileReadError extends Error {
  constructor(readonly code: string) {
    super(code)
  }
}

/** First row becomes the headers; completely empty rows are dropped. */
export function tableFromRows(all: string[][]): Table {
  const rows = all
    .map((r) => r.map((c) => String(c ?? '')))
    .filter((r) => r.some((c) => cleanCell(c) !== ''))
  if (rows.length === 0) throw new FileReadError('empty_file')
  const [headers, ...data] = rows as [string[], ...string[][]]
  return { headers, rows: data }
}

async function xlsxRows(buffer: ArrayBuffer): Promise<string[][]> {
  const XLSX = await import('xlsx')
  const book = XLSX.read(buffer, { type: 'array' })
  const name = book.SheetNames[0]
  const sheet = name ? book.Sheets[name] : undefined
  if (!sheet) throw new FileReadError('empty_file')
  // header: 1 = array of arrays; raw: false = every cell as its displayed text.
  const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: false, defval: '' })
  return rows.map((r) => r.map((c) => String(c ?? '')))
}

export async function readTable(file: File): Promise<Table> {
  const name = file.name.toLowerCase()
  const isCsv = name.endsWith('.csv')
  const isXlsx = name.endsWith('.xlsx')
  if (!isCsv && !isXlsx) throw new FileReadError('unsupported_file')
  if (file.size > MAX_FILE_BYTES) throw new FileReadError('file_too_big')
  let buffer: ArrayBuffer
  try {
    buffer = await file.arrayBuffer()
  } catch {
    throw new FileReadError('read_failed')
  }
  if (isCsv) {
    let text: string
    try {
      text = new TextDecoder('utf-8', { fatal: true }).decode(buffer)
    } catch {
      throw new FileReadError('not_utf8')
    }
    return tableFromRows(parseCsv(text))
  }
  try {
    return tableFromRows(await xlsxRows(buffer))
  } catch (err) {
    throw err instanceof FileReadError ? err : new FileReadError('read_failed')
  }
}
