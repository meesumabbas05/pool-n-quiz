import { useState } from 'preact/hooks'
import { QUESTION_LIMITS, type Category, type Lang } from '@quiz/shared'
import { toApiError } from './api-error.js'
import { LANG_NAMES } from './import-wizard.js'
import { questionMessage } from './question-messages.js'
import {
  addOption,
  draftToPayload,
  errorsFor,
  optionCount,
  placeServerErrors,
  removeLastOption,
  validateDraft,
  type QuestionDraft,
} from './question-form.js'
import type { FieldError } from './quiz-form.js'

type Props = {
  initial: QuestionDraft
  languages: Lang[]
  categories: Category[]
  onSave: (payload: ReturnType<typeof draftToPayload>) => Promise<void>
  onCancel: () => void
}

/** Add or edit one question (FR-4). Every error shows next to the field it belongs to. */
export function QuestionEditor({ initial, languages, categories, onSave, onCancel }: Props) {
  const [draft, setDraft] = useState<QuestionDraft>(initial)
  const [errors, setErrors] = useState<FieldError[]>([])
  const [saving, setSaving] = useState(false)
  const editing = initial.questionId !== null
  const n = optionCount(draft, languages)

  const show = (field: string) =>
    errorsFor(errors, field).map((e) => (
      <p class="error" data-field={e.field} key={`${e.field}-${e.code}`}>
        {questionMessage(e.code)}
      </p>
    ))

  async function submit(e: Event) {
    e.preventDefault()
    if (saving) return
    const local = validateDraft(
      draft,
      languages,
      categories.map((c) => c.id),
    )
    setErrors(local)
    if (local.length > 0) return
    setSaving(true)
    try {
      await onSave(draftToPayload(draft, languages))
    } catch (err) {
      const api = toApiError(err)
      setErrors(
        placeServerErrors(
          api.code === 'validation_failed' && api.errors.length > 0
            ? api.errors
            : [{ field: 'question', code: api.code }],
        ),
      )
    } finally {
      setSaving(false)
    }
  }

  const setText = (lang: Lang, value: string) =>
    setDraft((d) => ({ ...d, text: { ...d.text, [lang]: value } }))
  const setOption = (lang: Lang, i: number, value: string) =>
    setDraft((d) => ({
      ...d,
      options: {
        ...d.options,
        [lang]: (d.options[lang] ?? []).map((o, j) => (j === i ? value : o)),
      },
    }))

  return (
    <form class="card" onSubmit={submit} aria-label={editing ? 'Edit question' : 'Add question'}>
      <h2>{editing ? 'Edit question' : 'Add question'}</h2>
      {show('question')}
      <label>
        Category
        <select
          value={draft.categoryId}
          onChange={(e) => setDraft({ ...draft, categoryId: e.currentTarget.value })}
        >
          {categories.map((c) => (
            <option key={c.id} value={c.id}>
              {c.name}
            </option>
          ))}
        </select>
      </label>
      {show('categoryId')}
      <label>
        Question ID (optional)
        <input
          value={draft.externalId}
          disabled={editing}
          maxLength={100}
          onInput={(e) => setDraft({ ...draft, externalId: e.currentTarget.value })}
        />
      </label>
      {show('externalId')}
      {languages.map((lang) => (
        <fieldset key={lang}>
          <legend>{LANG_NAMES[lang]}</legend>
          <label>
            {`Question text (${LANG_NAMES[lang]})`}
            <textarea
              dir={lang === 'ur' ? 'rtl' : 'ltr'}
              value={draft.text[lang] ?? ''}
              maxLength={QUESTION_LIMITS.text + 1}
              onInput={(e) => setText(lang, e.currentTarget.value)}
            />
          </label>
          {show(`text.${lang}`)}
          {(draft.options[lang] ?? []).map((o, i) => (
            <div key={i}>
              <label>
                {`Option ${'ABCDEF'[i]} (${LANG_NAMES[lang]})`}
                <input
                  dir={lang === 'ur' ? 'rtl' : 'ltr'}
                  value={o}
                  onInput={(e) => setOption(lang, i, e.currentTarget.value)}
                />
              </label>
              {show(`options.${lang}.${i}`)}
            </div>
          ))}
        </fieldset>
      ))}
      <p class="actions">
        <button
          type="button"
          disabled={n >= QUESTION_LIMITS.maxOptions}
          onClick={() => setDraft(addOption(draft, languages))}
        >
          Add option
        </button>{' '}
        <button
          type="button"
          disabled={n <= QUESTION_LIMITS.minOptions}
          onClick={() => setDraft(removeLastOption(draft, languages))}
        >
          Remove last option
        </button>
      </p>
      {show('options')}
      <label>
        Correct option
        <select
          value={String(draft.correctIndex)}
          onChange={(e) => setDraft({ ...draft, correctIndex: Number(e.currentTarget.value) })}
        >
          {Array.from({ length: n }, (_, i) => (
            <option key={i} value={String(i)}>
              {'ABCDEF'[i]}
            </option>
          ))}
        </select>
      </label>
      {show('correctIndex')}
      <label>
        Image (file name or https link, optional)
        <input
          value={draft.image}
          onInput={(e) => setDraft({ ...draft, image: e.currentTarget.value })}
        />
      </label>
      {show('image')}
      <label>
        <input
          type="checkbox"
          checked={draft.active}
          onChange={(e) => setDraft({ ...draft, active: e.currentTarget.checked })}
        />{' '}
        Active
      </label>
      <p class="actions">
        <button type="submit" disabled={saving}>
          {saving ? 'Saving…' : 'Save question'}
        </button>{' '}
        <button type="button" onClick={onCancel}>
          Cancel
        </button>
      </p>
    </form>
  )
}
