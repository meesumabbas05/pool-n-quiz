// Export of the results view as XLSX (SheetJS, loaded on demand) and the file names (Stage F, F4, F5.2).
import { RESULT_COLUMNS, type ResultRow } from '@quiz/shared'

export type Cell = string | number

/**
 * The same columns as `resultsCsv`, as a grid of cells. Text stays real text (no formula-guard
 * apostrophe: a sheet cell of type string is never evaluated) and numbers stay numbers.
 */
export function resultsSheet(rows: ResultRow[], windowLabels: Record<string, string>): Cell[][] {
  const grid: Cell[][] = [[...RESULT_COLUMNS]]
  for (const r of rows) {
    const label =
      r.windowId === null
        ? ''
        : Object.hasOwn(windowLabels, r.windowId)
          ? windowLabels[r.windowId]!
          : r.windowId
    grid.push([
      r.rank === null ? '' : r.rank,
      r.name,
      r.fatherName,
      r.phoneNorm,
      r.language,
      label,
      r.score,
      r.correctCount,
      r.wrongCount,
      r.unansweredCount,
      r.timeTakenSec,
      r.tabSwitchCount,
      Math.round(r.tabAwayMs / 1000),
      r.flags.join('; '),
      r.isRedo ? 'yes' : 'no',
      r.disqualifiedReason ?? '',
      r.submissionId ?? '',
      r.dob ?? '',
      r.age === null ? '' : r.age,
      r.ageCheck ?? '',
    ])
  }
  return grid
}

const PHONE_COLUMN = RESULT_COLUMNS.indexOf('phone')

/** An .xlsx workbook with one sheet "Results". The phone column is text, so Excel shows no 9.23E+11. */
export async function resultsXlsx(
  rows: ResultRow[],
  windowLabels: Record<string, string>,
): Promise<Uint8Array> {
  // Same dynamic import as the question import: SheetJS never enters the candidate bundle.
  const XLSX = await import('xlsx')
  const grid = resultsSheet(rows, windowLabels)
  const sheet = XLSX.utils.aoa_to_sheet(grid)
  for (let r = 1; r < grid.length; r++) {
    const cell = sheet[XLSX.utils.encode_cell({ r, c: PHONE_COLUMN })]
    if (cell) {
      cell.t = 's'
      cell.z = '@'
    }
  }
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, 'Results')
  return new Uint8Array(XLSX.write(book, { type: 'array', bookType: 'xlsx' }) as ArrayBuffer)
}

export function exportFileName(
  slug: string,
  scope: 'view' | 'shortlist',
  ext: 'csv' | 'xlsx',
): string {
  return `results-${slug}${scope === 'shortlist' ? '-shortlist' : ''}.${ext}`
}
