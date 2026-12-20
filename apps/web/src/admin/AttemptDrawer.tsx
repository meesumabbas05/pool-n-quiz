import { textAttrs } from '../script.js'
import { useEffect, useState } from 'preact/hooks'
import type { ResultRow } from '@quiz/shared'
import type { AttemptRecord } from './results-data.js'
import { detailQuestions, type AttemptDetail, type BankQuestion } from './results-detail.js'
import { resultsErrorMessage } from './results-messages.js'
import { toApiError } from './api-error.js'
import { ageBadge } from './results-view.js'
import { loadAttemptDetail } from './results-store.js'

const LETTERS = 'ABCDEF'
const when = (t: number | null) => (t === null ? '' : new Date(t).toLocaleString())

/** Attempt detail (FR-42): the questions as this candidate saw them, with chosen and correct options. */
export function AttemptDrawer(props: {
  quizId: string
  record: AttemptRecord
  row: ResultRow | null
  name: string
  siblings: AttemptRecord[]
  getBank(): Promise<Map<string, BankQuestion>>
  onSelect(attemptId: string): void
  onClose(): void
}) {
  const { quizId, record } = props
  const [state, setState] = useState<
    | { phase: 'loading' }
    | { phase: 'error'; message: string }
    | { phase: 'ready'; detail: AttemptDetail; bank: Map<string, BankQuestion> }
  >({ phase: 'loading' })

  useEffect(() => {
    let live = true
    setState({ phase: 'loading' })
    Promise.all([loadAttemptDetail(quizId, record.attemptId), props.getBank()])
      .then(([detail, bank]) => {
        if (!live) return
        if (detail === null) setState({ phase: 'error', message: 'This attempt no longer exists.' })
        else setState({ phase: 'ready', detail, bank })
      })
      .catch(
        (err) =>
          live && setState({ phase: 'error', message: resultsErrorMessage(toApiError(err)) }),
      )
    return () => {
      live = false
    }
  }, [quizId, record.attemptId])

  return (
    <aside class="drawer" role="dialog" aria-label={`Attempt of ${props.name}`}>
      <p>
        <button type="button" onClick={props.onClose}>
          Close
        </button>
      </p>
      <h2 dir="auto">{props.name}</h2>
      <dl>
        <dt>Submission ID</dt>
        <dd>{record.submissionId ?? ''}</dd>
        <dt>Date of birth</dt>
        <dd>
          {record.dob ?? ''}
          {props.row?.age != null && ` (age ${props.row.age})`}
          {ageBadge(props.row?.ageCheck ?? null) && (
            <span class={`age-badge ${props.row!.ageCheck}`}>{ageBadge(props.row!.ageCheck)}</span>
          )}
        </dd>
        <dt>Status</dt>
        <dd>{record.status}</dd>
        <dt>Language</dt>
        <dd>{record.language}</dd>
        <dt>Started</dt>
        <dd>{when(record.startedAt)}</dd>
        <dt>Finished</dt>
        <dd>{when(record.finishedAt)}</dd>
        <dt>Time taken</dt>
        <dd>{record.timeTakenSec} s</dd>
        <dt>Correct / wrong / unanswered</dt>
        <dd>
          {record.correctCount} / {record.wrongCount} / {record.unansweredCount}
        </dd>
        {props.row && (
          <>
            <dt>Score</dt>
            <dd>
              {props.row.score}
              {props.row.rank !== null && ` (rank ${props.row.rank})`}
            </dd>
          </>
        )}
        {record.flags.length > 0 && (
          <>
            <dt>Flags</dt>
            <dd>{record.flags.join('; ')}</dd>
          </>
        )}
        {record.attemptDisqualifiedReason !== null && (
          <>
            <dt>Disqualified</dt>
            <dd>{record.attemptDisqualifiedReason}</dd>
          </>
        )}
        {record.voidReason !== null && (
          <>
            <dt>Void reason</dt>
            <dd>{record.voidReason}</dd>
          </>
        )}
      </dl>

      {props.siblings.length > 1 && (
        <section aria-label="All attempts of this candidate">
          <h3>All attempts of this candidate</h3>
          <ul>
            {props.siblings.map((s) => (
              <li key={s.attemptId}>
                {s.attemptId === record.attemptId ? (
                  <strong>This one</strong>
                ) : (
                  <button type="button" onClick={() => props.onSelect(s.attemptId)}>
                    View
                  </button>
                )}{' '}
                {s.status}
                {s.isRedo && ' (redo)'}, {when(s.finishedAt ?? s.startedAt ?? s.createdAt)}
              </li>
            ))}
          </ul>
        </section>
      )}

      {state.phase === 'loading' && <p>Loading the attempt…</p>}
      {state.phase === 'error' && (
        <p role="alert" class="error">
          {state.message}
        </p>
      )}
      {state.phase === 'ready' && <Body detail={state.detail} bank={state.bank} />}
    </aside>
  )
}

function Body({ detail, bank }: { detail: AttemptDetail; bank: Map<string, BankQuestion> }) {
  const questions = detailQuestions(detail, bank)
  const log = detail.tabEvents
  return (
    <>
      <section aria-label="Tab switches">
        <h3>Tab switches ({detail.tabSwitchCount})</h3>
        {log.length === 0 ? (
          <p>None recorded.</p>
        ) : (
          <table>
            <thead>
              <tr>
                <th>Left</th>
                <th>Returned</th>
                <th>Away (s)</th>
              </tr>
            </thead>
            <tbody>
              {log.map((e, i) => (
                <tr key={i}>
                  <td>{when(e.leftAt)}</td>
                  <td>{e.returnedAt === null ? 'did not return' : when(e.returnedAt)}</td>
                  <td>{Math.round(e.awayMs / 1000)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {detail.tabSwitchCount > log.length && (
          <p class="note">
            Only the first {log.length} switches are logged; the count above is complete.
          </p>
        )}
      </section>

      <section aria-label="Questions">
        <h3>Questions ({questions.length})</h3>
        <ol>
          {questions.map((q) => (
            <li key={q.id} data-question={q.id} data-result={q.result}>
              {q.missing ? (
                <p>Question {q.id} is no longer in the bank. Counted as unanswered.</p>
              ) : (
                <>
                  <p dir="auto">
                    <strong {...textAttrs(q.text)}>{q.text}</strong>
                  </p>
                  {q.fallbackLang && (
                    <p class="note">Not available in the attempt language; shown in {q.lang}.</p>
                  )}
                  <ul class="opts">
                    {q.options.map((o) => (
                      <li
                        key={o.canonicalIndex}
                        class={`${o.correct ? 'correct' : ''} ${o.chosen && !o.correct ? 'wrongpick' : ''}`}
                        data-chosen={o.chosen ? 'yes' : 'no'}
                        data-correct={o.correct ? 'yes' : 'no'}
                      >
                        <span dir="auto">
                          {LETTERS[o.displayPos]}. {o.text}
                        </span>
                        {o.chosen && <strong> (chosen)</strong>}
                        {o.correct && <strong> (correct)</strong>}
                      </li>
                    ))}
                  </ul>
                  {q.chosenMissing && <p class="note">The chosen option no longer exists.</p>}
                </>
              )}
              <p class="note">Result: {q.result}</p>
            </li>
          ))}
        </ol>
      </section>
    </>
  )
}
