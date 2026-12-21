import { useCallback, useEffect, useRef, useState } from 'preact/hooks'
import { doc, onSnapshot } from 'firebase/firestore'
import { firestore } from './firebase.js'
import { toQuizRow, type QuizRow } from './quiz-doc.js'

export type QuizLoad = QuizRow | 'missing' | 'error' | null
export type DocLoad<T> = T | 'missing' | 'error' | null

/** How long to wait before the one automatic retry of a permission-denied read (a token refresh in flight). */
export const PERMISSION_RETRY_MS = 1500
/** After this long without any answer the page says it is still connecting and offers Retry. */
export const STALL_MS = 10_000

type DocSnap = {
  exists(): boolean
  id: string
  data(): Record<string, unknown> | undefined
  metadata: { fromCache: boolean }
}

/**
 * Watches the quiz document (onSnapshot, which waits for a slow connection and recovers by itself).
 * "missing" only for a server-confirmed missing document, or when a second subscription (after a
 * short wait, so a session refresh can finish) is still permission-denied. A cached "does not
 * exist" keeps loading. Any other failure is "error": the page shows it with a Retry button.
 * The state resets to loading when quizId changes; `stalled` turns true after STALL_MS of loading.
 */
export function useQuizDoc<T>(
  quizId: string,
  project: (id: string, data: Record<string, unknown>) => T,
): { quiz: DocLoad<T>; retry: () => void; stalled: boolean } {
  const [quiz, setQuiz] = useState<DocLoad<T>>(null)
  const [stalled, setStalled] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const projectRef = useRef(project)
  projectRef.current = project
  const retry = useCallback(() => setAttempt((n) => n + 1), [])

  useEffect(() => {
    setQuiz(null)
    setStalled(false)
    let timer: ReturnType<typeof setTimeout> | undefined
    let off: (() => void) | undefined
    let live = true
    const stall = setTimeout(() => live && setStalled(true), STALL_MS)
    const subscribe = (again: boolean) => {
      off = onSnapshot(
        doc(firestore, 'quizzes', quizId),
        { includeMetadataChanges: true },
        (s: DocSnap) => {
          if (!live) return
          try {
            const d = s.data()
            if (s.exists() && d) setQuiz(projectRef.current(s.id, d))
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
      clearTimeout(stall)
      if (timer) clearTimeout(timer)
      off?.()
    }
  }, [quizId, attempt])

  return { quiz, retry, stalled }
}

/** The quiz as a QuizRow (config etc.): Edit, Questions, Import and Results. */
export function useQuizRow(quizId: string) {
  return useQuizDoc<QuizRow>(quizId, toQuizRow)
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

/** "Loading…", or after a stall "Still connecting…" with Retry. */
export function QuizLoading({ stalled, onRetry }: { stalled: boolean; onRetry: () => void }) {
  if (!stalled) return <p>Loading…</p>
  return (
    <p role="status">
      Still connecting… The connection is slow.{' '}
      <button type="button" onClick={onRetry}>
        Retry
      </button>
    </p>
  )
}
