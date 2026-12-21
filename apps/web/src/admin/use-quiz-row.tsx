import { useCallback, useEffect, useState } from 'preact/hooks'
import { doc, getDoc } from 'firebase/firestore'
import { firestore } from './firebase.js'
import { toQuizRow, type QuizRow } from './quiz-doc.js'

export type QuizLoad = QuizRow | 'missing' | 'error' | null

/** How long to wait before the one automatic retry of a permission-denied read (a token refresh in flight). */
export const PERMISSION_RETRY_MS = 1500

/**
 * Reads the quiz document. "missing" only when the document does not exist, or when a second read
 * (after a short wait, so a session refresh can finish) is still permission-denied. Any other
 * failure is "error": the page shows it with a Retry button instead of a wrong "not found".
 */
export function useQuizRow(quizId: string): { quiz: QuizLoad; retry: () => void } {
  const [quiz, setQuiz] = useState<QuizLoad>(null)
  const [attempt, setAttempt] = useState(0)
  const retry = useCallback(() => {
    setQuiz(null)
    setAttempt((n) => n + 1)
  }, [])

  useEffect(() => {
    let live = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const read = (again: boolean) => {
      getDoc(doc(firestore, 'quizzes', quizId))
        .then((s) => live && setQuiz(s.exists() ? toQuizRow(s.id, s.data()) : 'missing'))
        .catch((err: unknown) => {
          if (!live) return
          const code = (err as { code?: string } | null)?.code
          if (code === 'permission-denied' || code === 'firestore/permission-denied') {
            if (again) timer = setTimeout(() => read(false), PERMISSION_RETRY_MS)
            else setQuiz('missing')
          } else setQuiz('error')
        })
    }
    read(true)
    return () => {
      live = false
      if (timer) clearTimeout(timer)
    }
  }, [quizId, attempt])

  return { quiz, retry }
}

export function QuizNotFound() {
  return (
    <p role="alert" class="error">
      Quiz not found, or it belongs to someone else.
    </p>
  )
}

export function QuizLoadError({ onRetry }: { onRetry: () => void }) {
  return (
    <p role="alert" class="error">
      Could not load the quiz. Check your connection and try again.{' '}
      <button type="button" onClick={onRetry}>
        Retry
      </button>
    </p>
  )
}
