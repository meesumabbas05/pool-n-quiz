// Question bank documents as the admin screens use them (pure; no Firebase imports).
import { bankWarnings, type Category, type Lang, type QuizConfig } from '@quiz/shared'

export type QuestionRow = {
  id: string
  externalId: string
  categoryId: string
  text: Partial<Record<Lang, string>>
  options: Partial<Record<Lang, string[]>>
  correctIndex: number
  image: string | null
  active: boolean
  importBatchId: string | null
}

export type BatchRow = {
  id: string
  fileName: string
  rowsTotal: number
  rowsImported: number
  problemCount: number
  created: number
  updated: number
  undone: boolean
  createdAtMs: number
}

type TimestampLike = { toMillis(): number } | null | undefined

/** Converts a questions/{id} document into a QuestionRow, tolerating missing fields. */
export function toQuestionRow(id: string, d: Record<string, unknown>): QuestionRow {
  return {
    id,
    externalId: typeof d.externalId === 'string' ? d.externalId : id,
    categoryId: typeof d.categoryId === 'string' ? d.categoryId : '',
    text: (d.text as QuestionRow['text']) ?? {},
    options: (d.options as QuestionRow['options']) ?? {},
    correctIndex: typeof d.correctIndex === 'number' ? d.correctIndex : 0,
    image: typeof d.image === 'string' ? d.image : null,
    active: d.active !== false,
    importBatchId: typeof d.importBatchId === 'string' ? d.importBatchId : null,
  }
}

/** Converts an importBatches/{id} document (ids only) into a BatchRow. */
export function toBatchRow(id: string, d: Record<string, unknown>): BatchRow {
  const len = (v: unknown) => (Array.isArray(v) ? v.length : 0)
  return {
    id,
    fileName: typeof d.fileName === 'string' ? d.fileName : '',
    rowsTotal: typeof d.rowsTotal === 'number' ? d.rowsTotal : 0,
    rowsImported: typeof d.rowsImported === 'number' ? d.rowsImported : 0,
    problemCount: typeof d.problemCount === 'number' ? d.problemCount : 0,
    created: len(d.createdIds),
    updated: len(d.updatedIds),
    undone: d.undone === true,
    createdAtMs: ((d.createdAt as TimestampLike)?.toMillis?.() ?? 0) as number,
  }
}

export type BankPanelRow = {
  category: Category
  active: number
  inactive: number
  needed: number
  warning: boolean
}

/**
 * FR-3: per category, the active bank size against count x names-per-phone (the most
 * attempts one phone can have automatically). Warnings come from shared `bankWarnings`.
 */
export function bankPanel(
  config: Pick<QuizConfig, 'categories' | 'rules'>,
  questions: Pick<QuestionRow, 'categoryId' | 'active'>[],
): BankPanelRow[] {
  const sizes: Record<string, number> = {}
  const inactive: Record<string, number> = {}
  for (const q of questions) {
    if (q.active) sizes[q.categoryId] = (sizes[q.categoryId] ?? 0) + 1
    else inactive[q.categoryId] = (inactive[q.categoryId] ?? 0) + 1
  }
  const warned = new Set(
    bankWarnings(config.categories, sizes, config.rules.autoNamesPerPhone).map((w) => w.categoryId),
  )
  return config.categories.map((category) => ({
    category,
    active: sizes[category.id] ?? 0,
    inactive: inactive[category.id] ?? 0,
    needed: category.count * config.rules.autoNamesPerPhone,
    warning: warned.has(category.id),
  }))
}
