import { PageHeading } from './PageHeading.js'
import { textAttrs } from '../script.js'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { collection, doc, getDoc, onSnapshot } from 'firebase/firestore'
import type { Lang } from '@quiz/shared'
import { saveQuestion, setQuestionActive, undoImportBatch } from './api.js'
import { toApiError } from './api-error.js'
import { BankPanel } from './BankPanel.js'
import { firestore } from './firebase.js'
import { QuestionEditor } from './QuestionEditor.js'
import { toBatchRow, toQuestionRow, type BatchRow, type QuestionRow } from './question-doc.js'
import { draftFromRow, emptyDraft, type QuestionDraft } from './question-form.js'
import { questionMessage } from './question-messages.js'
import { toQuizRow, type QuizRow } from './quiz-doc.js'
import { link } from '../router.js'

/** Question bank page: bank-size panel, questions by category, import batches with Undo. */
export function QuestionBank({ quizId }: { quizId: string }) {
  const [quiz, setQuiz] = useState<QuizRow | 'missing' | null>(null)
  const [questions, setQuestions] = useState<QuestionRow[] | null>(null)
  const [batches, setBatches] = useState<BatchRow[]>([])
  const [editing, setEditing] = useState<QuestionDraft | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)

  useEffect(() => {
    let live = true
    getDoc(doc(firestore, 'quizzes', quizId))
      .then((s) => live && setQuiz(s.exists() ? toQuizRow(s.id, s.data()) : 'missing'))
      .catch(() => live && setQuiz('missing'))
    const base = `quizzes/${quizId}`
    const offQ = onSnapshot(
      collection(firestore, `${base}/questions`),
      (snap) => setQuestions(snap.docs.map((d) => toQuestionRow(d.id, d.data()))),
      () => setQuestions([]),
    )
    const offB = onSnapshot(
      collection(firestore, `${base}/importBatches`),
      (snap) =>
        setBatches(
          snap.docs
            .map((d) => toBatchRow(d.id, d.data()))
            .sort((a, b) => b.createdAtMs - a.createdAtMs),
        ),
      () => setBatches([]),
    )
    return () => {
      live = false
      offQ()
      offB()
    }
  }, [quizId])

  const byCategory = useMemo(() => {
    const m = new Map<string, QuestionRow[]>()
    for (const q of questions ?? []) m.set(q.categoryId, [...(m.get(q.categoryId) ?? []), q])
    return m
  }, [questions])

  if (quiz === null) return <p>Loading…</p>
  if (quiz === 'missing') {
    return (
      <p role="alert" class="error">
        Quiz not found, or it belongs to someone else.
      </p>
    )
  }
  const { config } = quiz
  const languages: Lang[] = config.languages
  const firstLang = languages[0]!

  async function run(action: () => Promise<unknown>) {
    setMessage(null)
    setNotice(null)
    try {
      await action()
    } catch (err) {
      setMessage(questionMessage(toApiError(err).code))
    }
  }

  function undo(b: BatchRow) {
    if (
      !window.confirm(
        `Undo the import of ${b.fileName}? Its new questions are deleted and changed ones restored.`,
      )
    )
      return
    void run(async () => {
      const r = await undoImportBatch(quizId, b.id)
      setNotice(`Undone: ${r.deleted} deleted, ${r.restored} restored.`)
    })
  }

  return (
    <section>
      <PageHeading name="Questions" quizTitle={config.title} />
      <p>
        <a href={`/admin/quizzes/${quizId}/import`} onClick={link}>
          Import from CSV or Excel
        </a>{' '}
        ·{' '}
        <a href={`/admin/quizzes/${quizId}/edit`} onClick={link}>
          Quiz settings
        </a>
      </p>
      {message && (
        <p role="alert" class="error">
          {message}
        </p>
      )}
      {notice && <p role="status">{notice}</p>}
      <BankPanel config={config} questions={questions ?? []} />

      {editing ? (
        <QuestionEditor
          key={editing.questionId ?? 'new'}
          initial={editing}
          languages={languages}
          categories={config.categories}
          onCancel={() => setEditing(null)}
          onSave={async (payload) => {
            await saveQuestion(quizId, payload)
            setEditing(null)
          }}
        />
      ) : (
        <p>
          <button
            type="button"
            onClick={() => setEditing(emptyDraft(languages, config.categories[0]?.id ?? ''))}
          >
            Add question
          </button>
        </p>
      )}

      {questions === null ? (
        <p>Loading questions…</p>
      ) : (
        config.categories.map((c) => {
          const list = byCategory.get(c.id) ?? []
          return (
            <details key={c.id} open={list.length > 0 && list.length <= 50}>
              <summary dir="auto" title={c.name}>
                {c.name} ({list.length})
              </summary>
              {list.length === 0 && <p class="adm-empty">No questions in this category yet.</p>}
              <ul>
                {list.map((q) => (
                  <li key={q.id} data-question={q.id} class="row-split">
                    <code class="qid" title={q.externalId}>
                      {q.externalId}
                    </code>
                    <span
                      class="main clamp2"
                      title={q.text[firstLang] ?? ''}
                      {...textAttrs(q.text[firstLang] ?? '')}
                    >
                      {q.text[firstLang] ?? ''}
                    </span>
                    <span class="row-acts">
                      {!q.active && <span class="badge"> Inactive</span>}{' '}
                      <button type="button" onClick={() => setEditing(draftFromRow(q, languages))}>
                        Edit
                      </button>{' '}
                      <button
                        type="button"
                        onClick={() => run(() => setQuestionActive(quizId, q.id, !q.active))}
                      >
                        {q.active ? 'Deactivate' : 'Activate'}
                      </button>
                    </span>
                  </li>
                ))}
              </ul>
            </details>
          )
        })
      )}
      {questions !== null &&
        [...byCategory.keys()].some((id) => !config.categories.some((c) => c.id === id)) && (
          <p class="note">Some questions belong to categories that no longer exist in this quiz.</p>
        )}

      <h2>Imports</h2>
      {batches.length === 0 ? (
        <p>No imports yet.</p>
      ) : (
        <ul>
          {batches.map((b) => (
            <li key={b.id} data-batch={b.id}>
              {b.fileName}: {b.created} new, {b.updated} updated, {b.problemCount} problem rows
              {b.undone ? (
                <span class="badge"> Undone</span>
              ) : (
                <>
                  {' '}
                  <button type="button" onClick={() => undo(b)}>
                    Undo
                  </button>
                </>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
