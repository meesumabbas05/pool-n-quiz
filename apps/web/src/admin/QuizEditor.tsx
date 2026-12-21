import { createQuiz, updateQuiz } from './api.js'
import { QuizLoadError, QuizLoading, QuizNotFound, useQuizRow } from './use-quiz-row.js'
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
  const { quiz: row, retry, stalled } = useQuizRow(quizId)

  return (
    <section>
      <h1>Edit quiz</h1>
      {row === null ? (
        <QuizLoading stalled={stalled} onRetry={retry} />
      ) : row === 'missing' ? (
        <QuizNotFound />
      ) : row === 'error' ? (
        <QuizLoadError onRetry={retry} />
      ) : (
        <QuizForm
          key={row.id}
          mode="edit"
          initial={row.config}
          locked={row.locked}
          onSave={(config) => updateQuiz(row.id, config).then(() => undefined)}
        />
      )}
      {row !== null && row !== 'missing' && row !== 'error' && (
        <QuizAdminsCard quizId={row.id} uid={uid} />
      )}
      <p>
        <a href="/admin" onClick={link}>
          Back to quizzes
        </a>
      </p>
    </section>
  )
}
