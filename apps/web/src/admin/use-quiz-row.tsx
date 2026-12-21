import { useCallback, useEffect, useState } from 'preact/hooks'
import { doc, onSnapshot } from 'firebase/firestore'
import { firestore } from './firebase.js'
import { toQuizRow, type QuizRow } from './quiz-doc.js'

export type QuizLoad = QuizRow | 'missing' | 'error' | null

/** How long to wait before the one automatic retry of a permission-denied read (a token refresh in flight). */
export const PERMISSION_RETRY_MS = 1500

/**
 * Watches the quiz document (onSnapshot). "missing" only when the document does not exist, or when a second read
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
    let timer: ReturnType<typeof setTimeout> | undefined
    let off: (() => void) | undefined
    let live = true
    // onSnapshot waits for the connection (a slow network is not an error) and recovers by itself.
    const subscribe = (again: boolean) => {
      off = onSnapshot(
        doc(firestore, 'quizzes', quizId),
        { includeMetadataChanges: true },
        (s) => {
          if (!live) return
          try {
            if (s.exists()) setQuiz(toQuizRow(s.id, s.data()))
            // A cached "does not exist" (offline, nothing cached yet) is not an answer: keep loading
            // until the server confirms it.
            else if (!s.metadata.fromCache) setQuiz('missing')
          } catch {
            setQuiz('error')
          }
        },
        (err: unknown) => {
          if (!live) return
          const code = (err as { code?: string } | null)?.code
          if (code === 'permission-denied' || code === 'firestore/permission-denied') {
            if (again) timer = setTimeout(() => subscribe(false), PERMISSION_RETRY_MS)
            else setQuiz('missing')
          } else setQuiz('error')
        },
      )
    }
    subscribe(true)
    return () => {
      live = false
      if (timer) clearTimeout(timer)
      off?.()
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
