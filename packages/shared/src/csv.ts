// RFC 4180 CSV reading and writing for the question import (Stage C, C1).
import type { RowProblem } from './question-import.js'

/**
 * Parses CSV text into rows of cells. Comma separator, `"` quoting with `""` escapes
 * (quoted fields may hold commas and line breaks), CRLF or LF row ends. A leading UTF-8
 * BOM is removed; rows whose cells are all empty after trim are dropped. Cells are
 * otherwise returned unmodified. Never throws (an unterminated quote runs to the end).
 */
export function parseCsv(text: string): string[][] {
  const src = text.charCodeAt(0) === 0xfeff ? text.slice(1) : text
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let inQuotes = false
  let i = 0

  const endCell = () => {
    row.push(cell)
    cell = ''
  }
  const endRow = () => {
    endCell()
    if (row.some((c) => c.trim() !== '')) rows.push(row)
    row = []
  }

  while (i < src.length) {
    const ch = src[i]!
    if (inQuotes) {
      if (ch === '"') {
        if (src[i + 1] === '"') {
          cell += '"'
          i += 2
          continue
        }
        inQuotes = false
      } else {
        cell += ch
      }
      i++
      continue
    }
    if (ch === '"' && cell === '') {
      inQuotes = true
    } else if (ch === ',') {
      endCell()
    } else if (ch === '\r') {
      if (src[i + 1] === '\n') i++
      endRow()
    } else if (ch === '\n') {
      endRow()
    } else {
      cell += ch
    }
    i++
  }
  if (cell !== '' || row.length > 0 || inQuotes) endRow()
  return rows
}

/** RFC 4180 quoting: wraps a cell holding a comma, quote or line break and doubles its quotes. */
export function quote(cell: string): string {
  return /[",\r\n]/.test(cell) ? `"${cell.replace(/"/g, '""')}"` : cell
}

/**
 * CSV (no BOM, CRLF between rows, RFC 4180 quoting) of the header plus a last column
 * `errors`, then each problem row's original cells plus its error codes joined with `; `,
 * in row order. `problem.row` is the spreadsheet row number (header = 1).
 */
export function problemRowsCsv(
  headers: string[],
  rows: string[][],
  problems: RowProblem[],
): string {
  const picked = [...problems]
    .sort((a, b) => a.row - b.row)
    .map((p) => ({ cells: rows[p.row - 2] ?? [], codes: p.errors.map((e) => e.code).join('; ') }))
  // Short rows are padded and long rows widen the header, so the codes always sit in `errors`.
  const width = Math.max(headers.length, ...picked.map((p) => p.cells.length))
  const pad = (cells: string[]) => [...cells, ...Array<string>(width - cells.length).fill('')]
  const lines = [[...pad(headers), 'errors']]
  for (const p of picked) lines.push([...pad(p.cells), p.codes])
  return lines.map((l) => l.map(quote).join(',')).join('\r\n')
}
