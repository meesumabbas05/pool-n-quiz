import { textAttrs } from '../script.js'
import { useEffect, useState } from 'preact/hooks'
import { collection, onSnapshot, query, where } from 'firebase/firestore'
import { archiveQuiz, duplicateQuiz } from './api.js'
import { messageFor } from './quiz-form.js'
import { firestore } from './firebase.js'
import { mergeQuizRows, toQuizRow, type QuizRow } from './quiz-doc.js'
import { link } from '../router.js'

export function QuizList({ uid }: { uid: string }) {
  // Two queries, merged: quizzes the user created and quizzes they were added to as a co-admin.
  const [owned, setOwned] = useState<QuizRow[] | null>(null)
  const [shared, setShared] = useState<QuizRow[] | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const toRows = (snap: { docs: { id: string; data(): Record<string, unknown> }[] }) =>
      snap.docs.map((d) => toQuizRow(d.id, d.data()))
    const fail = () => setError('Could not load your quizzes.')
    const quizzes = collection(firestore, 'quizzes')
    const stopOwned = onSnapshot(
      query(quizzes, where('ownerUid', '==', uid)),
      (s) => setOwned(toRows(s)),
      fail,
    )
    const stopShared = onSnapshot(
      query(quizzes, where('adminUids', 'array-contains', uid)),
      (s) => setShared(toRows(s)),
      fail,
    )
    return () => {
      stopOwned()
      stopShared()
    }
  }, [uid])

  const rows = owned === null || shared === null ? null : mergeQuizRows(owned, shared)

  async function run(action: () => Promise<unknown>) {
    setError(null)
    try {
      await action()
    } catch (err) {
      const e = err as { code?: string; errors?: { code: string }[] }
      const code = e.errors?.[0]?.code ?? e.code ?? 'unknown'
      setError(code === 'unknown' ? 'Action failed. Try again.' : messageFor(code))
    }
  }

  function duplicate(row: QuizRow) {
    const slug = window.prompt('Link name (slug) for the copy:', `${row.config.slug}-copy`)
    if (slug) void run(() => duplicateQuiz(row.id, slug.trim()))
  }

  return (
    <section>
      <h1>Your quizzes</h1>
      <p>
        <a class="btn primary" href="/admin/quizzes/new" onClick={link}>
          Create quiz
        </a>
      </p>
      {error && (
        <p role="alert" class="error">
          {error}
        </p>
      )}
      {rows === null ? (
        <p class="adm-loading">
          <span class="adm-spin" aria-hidden="true" />
          Loading…
        </p>
      ) : rows.length === 0 ? (
        <p class="adm-empty">No quizzes yet.</p>
      ) : (
        <ul class="quiz-list">
          {rows.map((r) => (
            <li key={r.id}>
              <div class="row">
                <strong class="title" {...textAttrs(r.config.title)}>
                  {r.config.title}
                </strong>{' '}
                <code>/q/{r.config.slug}</code>
                {r.ownerUid !== uid && (
                  <span class="badge shared">
                    Shared with you{r.ownerEmail ? ` by ${r.ownerEmail}` : ''}
                  </span>
                )}
                {r.archived && <span class="badge"> Archived</span>}
                {r.locked && <span class="badge"> Locked</span>}
              </div>
              <div class="acts">
                <a href={`/admin/quizzes/${r.id}/edit`} onClick={link}>
                  Edit
                </a>{' '}
                <a href={`/admin/quizzes/${r.id}/questions`} onClick={link}>
                  Questions
                </a>{' '}
                <a href={`/admin/quizzes/${r.id}/link`} onClick={link}>
                  Link and QR
                </a>{' '}
                <a href={`/admin/quizzes/${r.id}/results`} onClick={link}>
                  Results
                </a>{' '}
                <button type="button" onClick={() => duplicate(r)}>
                  Duplicate
                </button>{' '}
                {r.ownerUid === uid && (
                  <button type="button" onClick={() => run(() => archiveQuiz(r.id, !r.archived))}>
                    {r.archived ? 'Unarchive' : 'Archive'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
