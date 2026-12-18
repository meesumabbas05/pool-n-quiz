import { useEffect, useState } from 'preact/hooks'
import { doc, getDoc } from 'firebase/firestore'
import { createQuiz, updateQuiz } from './api.js'
import { firestore } from './firebase.js'
import { toQuizRow, type QuizRow } from './quiz-doc.js'
import { defaultConfig } from './quiz-form.js'
import { QuizForm } from './QuizForm.js'
import { QuizAdminsCard } from './QuizAdmins.js'
import { link, navigate } from '../router.js'

export function NewQuiz() {
  return (
    <section>
      <h1>New quiz</h1>
      <QuizForm
        mode="create"
        initial={defaultConfig()}
        locked={false}
        onSave={async (config) => {
          await createQuiz(config)
          navigate('/admin')
        }}
      />
      <p>
        <a href="/admin" onClick={link}>
          Back to quizzes
        </a>
      </p>
    </section>
  )
}

export function EditQuiz({ quizId, uid }: { quizId: string; uid: string }) {
  const [row, setRow] = useState<QuizRow | 'missing' | null>(null)

  useEffect(() => {
    let live = true
    getDoc(doc(firestore, 'quizzes', quizId))
      .then((s) => live && setRow(s.exists() ? toQuizRow(s.id, s.data()) : 'missing'))
      .catch(() => live && setRow('missing'))
    return () => {
      live = false
    }
  }, [quizId])

  return (
    <section>
      <h1>Edit quiz</h1>
      {row === null ? (
        <p>Loading…</p>
      ) : row === 'missing' ? (
        <p role="alert" class="error">
          Quiz not found, or it belongs to someone else.
        </p>
      ) : (
        <QuizForm
          key={row.id}
          mode="edit"
          initial={row.config}
          locked={row.locked}
          onSave={(config) => updateQuiz(row.id, config).then(() => undefined)}
        />
      )}
      {row !== null && row !== 'missing' && <QuizAdminsCard quizId={row.id} uid={uid} />}
      <p>
        <a href="/admin" onClick={link}>
          Back to quizzes
        </a>
      </p>
    </section>
  )
}
