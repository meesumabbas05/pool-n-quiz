import { textAttrs } from '../script.js'
import { useEffect, useMemo, useState } from 'preact/hooks'
import { collection, doc, getDoc, getDocs } from 'firebase/firestore'
import {
  autoMapColumns,
  buildImport,
  detectCorrectFormat,
  mappableFields,
  problemRowsCsv,
  QUESTION_LIMITS,
  type ColumnMapping,
  type FieldKey,
  type Lang,
  type ParsedQuestion,
  type RowProblem,
} from '@quiz/shared'
import { importQuestions, updateQuiz, type ImportResult } from './api.js'
import { toApiError } from './api-error.js'
import { firestore } from './firebase.js'
import {
  LANG_NAMES,
  applySelect,
  categoryMapFrom,
  choiceProblems,
  cleanMapping,
  configWithNewCategories,
  countExisting,
  distinctValues,
  fieldLabel,
  importCalls,
  initialChoices,
  missingRequired,
  newCategoriesFrom,
  sourceToSelect,
  type CategoryChoice,
} from './import-wizard.js'
import { questionMessage } from './question-messages.js'
import { readTable, FileReadError, type Table } from './read-table.js'
import { newCategoryId } from './quiz-form.js'
import { toQuizRow, type QuizRow } from './quiz-doc.js'
import { link } from '../router.js'

type How = 'exact' | 'synonym' | 'manual'
type Step = 1 | 2 | 3 | 4 | 5
type Format = 'letter' | 'number' | 'text'

const STEP_NAMES = ['Upload', 'Match columns', 'Match values', 'Preview', 'Validate and import']

/** Loads the quiz, then shows the wizard. */
export function ImportPage({ quizId }: { quizId: string }) {
  const [quiz, setQuiz] = useState<QuizRow | 'missing' | null>(null)
  useEffect(() => {
    let live = true
    getDoc(doc(firestore, 'quizzes', quizId))
      .then((s) => live && setQuiz(s.exists() ? toQuizRow(s.id, s.data()) : 'missing'))
      .catch(() => live && setQuiz('missing'))
    return () => {
      live = false
    }
  }, [quizId])
  if (quiz === null) return <p>Loading…</p>
  if (quiz === 'missing') {
    return (
      <p role="alert" class="error">
        Quiz not found, or it belongs to someone else.
      </p>
    )
  }
  return (
    <ImportWizard
      quiz={quiz}
      loadExistingIds={async () =>
        new Set(
          (await getDocs(collection(firestore, `quizzes/${quizId}/questions`))).docs.map(
            (d) => d.id,
          ),
        )
      }
    />
  )
}

export function ImportWizard({
  quiz,
  loadExistingIds,
}: {
  quiz: QuizRow
  loadExistingIds: () => Promise<Set<string>>
}) {
  const [config, setConfig] = useState(quiz.config)
  const languages: Lang[] = config.languages
  const fields = useMemo(() => mappableFields(languages), [languages.join(',')])

  const [step, setStep] = useState<Step>(1)
  const [fileName, setFileName] = useState('')
  const [table, setTable] = useState<Table | null>(null)
  const [mapping, setMapping] = useState<ColumnMapping>({})
  const [how, setHow] = useState<Partial<Record<FieldKey, How>>>({})
  const [format, setFormat] = useState<Format>('letter')
  const [textLang, setTextLang] = useState<Lang>(languages[0]!)
  const [choices, setChoices] = useState<Record<string, CategoryChoice>>({})
  const [built, setBuilt] = useState<{
    questions: ParsedQuestion[]
    problems: RowProblem[]
  } | null>(null)
  const [onExisting, setOnExisting] = useState<'update' | 'skip'>('update')
  const [existingIds, setExistingIds] = useState<Set<string>>(new Set())
  const [error, setError] = useState<string | null>(null)
  const [showChoiceErrors, setShowChoiceErrors] = useState(false)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<ImportResult[] | null>(null)

  const ownCategoryValues = useMemo(
    () => (table ? distinctValues(table.rows, mapping.category) : []),
    [table, mapping.category],
  )

  async function onFile(file: File | undefined) {
    setError(null)
    if (!file) return
    try {
      const t = await readTable(file)
      const auto = autoMapColumns(t.headers, languages)
      setFileName(file.name.slice(0, 200))
      setTable(t)
      setMapping(auto.mapping)
      setHow(auto.how)
      setBuilt(null)
      setResults(null)
    } catch (err) {
      setTable(null)
      setError(questionMessage(err instanceof FileReadError ? err.code : 'read_failed'))
    }
  }

  function changeMapping(field: FieldKey, choice: string) {
    setMapping((m) => applySelect(m, field, choice, table?.headers.length ?? 0))
    setHow((h) => ({ ...h, [field]: 'manual' }))
  }
  function changeFixed(field: FieldKey, value: string) {
    setMapping((m) => ({ ...m, [field]: { fixed: value } }))
    setHow((h) => ({ ...h, [field]: 'manual' }))
  }

  function toValues() {
    if (!table) return
    const correct = distinctValues(table.rows, mapping.correct_option).map((v) => v.value)
    setFormat(detectCorrectFormat(correct))
    setChoices((prev) => {
      const fresh = initialChoices(ownCategoryValues, config.categories)
      // keep what the admin already decided when coming back to this step
      return Object.fromEntries(Object.entries(fresh).map(([k, v]) => [k, prev[k] ?? v]))
    })
    setShowChoiceErrors(false)
    setError(null)
    setStep(3)
  }

  async function toPreview() {
    if (!table) return
    setError(null)
    setShowChoiceErrors(true)
    if (choiceProblems(choices).length > 0) return
    setBusy(true)
    try {
      let nextConfig = config
      let nextChoices = choices
      const created = newCategoriesFrom(choices, newCategoryId)
      if (created.length > 0) {
        const unique = [...new Map(created.map((c) => [c.category.id, c.category])).values()]
        nextConfig = configWithNewCategories(config, unique)
        await updateQuiz(quiz.id, nextConfig)
        setConfig(nextConfig)
        nextChoices = { ...choices }
        for (const c of created)
          nextChoices[c.key] = { kind: 'existing', categoryId: c.category.id }
        setChoices(nextChoices)
      }
      const result = buildImport({
        headers: table.headers,
        rows: table.rows,
        mapping: cleanMapping(mapping, fields),
        languages,
        correctFormat: format,
        correctTextLang: textLang,
        categoryMap: categoryMapFrom(nextChoices, []),
      })
      setBuilt(result)
      setStep(4)
    } catch (err) {
      const api = toApiError(err)
      if (api.code === 'validation_failed') {
        setError(api.errors.map((e) => questionMessage(e.code)).join(' '))
      } else setError(questionMessage(api.code))
    } finally {
      setBusy(false)
    }
  }

  async function toValidate() {
    setStep(5)
    setError(null)
    try {
      setExistingIds(await loadExistingIds())
    } catch {
      setExistingIds(new Set())
    }
  }

  async function runImport() {
    if (!table || !built || busy) return
    setBusy(true)
    setError(null)
    const done: ImportResult[] = []
    const calls = importCalls({
      fileName,
      mapping: cleanMapping(mapping, fields),
      rowsTotal: table.rows.length,
      problemCount: built.problems.length,
      onExisting,
      questions: built.questions,
    })
    try {
      for (const call of calls) {
        done.push(await importQuestions({ quizId: quiz.id, ...call }))
      }
      setResults(done)
    } catch (err) {
      const api = toApiError(err)
      const offset = done.length * QUESTION_LIMITS.maxPerImport
      const detail =
        api.code === 'validation_failed'
          ? api.errors
              .slice(0, 5)
              .map((e) => {
                const i = /^questions\[(\d+)\]$/.exec(e.field)
                const q = i ? built.questions[offset + Number(i[1])] : undefined
                return `${q ? `Row ${q.sourceRow}: ` : `${e.field}: `}${questionMessage(e.code)}`
              })
              .join(' ')
          : questionMessage(api.code)
      const partial =
        done.length > 0
          ? ` ${done.length} earlier part(s) of this file were already imported; undo them from the question bank if needed.`
          : ''
      setError(detail + partial)
      if (done.length > 0) setResults(done)
    } finally {
      setBusy(false)
    }
  }

  function downloadProblems() {
    if (!table || !built) return
    const csv = problemRowsCsv(table.headers, table.rows, built.problems)
    const blob = new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = `problem-rows-${fileName.replace(/\.[^.]+$/, '')}.csv`
    a.click()
    URL.revokeObjectURL(a.href)
  }

  const missing = missingRequired(mapping, languages)
  const nav = (
    back: Step | null,
    next: { label: string; onClick: () => void; disabled?: boolean } | null,
  ) => (
    <p>
      {back && (
        <button type="button" onClick={() => setStep(back)}>
          Back
        </button>
      )}{' '}
      {next && (
        <button type="button" class="primary" onClick={next.onClick} disabled={next.disabled}>
          {next.label}
        </button>
      )}
    </p>
  )

  return (
    <section>
      <h1>
        Import questions: <bdi {...textAttrs(config.title)}>{config.title}</bdi>
      </h1>
      <ol aria-label="Steps">
        {STEP_NAMES.map((n, i) => (
          <li key={n} aria-current={step === i + 1 ? 'step' : undefined}>
            {step === i + 1 ? <strong>{n}</strong> : n}
          </li>
        ))}
      </ol>
      {error && (
        <p role="alert" class="error">
          {error}
        </p>
      )}

      {step === 1 && (
        <div class="adm-card">
          <h2>1. Upload</h2>
          <label>
            File (.csv in UTF-8, or .xlsx)
            <input
              type="file"
              accept=".csv,.xlsx"
              onChange={(e) => void onFile(e.currentTarget.files?.[0])}
            />
          </label>
          {table && (
            <>
              <p>
                {fileName}: {table.rows.length} rows, {table.headers.length} columns. First 20 rows:
              </p>
              <div class="tbl-wrap">
                <table>
                  <thead>
                    <tr>
                      {table.headers.map((h, i) => (
                        <th key={i}>{h}</th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {table.rows.slice(0, 20).map((r, ri) => (
                      <tr key={ri}>
                        {table.headers.map((_, ci) => (
                          <td key={ci}>{r[ci] ?? ''}</td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {nav(null, { label: 'Next', onClick: () => setStep(2), disabled: !table })}
        </div>
      )}

      {step === 2 && table && (
        <div class="adm-card">
          <h2>2. Match columns</h2>
          <p class="note">
            Pick the file column for each field, or type a fixed value used for every row.
          </p>
          <table>
            <tbody>
              {fields.map((f) => {
                const src = mapping[f]
                const isMissing = missing.includes(f)
                return (
                  <tr key={f} data-field={f}>
                    <th scope="row">{fieldLabel(f)}</th>
                    <td>
                      <select
                        aria-label={`Column for ${fieldLabel(f)}`}
                        value={sourceToSelect(src)}
                        onChange={(e) => changeMapping(f, e.currentTarget.value)}
                      >
                        <option value="">Not mapped</option>
                        {table.headers.map((h, i) => (
                          <option key={i} value={`col:${i}`}>
                            {`${i + 1}: ${h}`}
                          </option>
                        ))}
                        <option value="fixed">Fixed value…</option>
                      </select>
                      {src && 'fixed' in src && (
                        <input
                          aria-label={`Fixed value for ${fieldLabel(f)}`}
                          value={src.fixed}
                          maxLength={200}
                          onInput={(e) => changeFixed(f, e.currentTarget.value)}
                        />
                      )}
                    </td>
                    <td>
                      {src && (
                        <span class="badge">
                          {how[f] === 'manual' || !how[f] ? 'manual' : 'automatic'}
                        </span>
                      )}
                      {isMissing && <span class="error"> Required</span>}
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
          {missing.length > 0 && (
            <p class="error">Still needed: {missing.map(fieldLabel).join(', ')}.</p>
          )}
          {nav(1, { label: 'Next', onClick: toValues, disabled: missing.length > 0 })}
        </div>
      )}

      {step === 3 && table && (
        <div class="adm-card">
          <h2>3. Match values</h2>
          <h3>Categories</h3>
          {ownCategoryValues.length === 0 && <p>No category values found in the file.</p>}
          {ownCategoryValues.map(({ value, count }) => {
            const key = value.toLowerCase()
            const choice = choices[key] ?? { kind: 'none' }
            const problems = showChoiceErrors ? choiceProblems({ [key]: choice }) : []
            const sel =
              choice.kind === 'existing'
                ? `cat:${choice.categoryId}`
                : choice.kind === 'new'
                  ? 'new'
                  : ''
            return (
              <div key={key} data-value={key}>
                <label>
                  {`Category "${value}" (${count} rows)`}
                  <select
                    value={sel}
                    onChange={(e) => {
                      const v = e.currentTarget.value
                      setChoices((c) => ({
                        ...c,
                        [key]: v.startsWith('cat:')
                          ? { kind: 'existing', categoryId: v.slice(4) }
                          : v === 'new'
                            ? { kind: 'new', name: value, count: 1 }
                            : { kind: 'none' },
                      }))
                    }}
                  >
                    <option value="">Choose…</option>
                    {config.categories.map((c) => (
                      <option key={c.id} value={`cat:${c.id}`}>
                        {c.name}
                      </option>
                    ))}
                    <option value="new" disabled={quiz.locked}>
                      Create new category
                    </option>
                  </select>
                </label>
                {choice.kind === 'new' && (
                  <span>
                    {' '}
                    <input
                      aria-label={`New category name for ${value}`}
                      value={choice.name}
                      onInput={(e) =>
                        setChoices((c) => ({
                          ...c,
                          [key]: { ...choice, name: e.currentTarget.value },
                        }))
                      }
                    />{' '}
                    <input
                      type="number"
                      min="1"
                      aria-label={`Questions per attempt from ${value}`}
                      value={String(choice.count)}
                      onInput={(e) =>
                        setChoices((c) => ({
                          ...c,
                          [key]: { ...choice, count: Number(e.currentTarget.value) },
                        }))
                      }
                    />
                  </span>
                )}
                {problems.map((p) => (
                  <p class="error" key={p.code}>
                    {p.code === 'choose_category'
                      ? 'Choose a category for this value.'
                      : p.code === 'new_name'
                        ? 'Enter a name for the new category.'
                        : 'Enter how many questions per attempt come from it (a whole number, at least 1).'}
                  </p>
                ))}
              </div>
            )
          })}
          {quiz.locked && (
            <p class="note">
              This quiz already has attempts, so new categories cannot be added. Choose existing
              ones.
            </p>
          )}
          <p class="note">
            A new category adds its count to the quiz&apos;s questions per candidate.
          </p>
          <h3>Correct answer</h3>
          <label>
            The correct answer is written as
            <select value={format} onChange={(e) => setFormat(e.currentTarget.value as Format)}>
              <option value="letter">A letter (A to F)</option>
              <option value="number">A number (1 to 6)</option>
              <option value="text">The exact option text</option>
            </select>
          </label>
          {format === 'text' && (
            <label>
              {' '}
              Option text in language
              <select value={textLang} onChange={(e) => setTextLang(e.currentTarget.value as Lang)}>
                {languages.map((l) => (
                  <option key={l} value={l}>
                    {LANG_NAMES[l]}
                  </option>
                ))}
              </select>
            </label>
          )}
          {nav(2, { label: 'Next', onClick: () => void toPreview(), disabled: busy })}
        </div>
      )}

      {step === 4 && built && (
        <div class="adm-card">
          <h2>4. Preview</h2>
          {built.questions.length === 0 ? (
            <p>No valid questions yet. Go on to see the problems.</p>
          ) : (
            built.questions.slice(0, 10).map((q) => (
              <article key={q.sourceRow} class="preview" data-row={q.sourceRow}>
                <h3>Row {q.sourceRow}</h3>
                {languages.map((l) => (
                  <div
                    key={l}
                    dir={l === 'ur' ? 'rtl' : 'ltr'}
                    lang={l === 'ur' ? 'ur' : undefined}
                  >
                    <p>
                      <strong>{q.text[l]}</strong>
                    </p>
                    <ol type="A">
                      {(q.options[l] ?? []).map((o, i) => (
                        <li
                          key={i}
                          class={i === q.correctIndex ? 'correct' : undefined}
                          style={
                            i === q.correctIndex ? 'background:#d6f5dc;font-weight:bold' : undefined
                          }
                        >
                          {o}
                          {i === q.correctIndex && <span class="note"> (correct)</span>}
                        </li>
                      ))}
                    </ol>
                  </div>
                ))}
              </article>
            ))
          )}
          {nav(3, { label: 'Next', onClick: () => void toValidate() })}
        </div>
      )}

      {step === 5 && built && table && (
        <div class="adm-card">
          <h2>5. Validate and import</h2>
          <p data-testid="counts">
            {built.questions.length} rows are ready to import, {built.problems.length} rows have
            problems.
          </p>
          {built.problems.length > 0 && (
            <>
              <ul aria-label="Problem rows">
                {built.problems.slice(0, 200).map((p) => (
                  <li key={p.row}>
                    Row {p.row}:{' '}
                    {p.errors
                      .map((e) =>
                        e.field
                          ? `${fieldLabel(e.field)}: ${questionMessage(e.code)}`
                          : questionMessage(e.code),
                      )
                      .join(' ')}
                  </li>
                ))}
              </ul>
              {built.problems.length > 200 && (
                <p class="note">Showing the first 200. Download the file for all of them.</p>
              )}
              <p>
                <button type="button" onClick={downloadProblems}>
                  Download problem rows (CSV)
                </button>
              </p>
            </>
          )}
          {countExisting(built.questions, existingIds) > 0 && (
            <fieldset>
              <legend>
                {countExisting(built.questions, existingIds)} rows have a question ID that already
                exists
              </legend>
              <label>
                <input
                  type="radio"
                  name="onExisting"
                  checked={onExisting === 'update'}
                  onChange={() => setOnExisting('update')}
                />{' '}
                Update those questions
              </label>
              <label>
                <input
                  type="radio"
                  name="onExisting"
                  checked={onExisting === 'skip'}
                  onChange={() => setOnExisting('skip')}
                />{' '}
                Skip them
              </label>
            </fieldset>
          )}
          {results ? (
            <p role="status" data-testid="result">
              Imported: {results.reduce((s, r) => s + r.created, 0)} new,{' '}
              {results.reduce((s, r) => s + r.updated, 0)} updated,{' '}
              {results.reduce((s, r) => s + r.skipped, 0)} skipped.{' '}
              <a href={`/admin/quizzes/${quiz.id}/questions`} onClick={link}>
                Open the question bank
              </a>
            </p>
          ) : (
            nav(4, {
              label: busy ? 'Importing…' : `Import ${built.questions.length} good rows`,
              onClick: () => void runImport(),
              disabled: busy || built.questions.length === 0,
            })
          )}
        </div>
      )}
    </section>
  )
}
