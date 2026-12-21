import { PageHeading } from './PageHeading.js'
import { textAttrs } from '../script.js'
import { useEffect, useMemo, useReducer, useRef, useState } from 'preact/hooks'
import { collection, doc, onSnapshot } from 'firebase/firestore'
import {
  buildResultRows,
  filterResults,
  groupByPhone,
  normalizeSubmissionId,
  resultsCsv,
  type AgeLimit,
  type Lang,
  type ResultRow,
} from '@quiz/shared'
import {
  decidePending,
  gradeQuiz,
  grantExtraAttempt,
  setDisqualified,
  updateQuiz,
  voidAttempt,
  type GradeResult,
} from './api.js'
import { toApiError } from './api-error.js'
import { firestore } from './firebase.js'
import { toWindowRow } from './link-doc.js'
import { toQuizRow, type QuizRow } from './quiz-doc.js'
import { AttemptDrawer } from './AttemptDrawer.js'
import { ConfirmDialog } from './ConfirmDialog.js'
import {
  confirmReducer,
  idleConfirm,
  runAction,
  StaleAttemptError,
  GrantPendingError,
  type ActionSpec,
  type Calls,
} from './results-actions.js'
import {
  activeAttempts,
  voidedCandidates,
  dqLevels,
  fallbackAfterVoid,
  pendingQueue,
  toCandidateInputs,
  toResultInputs,
} from './results-data.js'
import type { BankQuestion } from './results-detail.js'
import { exportFileName, resultsXlsx } from './results-export.js'
import { resultsErrorMessage } from './results-messages.js'
import { loadAttemptStatus, loadBank, loadResultsData, type ResultsData } from './results-store.js'
import {
  ageBadge,
  effectiveFilters,
  emptyFilterState,
  findBySubmissionId,
  hasActiveAgeLimit,
  pageRows,
  parsePenalty,
  parseShortlist,
  searchingById,
  shortlistRows,
  windowChoices,
  type FilterState,
} from './results-view.js'
import { link } from '../router.js'
import { MoreMenu } from './MoreMenu.js'
import './results.css'

const PAGE_SIZE = 100

type GradeState =
  | { phase: 'idle' }
  | { phase: 'running' }
  | { phase: 'ok'; result: GradeResult }
  | { phase: 'error'; message: string }

const when = (t: number | null) => (t === null || t === 0 ? '' : new Date(t).toLocaleString())
const fullName = (name: string, father: string) => (father ? `${name} (${father})` : name)

/** Results, ranking, shortlist, admin control and export for one quiz (FR-34 to FR-44). */
export function ResultsPage({ quizId }: { quizId: string }) {
  const [quiz, setQuiz] = useState<QuizRow | 'missing' | null>(null)
  const [windows, setWindows] = useState<{ id: string; label: string }[]>([])
  const [data, setData] = useState<ResultsData | null>(null)
  const [grade, setGrade] = useState<GradeState>({ phase: 'idle' })
  const [loadError, setLoadError] = useState<string | null>(null)
  const [progress, setProgress] = useState(0)
  const [busy, setBusy] = useState(false)
  const busyRef = useRef(false)
  const pendingRef = useRef<'load' | 'grade' | null>(null)

  const [filters, setFilters] = useState<FilterState>(emptyFilterState())
  const [page, setPage] = useState(0)
  const [samePhone, setSamePhone] = useState(false)
  const [topN, setTopN] = useState('')
  const [cutoff, setCutoff] = useState('')
  const [nmEnabled, setNmEnabled] = useState<boolean | null>(null)
  const [nmPenalty, setNmPenalty] = useState('')
  const [nmError, setNmError] = useState<string | null>(null)
  const [message, setMessage] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [openAttempt, setOpenAttempt] = useState<string | null>(null)
  const [confirm, dispatch] = useReducer(confirmReducer, idleConfirm)
  const bankRef = useRef<Promise<Map<string, BankQuestion>> | null>(null)

  useEffect(() => {
    const offQuiz = onSnapshot(
      doc(firestore, 'quizzes', quizId),
      (s: { exists(): boolean; id: string; data(): Record<string, unknown> | undefined }) => {
        const d = s.data()
        setQuiz(s.exists() && d ? toQuizRow(quizId, d) : 'missing')
      },
      () => setQuiz('missing'),
    )
    const offWindows = onSnapshot(
      collection(firestore, `quizzes/${quizId}/windows`),
      (snap: { docs: { id: string; data(): Record<string, unknown> }[] }) =>
        setWindows(
          snap.docs
            .map((d) => toWindowRow(d.id, d.data()))
            .filter((w) => w !== null)
            .sort((a, b) => a.startAt - b.startAt)
            .map((w) => ({ id: w.id, label: w.label || w.id })),
        ),
      () => setWindows([]),
    )
    return () => {
      offQuiz()
      offWindows()
    }
  }, [quizId])

  // The negative-marking boxes follow the stored quiz until the admin edits them.
  const storedNm = quiz && quiz !== 'missing' ? quiz.config.negativeMarking : null
  useEffect(() => {
    if (storedNm) {
      setNmEnabled(storedNm.enabled)
      setNmPenalty(String(storedNm.penalty))
    }
  }, [storedNm?.enabled, storedNm?.penalty])

  /** Reads every attempt and candidate in pages. */
  async function load(): Promise<ResultsData | null> {
    setLoadError(null)
    setProgress(0)
    try {
      const loaded = await loadResultsData(quizId, setProgress)
      setData(loaded)
      return loaded
    } catch (err) {
      setLoadError(`Could not load the results. ${resultsErrorMessage(toApiError(err))}`)
      return null
    }
  }

  /** Grades, then reads. Returns whether grading succeeded. */
  async function gradeAndLoad(): Promise<{ ok: boolean; loaded: ResultsData | null }> {
    setGrade({ phase: 'running' })
    let ok = false
    try {
      const result = await gradeQuiz(quizId)
      setGrade({ phase: 'ok', result })
      ok = true
    } catch (err) {
      setGrade({ phase: 'error', message: resultsErrorMessage(toApiError(err)) })
    }
    const loaded = await load()
    return { ok, loaded }
  }

  /** Runs what was asked for while busy, so a request is never dropped; the latest data wins. */
  async function drainPending() {
    while (pendingRef.current !== null) {
      const next = pendingRef.current
      pendingRef.current = null
      if (next === 'grade') await gradeAndLoad()
      else await load()
    }
  }

  /** Grades first (it can take minutes on a big quiz), then reads. Returns whether grading succeeded. */
  async function regrade(): Promise<{ ok: boolean; loaded: ResultsData | null }> {
    if (busyRef.current) {
      pendingRef.current = 'grade'
      return { ok: false, loaded: null }
    }
    busyRef.current = true
    setBusy(true)
    const out = await gradeAndLoad()
    await drainPending()
    busyRef.current = false
    setBusy(false)
    return out
  }

  async function reload() {
    if (busyRef.current) {
      pendingRef.current ??= 'load'
      return
    }
    busyRef.current = true
    setBusy(true)
    await load()
    await drainPending()
    busyRef.current = false
    setBusy(false)
  }

  useEffect(() => {
    void regrade()
  }, [quizId])

  const settings = useMemo(
    () =>
      quiz && quiz !== 'missing'
        ? {
            marksPerQuestion: quiz.config.marksPerQuestion,
            negativeMarking: quiz.config.negativeMarking,
          }
        : null,
    [quiz],
  )
  const windowLabels = useMemo(
    () => Object.fromEntries(windows.map((w) => [w.id, w.label])),
    [windows],
  )

  const ageLimit = quiz && quiz !== 'missing' ? (quiz.config.ageLimit ?? null) : null
  const ageActive = hasActiveAgeLimit(ageLimit)
  const rows = useMemo(
    () => (data && settings ? computeRows(data, settings, ageLimit) : []),
    [data, settings, ageLimit],
  )
  // The Age filter only exists while the quiz has an active limit; a leftover choice is ignored.
  const shownFilters = ageActive ? filters : { ...filters, age: '' as const }
  const view = useMemo(
    () => filterResults(rows, effectiveFilters(shownFilters)),
    [rows, filters, ageActive],
  )
  // An ID in the search box lists every attempt with that ID (any state), whatever the other filters say.
  const searching = searchingById(filters)
  const idMatches = useMemo(
    () => (data ? findBySubmissionId(data.records, data.candidates, filters.submissionId) : null),
    [data, filters.submissionId],
  )
  const shortlistParsed = parseShortlist(topN, cutoff)
  const paged = pageRows(view, page, PAGE_SIZE)
  const groups = useMemo(() => (samePhone ? groupByPhone(view) : []), [samePhone, view])
  const pending = useMemo(() => (data ? pendingQueue(data.records, data.candidates) : []), [data])
  const active = useMemo(() => (data ? activeAttempts(data.records, data.candidates) : []), [data])
  const voidedList = useMemo(
    () => (data ? voidedCandidates(data.records, data.candidates) : []),
    [data],
  )
  const recordsById = useMemo(
    () => new Map((data?.records ?? []).map((r) => [r.attemptId, r])),
    [data],
  )
  const ungraded = rows.filter((r) => r.flags.includes('not_graded')).length

  const calls: Calls = {
    decidePending,
    grantExtraAttempt,
    voidAttempt,
    setDisqualified,
    attemptStatus: loadAttemptStatus,
    setNegativeMarking: async (nm) => {
      if (!quiz || quiz === 'missing') return
      await updateQuiz(quizId, { ...quiz.config, negativeMarking: nm })
    },
  }

  function ask(spec: ActionSpec) {
    if (busyRef.current) return
    setMessage(null)
    setError(null)
    dispatch({ type: 'open', spec })
  }

  async function confirmed() {
    const next = confirmReducer(confirm, { type: 'submit' })
    dispatch({ type: 'submit' })
    if (next.phase !== 'busy') return
    try {
      await runAction(quizId, next.spec, next.reason, calls)
    } catch (err) {
      const text =
        err instanceof Error && !('code' in err)
          ? err.message
          : resultsErrorMessage(toApiError(err))
      dispatch({
        type: 'failed',
        message: text,
        ...(err instanceof GrantPendingError ? { spec: err.retry } : {}),
      })
      // A half-done void + grant has changed the data: show it.
      if (
        (next.spec.kind === 'voidAndGrant' || err instanceof StaleAttemptError) &&
        err instanceof Error &&
        !('code' in err)
      )
        void reload()
      return
    }
    dispatch({ type: 'done' })
    setMessage('Done.')
    if (next.spec.kind === 'negativeMarking') await regrade()
    else await reload()
  }

  function saveNegativeMarking() {
    setNmError(null)
    const p = parsePenalty(nmPenalty)
    if (!p.ok) {
      setNmError('Penalty must be a number from 0 to 1000.')
      return
    }
    ask({ kind: 'negativeMarking', enabled: nmEnabled === true, penalty: p.penalty })
  }

  function getBank() {
    bankRef.current ??= loadBank(quizId).catch((e) => {
      bankRef.current = null
      throw e
    })
    return bankRef.current
  }

  async function exportNow(kind: 'csv' | 'xlsx', scope: 'view' | 'shortlist') {
    if (!quiz || quiz === 'missing' || !settings) return
    setError(null)
    setMessage(null)
    const opts = shortlistParsed.ok ? shortlistParsed.opts : null
    if (scope === 'shortlist' && opts === null) {
      setError('Enter a top N or a cut-off score for the shortlist first.')
      return
    }
    // The answer key may have changed since the page opened: grade again before every export.
    const { ok, loaded } = await regrade()
    if (!ok || !loaded) {
      setError(
        'Export cancelled: the results could not be re-graded, so they may be out of date. Try Re-grade first.',
      )
      return
    }
    const fresh = filterResults(
      computeRows(loaded, settings, ageLimit),
      effectiveFilters(shownFilters),
    )
    // Export what is on screen: in the same phone view that is only the grouped rows.
    const shown = samePhone ? groupByPhone(fresh).flatMap((g) => g.rows) : fresh
    const out = scope === 'shortlist' && opts ? shortlistRows(fresh, opts) : shown
    const name = exportFileName(quiz.config.slug, scope, kind)
    if (kind === 'csv') {
      download(name, new Blob([resultsCsv(out, windowLabels)], { type: 'text/csv;charset=utf-8' }))
    } else {
      const bytes = await resultsXlsx(out, windowLabels)
      download(
        name,
        new Blob([bytes as BlobPart], {
          type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        }),
      )
    }
    setMessage(`Exported ${out.length} rows to ${name}.`)
  }

  if (quiz === null) return <p>Loading…</p>
  if (quiz === 'missing') {
    return (
      <p role="alert" class="error">
        Quiz not found, or it belongs to someone else.
      </p>
    )
  }

  const setFilter = (patch: Partial<FilterState>) => {
    setFilters((f) => ({ ...f, ...patch }))
    setPage(0)
  }
  const viewLabel = samePhone ? 'Export same-phone rows shown' : 'Export current view'
  const choices = windowChoices(windowLabels, rows)
  const drawerRecord = openAttempt ? recordsById.get(openAttempt) : undefined
  const nameOfCandidate = (key: string) => {
    const c = data?.candidates[key]
    return c ? fullName(c.name, c.fatherName) : key
  }

  return (
    <section class="wide">
      <PageHeading name="Results" quizTitle={quiz.config.title} />
      <p>
        <a href={`/admin/quizzes/${quizId}/edit`} onClick={link}>
          Quiz settings
        </a>{' '}
        ·{' '}
        <a href={`/admin/quizzes/${quizId}/questions`} onClick={link}>
          Questions
        </a>{' '}
        ·{' '}
        <a href={`/admin/quizzes/${quizId}/link`} onClick={link}>
          Link and QR
        </a>{' '}
        ·{' '}
        <a href="/admin" onClick={link}>
          All quizzes
        </a>
      </p>

      <p class="actions">
        <button type="button" class="primary" disabled={busy} onClick={() => void regrade()}>
          Re-grade
        </button>{' '}
        <span role="status">
          {grade.phase === 'running' &&
            'Grading… this can take a few minutes for a large quiz. Please keep this page open.'}
          {grade.phase === 'ok' && `Graded ${grade.result.graded} attempts.`}
          {grade.phase === 'idle' && ''}
        </span>
      </p>
      {busy && grade.phase !== 'running' && <p role="status">Loading… {progress} attempts read.</p>}
      {grade.phase === 'running' && progress > 0 && <p role="status">{progress} read so far.</p>}
      {grade.phase === 'error' && (
        <p role="alert" class="error">
          Grading failed: {grade.message} Results below may be out of date.
        </p>
      )}
      {grade.phase === 'ok' && grade.result.missingQuestionIds.length > 0 && (
        <p class="notice" role="status">
          {grade.result.missingQuestionIds.length} question(s) given to candidates are no longer in
          the bank and were graded as unanswered: {grade.result.missingQuestionIds.join(', ')}.
        </p>
      )}
      {ungraded > 0 && (
        <p class="notice" role="status" data-notice="not-graded">
          {ungraded} result(s) are not graded yet and have no rank. Press Re-grade.
        </p>
      )}
      {loadError && (
        <p role="alert" class="error">
          {loadError}
        </p>
      )}
      {error && (
        <p role="alert" class="error">
          {error}
        </p>
      )}
      {message && <p role="status">{message}</p>}

      <details>
        <summary>What do Void, Disqualify and Extra attempt do?</summary>
        <ul>
          <li>
            <strong>Void</strong> removes an attempt from the results, ranks, the shortlist and
            exports. A voided attempt still uses up the candidate&apos;s attempt, so voiding alone
            never lets them start again. If you void a submitted attempt, their previous finished
            attempt (if any) counts again as their result.
          </li>
          <li>
            <strong>Void + grant extra attempt</strong> does both: it voids the attempt and gives
            the candidate exactly one more attempt.
          </li>
          <li>
            A <strong>pending</strong> attempt cannot be voided. Approve or reject it in the Pending
            names queue below.
          </li>
          <li>
            <strong>Disqualify</strong> takes a result (or all results of a candidate) out of the
            ranking; it can be undone.
          </li>
        </ul>
      </details>

      <section aria-label="Scoring">
        <h2>Scoring</h2>
        <p>
          {quiz.config.marksPerQuestion} mark(s) per correct answer.{' '}
          <label>
            <input
              type="checkbox"
              aria-label="Negative marking"
              checked={nmEnabled === true}
              onChange={(e) => setNmEnabled((e.currentTarget as HTMLInputElement).checked)}
            />{' '}
            Negative marking
          </label>{' '}
          <label>
            Penalty per wrong answer{' '}
            <input
              aria-label="Penalty per wrong answer"
              inputMode="decimal"
              size={6}
              value={nmPenalty}
              onInput={(e) => setNmPenalty((e.currentTarget as HTMLInputElement).value)}
            />
          </label>{' '}
          <button
            type="button"
            disabled={
              busy ||
              (nmEnabled === quiz.config.negativeMarking.enabled &&
                nmPenalty.trim() === String(quiz.config.negativeMarking.penalty))
            }
            onClick={saveNegativeMarking}
          >
            Save and re-rank
          </button>
        </p>
        {nmError && (
          <p class="error" role="alert">
            {nmError}
          </p>
        )}
      </section>

      <section aria-label="Filters" class="filters">
        <h2>Results ({searching && idMatches ? idMatches.length : view.length})</h2>
        <label>
          Window{' '}
          <select
            aria-label="Window"
            value={filters.window}
            onChange={(e) => setFilter({ window: (e.currentTarget as HTMLSelectElement).value })}
          >
            <option value="">Any</option>
            {choices.map((c) => (
              <option key={c.value} value={c.value}>
                {c.label}
              </option>
            ))}
          </select>
        </label>
        <label>
          Find by submission ID{' '}
          <input
            aria-label="Find by submission ID"
            size={12}
            placeholder="ABCD-2345"
            autoComplete="off"
            spellcheck={false}
            value={filters.submissionId}
            onInput={(e) =>
              setFilter({ submissionId: (e.currentTarget as HTMLInputElement).value })
            }
          />
        </label>
        {ageActive && (
          <label>
            Age{' '}
            <select
              aria-label="Age"
              value={filters.age}
              onChange={(e) =>
                setFilter({
                  age: (e.currentTarget as HTMLSelectElement).value as FilterState['age'],
                })
              }
            >
              <option value="">All</option>
              <option value="out_of_range">Out of range</option>
              <option value="ok">In range</option>
              <option value="no_dob">No DoB</option>
            </select>
          </label>
        )}
        <label>
          Language{' '}
          <select
            aria-label="Language"
            value={filters.language}
            onChange={(e) =>
              setFilter({ language: (e.currentTarget as HTMLSelectElement).value as '' | Lang })
            }
          >
            <option value="">Any</option>
            {quiz.config.languages.map((l) => (
              <option key={l} value={l}>
                {l}
              </option>
            ))}
          </select>
        </label>
        <label>
          Flagged{' '}
          <select
            aria-label="Flagged"
            value={filters.flagged}
            onChange={(e) =>
              setFilter({
                flagged: (e.currentTarget as HTMLSelectElement).value as FilterState['flagged'],
              })
            }
          >
            <option value="">Any</option>
            <option value="yes">Flagged</option>
            <option value="no">Not flagged</option>
          </select>
        </label>
        <label>
          Redo{' '}
          <select
            aria-label="Redo"
            value={filters.redo}
            onChange={(e) =>
              setFilter({
                redo: (e.currentTarget as HTMLSelectElement).value as FilterState['redo'],
              })
            }
          >
            <option value="">Any</option>
            <option value="yes">Redo only</option>
            <option value="no">First attempts only</option>
          </select>
        </label>
        <label>
          Disqualified{' '}
          <select
            aria-label="Disqualified"
            value={filters.disqualified}
            onChange={(e) =>
              setFilter({
                disqualified: (e.currentTarget as HTMLSelectElement)
                  .value as FilterState['disqualified'],
              })
            }
          >
            <option value="exclude">Hide</option>
            <option value="include">Show with the others</option>
            <option value="only">Only disqualified</option>
          </select>
        </label>
        <label>
          Tab switches at least{' '}
          <input
            aria-label="Minimum tab switches"
            size={4}
            inputMode="numeric"
            value={filters.minTabSwitches}
            onInput={(e) =>
              setFilter({ minTabSwitches: (e.currentTarget as HTMLInputElement).value })
            }
          />
        </label>
        <label>
          Time away at least (s){' '}
          <input
            aria-label="Minimum seconds away"
            size={4}
            inputMode="numeric"
            value={filters.minAwaySec}
            onInput={(e) => setFilter({ minAwaySec: (e.currentTarget as HTMLInputElement).value })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            aria-label="Same phone view"
            checked={samePhone}
            onChange={(e) => setSamePhone((e.currentTarget as HTMLInputElement).checked)}
          />{' '}
          Same phone view
        </label>
      </section>

      <section aria-label="Shortlist and export">
        <h2>Shortlist and export</h2>
        <p>
          <label>
            Top N{' '}
            <input
              aria-label="Top N"
              size={5}
              inputMode="numeric"
              value={topN}
              onInput={(e) => setTopN((e.currentTarget as HTMLInputElement).value)}
            />
          </label>{' '}
          <label>
            Cut-off score{' '}
            <input
              aria-label="Cut-off score"
              size={6}
              inputMode="decimal"
              value={cutoff}
              onInput={(e) => setCutoff((e.currentTarget as HTMLInputElement).value)}
            />
          </label>{' '}
          {!shortlistParsed.ok && (
            <span class="error" role="alert">
              {shortlistParsed.field === 'topN'
                ? 'Top N must be a whole number.'
                : 'Cut-off must be a number.'}
            </span>
          )}
          {shortlistParsed.ok && shortlistParsed.opts && (
            <span
              role="status"
              data-shortlist-count={shortlistRows(view, shortlistParsed.opts).length}
            >
              {shortlistRows(view, shortlistParsed.opts).length} shortlisted (ties at the cut stay
              in)
            </span>
          )}
        </p>
        <p class="note">
          The shortlist is taken from the ranked rows of the current filters. Every export grades
          the quiz again first.
        </p>
        <p class="actions">
          <button
            type="button"
            class="primary"
            disabled={busy}
            onClick={() => void exportNow('csv', 'view')}
          >
            {viewLabel} (CSV)
          </button>{' '}
          <button type="button" disabled={busy} onClick={() => void exportNow('xlsx', 'view')}>
            {viewLabel} (XLSX)
          </button>{' '}
          <button
            type="button"
            disabled={busy || !shortlistParsed.ok || shortlistParsed.opts === null}
            onClick={() => void exportNow('csv', 'shortlist')}
          >
            Export shortlist (CSV)
          </button>{' '}
          <button
            type="button"
            disabled={busy || !shortlistParsed.ok || shortlistParsed.opts === null}
            onClick={() => void exportNow('xlsx', 'shortlist')}
          >
            Export shortlist (XLSX)
          </button>
        </p>
      </section>

      {data === null ? (
        <p class="adm-loading" role="status">
          {busy && (
            <>
              <span class="adm-spin" aria-hidden="true" />
              Loading…
            </>
          )}
        </p>
      ) : searching && idMatches ? (
        <section aria-label="Submission ID search">
          <h2>Attempts with submission ID {normalizeSubmissionId(filters.submissionId)}</h2>
          {idMatches.length === 0 ? (
            <p role="status">No attempt has this submission ID.</p>
          ) : (
            <div class="tbl-wrap">
              <table class="small">
                <thead>
                  <tr>
                    <th class="ph">Submission ID</th>
                    <th>Name</th>
                    <th class="ph">Phone</th>
                    <th>Status</th>
                    <th>Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {idMatches.map((m) => (
                    <tr key={m.attemptId} data-attempt={m.attemptId}>
                      <td class="ph">{m.submissionId}</td>
                      <td dir="auto">{nameOfCandidate(m.candidateKey)}</td>
                      <td class="ph">{recordsById.get(m.attemptId)?.phoneNorm ?? ''}</td>
                      <td>
                        {m.status}
                        {m.disqualified && ' · Disqualified'}
                      </td>
                      <td class="acts">
                        <button type="button" onClick={() => setOpenAttempt(m.attemptId)}>
                          Details
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : samePhone ? (
        <section aria-label="Same phone">
          <h2>Same phone ({groups.length} phones)</h2>
          {groups.length === 0 && <p>No phone has two or more names in the current view.</p>}
          {groups.map((g) => (
            <div key={g.phoneNorm} data-phone={g.phoneNorm}>
              <h3>{g.phoneNorm}</h3>
              <ResultTable
                rows={g.rows}
                recordsById={recordsById}
                data={data}
                windowLabels={windowLabels}
                ask={ask}
                busy={busy}
                open={setOpenAttempt}
                records={data.records}
              />
            </div>
          ))}
        </section>
      ) : (
        <>
          {paged.rows.length === 0 && (
            <p class="adm-empty" data-empty="results">
              No results match these filters.
            </p>
          )}
          <ResultTable
            rows={paged.rows}
            recordsById={recordsById}
            data={data}
            windowLabels={windowLabels}
            ask={ask}
            busy={busy}
            open={setOpenAttempt}
            records={data.records}
          />
          {paged.pages > 1 && (
            <p class="actions">
              <button
                type="button"
                disabled={paged.page === 0}
                onClick={() => setPage(paged.page - 1)}
              >
                Previous page
              </button>{' '}
              Page {paged.page + 1} of {paged.pages} ({paged.total} rows){' '}
              <button
                type="button"
                disabled={paged.page >= paged.pages - 1}
                onClick={() => setPage(paged.page + 1)}
              >
                Next page
              </button>
            </p>
          )}
        </>
      )}

      <section aria-label="Pending names">
        <h2>Pending names ({pending.length})</h2>
        {pending.length === 0 ? (
          <p>Nobody is waiting for approval.</p>
        ) : (
          <div class="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  <th>Also on this phone</th>
                  <th>Asked</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {pending.map((p) => (
                  <tr key={p.attemptId} data-pending={p.attemptId}>
                    <td dir="auto">{fullName(p.name, p.fatherName)}</td>
                    <td>{p.phoneNorm}</td>
                    <td dir="auto">{p.othersOnPhone.join(', ')}</td>
                    <td>{when(p.createdAt)}</td>
                    <td>
                      <button
                        class="primary"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          ask({
                            kind: 'approve',
                            attemptId: p.attemptId,
                            name: fullName(p.name, p.fatherName),
                          })
                        }
                      >
                        Approve
                      </button>{' '}
                      <button
                        class="danger"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          ask({
                            kind: 'reject',
                            attemptId: p.attemptId,
                            name: fullName(p.name, p.fatherName),
                          })
                        }
                      >
                        Reject
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-label="Running attempts">
        <h2>Running or waiting to start ({active.length})</h2>
        <p class="note">
          Void a running attempt when the candidate is locked out because it is still open on
          another device. Void alone does not let the candidate start again: use Void + extra
          attempt to let them start once more.
        </p>
        {active.length === 0 && <p class="adm-empty">Nobody is running or waiting to start.</p>}
        {active.length > 0 && (
          <div class="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  <th>Status</th>
                  <th>Since</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {active.map((a) => (
                  <tr key={a.attemptId} data-active={a.attemptId}>
                    <td dir="auto">{fullName(a.name, a.fatherName)}</td>
                    <td>{a.phoneNorm}</td>
                    <td>{a.status === 'in_progress' ? 'running' : 'approved, not started'}</td>
                    <td>{when(a.since)}</td>
                    <td>
                      <button
                        class="danger"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          ask({
                            kind: 'voidActive',
                            attemptId: a.attemptId,
                            name: fullName(a.name, a.fatherName),
                          })
                        }
                      >
                        Void
                      </button>{' '}
                      <button
                        class="danger"
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          ask({
                            kind: 'voidAndGrant',
                            attemptId: a.attemptId,
                            candidateKey: a.candidateKey,
                            name: fullName(a.name, a.fatherName),
                            fallback: null,
                            active: true,
                          })
                        }
                      >
                        Void + extra attempt
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      <section aria-label="Voided or rejected">
        <h2>Voided or rejected ({voidedList.length})</h2>
        <p class="note">
          Candidates whose latest attempt was voided or rejected. They cannot start again until you
          grant an extra attempt.
        </p>
        {voidedList.length === 0 && <p class="adm-empty">No voided or rejected attempts.</p>}
        {voidedList.length > 0 && (
          <div class="tbl-wrap">
            <table>
              <thead>
                <tr>
                  <th>Name</th>
                  <th>Phone</th>
                  <th>When</th>
                  <th>Reason</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {voidedList.map((v) => (
                  <tr key={v.candidateKey} data-voided={v.candidateKey}>
                    <td dir="auto">{fullName(v.name, v.fatherName)}</td>
                    <td>{v.phoneNorm}</td>
                    <td>
                      {v.rejected ? 'Rejected ' : 'Voided '}
                      {when(v.at)}
                    </td>
                    <td dir="auto">{v.reason}</td>
                    <td>
                      <button
                        type="button"
                        disabled={busy}
                        onClick={() =>
                          ask({
                            kind: 'grantExtra',
                            candidateKey: v.candidateKey,
                            name: fullName(v.name, v.fatherName),
                          })
                        }
                      >
                        Extra attempt
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {drawerRecord && (
        <AttemptDrawer
          quizId={quizId}
          record={drawerRecord}
          row={rows.find((r) => r.attemptId === drawerRecord.attemptId) ?? null}
          name={nameOfCandidate(drawerRecord.candidateKey)}
          siblings={(data?.records ?? [])
            .filter((r) => r.candidateKey === drawerRecord.candidateKey)
            .sort((a, b) => a.createdAt - b.createdAt || (a.attemptId < b.attemptId ? -1 : 1))}
          getBank={getBank}
          onSelect={setOpenAttempt}
          onClose={() => setOpenAttempt(null)}
        />
      )}
      <ConfirmDialog
        state={confirm}
        onReason={(reason) => dispatch({ type: 'reason', reason })}
        onConfirm={() => void confirmed()}
        onCancel={() => dispatch({ type: 'cancel' })}
      />
    </section>
  )
}

function computeRows(
  data: ResultsData,
  settings: Parameters<typeof buildResultRows>[0]['settings'],
  ageLimit: AgeLimit | null,
) {
  return buildResultRows({
    attempts: toResultInputs(data.records),
    candidates: toCandidateInputs(data.candidates),
    settings,
    ageLimit,
  })
}

function download(name: string, blob: Blob) {
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.append(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}

function ResultTable(props: {
  rows: ResultRow[]
  records: ResultsData['records']
  recordsById: Map<string, ResultsData['records'][number]>
  data: ResultsData
  windowLabels: Record<string, string>
  ask(spec: ActionSpec): void
  open(attemptId: string): void
  busy: boolean
}) {
  const { data } = props
  return (
    <div class="tbl-wrap">
      <table class="small results">
        <thead>
          <tr>
            <th class="num">Rank</th>
            <th>Name</th>
            <th class="ph">Phone</th>
            <th class="ph">Submission ID</th>
            <th class="ph">DoB</th>
            <th class="num">Age</th>
            <th>Lang</th>
            <th>Window</th>
            <th class="num">Score</th>
            <th class="num">C / W / U</th>
            <th class="num">Time (s)</th>
            <th class="num">Tab switches</th>
            <th class="num">Away (s)</th>
            <th>Flags</th>
            <th>Redo</th>
            <th>Disqualified</th>
            <th>Actions</th>
          </tr>
        </thead>
        <tbody>
          {props.rows.map((r) => {
            const levels = dqLevels(
              props.recordsById.get(r.attemptId),
              data.candidates[r.candidateKey],
            )
            const name = fullName(r.name, r.fatherName)
            const fallback = fallbackAfterVoid(props.records, r.attemptId)
            const fb = fallback
              ? { attemptId: fallback.attemptId, when: fallback.finishedAt }
              : null
            return (
              <tr
                key={r.attemptId}
                data-attempt={r.attemptId}
                class={
                  r.disqualifiedReason !== null
                    ? 'dq'
                    : r.flags.includes('not_graded')
                      ? 'ungraded'
                      : ''
                }
              >
                <td class="num">{r.rank ?? ''}</td>
                <td dir="auto" class="nm">
                  <span class="n clamp2" title={r.name}>
                    {r.name}
                  </span>
                  {r.fatherName && (
                    <small class="clamp2" title={r.fatherName}>
                      {r.fatherName}
                    </small>
                  )}
                </td>
                <td class="ph">{r.phoneNorm}</td>
                <td class="ph">{r.submissionId ?? ''}</td>
                <td class="ph">{r.dob ?? ''}</td>
                <td class="num">
                  {r.age ?? ''}
                  {ageBadge(r.ageCheck) && (
                    <span class={`age-badge ${r.ageCheck}`}>{ageBadge(r.ageCheck)}</span>
                  )}
                </td>
                <td>{r.language}</td>
                <td class="win">
                  {r.windowId !== null && (
                    <span
                      class="clamp1"
                      title={props.windowLabels[r.windowId] ?? r.windowId}
                      {...textAttrs(props.windowLabels[r.windowId] ?? r.windowId)}
                    >
                      {props.windowLabels[r.windowId] ?? r.windowId}
                    </span>
                  )}
                </td>
                <td class="num">{r.score}</td>
                <td class="num">
                  {r.correctCount} / {r.wrongCount} / {r.unansweredCount}
                </td>
                <td class="num">{r.timeTakenSec}</td>
                <td class="num">{r.tabSwitchCount}</td>
                <td class="num">{Math.round(r.tabAwayMs / 1000)}</td>
                <td class="flags">
                  <span class="clamp2" title={r.flags.join('; ')}>
                    {r.flags.join('; ')}
                  </span>
                </td>
                <td>{r.isRedo ? 'yes' : ''}</td>
                <td dir="auto" class="reason">
                  <span class="clamp2" title={r.disqualifiedReason ?? ''}>
                    {r.disqualifiedReason ?? ''}
                  </span>
                </td>
                <td class="acts">
                  <button type="button" onClick={() => props.open(r.attemptId)}>
                    Details
                  </button>{' '}
                  <MoreMenu>
                    {levels.attempt === null ? (
                      <button
                        class="danger"
                        type="button"
                        disabled={props.busy}
                        onClick={() =>
                          props.ask({
                            kind: 'disqualify',
                            target: { attemptId: r.attemptId },
                            name,
                          })
                        }
                      >
                        Disqualify attempt
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={props.busy}
                        onClick={() =>
                          props.ask({
                            kind: 'undoDisqualify',
                            target: { attemptId: r.attemptId },
                            name,
                          })
                        }
                      >
                        Undo attempt disqualification
                      </button>
                    )}{' '}
                    {levels.candidate === null ? (
                      <button
                        class="danger"
                        type="button"
                        disabled={props.busy}
                        onClick={() =>
                          props.ask({
                            kind: 'disqualify',
                            target: { candidateKey: r.candidateKey },
                            name,
                          })
                        }
                      >
                        Disqualify candidate
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={props.busy}
                        onClick={() =>
                          props.ask({
                            kind: 'undoDisqualify',
                            target: { candidateKey: r.candidateKey },
                            name,
                          })
                        }
                      >
                        Undo candidate disqualification
                      </button>
                    )}{' '}
                    <button
                      type="button"
                      disabled={props.busy}
                      onClick={() =>
                        props.ask({ kind: 'grantExtra', candidateKey: r.candidateKey, name })
                      }
                    >
                      Extra attempt
                    </button>{' '}
                    <button
                      class="danger"
                      type="button"
                      disabled={props.busy}
                      onClick={() =>
                        props.ask({ kind: 'void', attemptId: r.attemptId, name, fallback: fb })
                      }
                    >
                      Void
                    </button>{' '}
                    <button
                      class="danger"
                      type="button"
                      disabled={props.busy}
                      onClick={() =>
                        props.ask({
                          kind: 'voidAndGrant',
                          attemptId: r.attemptId,
                          candidateKey: r.candidateKey,
                          name,
                          fallback: fb,
                        })
                      }
                    >
                      Void + extra attempt
                    </button>
                  </MoreMenu>
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
