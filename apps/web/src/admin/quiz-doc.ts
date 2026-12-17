import type { QuizConfig } from '@quiz/shared'

/** A quizzes/{id} document as the admin screens use it. */
export type QuizRow = {
  id: string
  config: QuizConfig
  archived: boolean
  locked: boolean
  createdAtMs: number
}

type TimestampLike = { toMillis(): number } | null | undefined

/** Converts raw Firestore document data (Timestamps and all) into a QuizRow. */
export function toQuizRow(id: string, data: Record<string, unknown>): QuizRow {
  const ts = (v: unknown) => (v as TimestampLike)?.toMillis?.() ?? 0
  const config: QuizConfig = {
    title: data.title as string,
    slug: data.slug as string,
    durationSec: data.durationSec as number,
    questionsPerAttempt: data.questionsPerAttempt as number,
    categories: data.categories as QuizConfig['categories'],
    languages: data.languages as QuizConfig['languages'],
    marksPerQuestion: data.marksPerQuestion as number,
    negativeMarking: data.negativeMarking as QuizConfig['negativeMarking'],
    rules: data.rules as QuizConfig['rules'],
    display: {
      ...(data.display as QuizConfig['display']),
      tabWarningText: (data.display as QuizConfig['display'])?.tabWarningText ?? {},
    },
  }
  return {
    id,
    config,
    archived: data.archived === true,
    locked: data.lockedAt != null,
    createdAtMs: ts(data.createdAt),
  }
}
